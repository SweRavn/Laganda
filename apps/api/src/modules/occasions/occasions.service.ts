// SPDX-License-Identifier: AGPL-3.0-only
// Groups for one occasion (P3.39 part C, ADR 0101 decisions 10-14): groups
// that do something together until a last day. A group is in it by a yes from
// somebody who leads that group: at once when whoever adds it does, otherwise
// when it is answered. The controller has checked who leads what.
//
// Everything that changes who is in it locks the occasion first, then the
// groups, then the row: two answers at the same time follow each other.

import { audit, type Database, outbox, type TenantContext, type Tx } from "@laganda/db";
import {
  addDays,
  AddOccasionGroupsSchema,
  type AnswerOccasionInput,
  AnswerOccasionSchema,
  type CreateOccasionInput,
  CreateOccasionSchema,
  GROUP_KINDS_NOT_IN_OCCASIONS,
  localDate,
  OCCASION_ARCHIVE_DAYS,
  OCCASION_MAX_DAYS,
  OCCASION_MAX_GROUPS,
  OCCASION_REQUEST_DAYS,
  type UpdateOccasionInput,
  UpdateOccasionSchema,
  uuidv7,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import type { ActivitiesService } from "../activities/index.ts";
import type { ClubsService } from "../clubs/index.ts";
import type { EventsService } from "../events/index.ts";
import type { Group, GroupsService } from "../groups/index.ts";
import type { MembershipsService } from "../memberships/index.ts";
import * as repo from "./occasions.repository.ts";

const DAY_MS = 86_400_000;

export interface OccasionView {
  groupId: string;
  name: string;
  lastDay: string;
  archivesOn: string;
  ended: boolean;
  archived: boolean;
  withoutLeader: boolean;
  groups: repo.LinkRow[];
}

export type GroupOccasionView = repo.GroupOccasionRow & { answerBefore: string | null };

export class OccasionsService {
  private readonly db: Database;
  private readonly deps: {
    activities: ActivitiesService;
    clubs: ClubsService;
    events: EventsService;
    groups: GroupsService;
    memberships: MembershipsService;
  };
  private readonly now: () => Date;

  constructor(db: Database, deps: OccasionsService["deps"], options: { now?: () => Date } = {}) {
    this.db = db;
    this.deps = deps;
    this.now = options.now ?? (() => new Date());
    // A group that is archived leaves the occasions it is in.
    deps.groups.onOccasionLeft((tx, context, occasionId, groupId) =>
      this.leftInTx(tx, context, occasionId, groupId),
    );
  }

  /**
   * Makes one: whoever makes it owns it and is one of its leaders. The groups
   * in `leads` are in it at once; the leaders of the others are asked.
   */
  create(
    context: TenantContext,
    input: CreateOccasionInput,
    leads: ReadonlySet<string>,
    options: { id?: string } = {},
  ): Promise<OccasionView> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(CreateOccasionSchema, input);
      const today = await this.today(tx, context.clubId);
      checkDay(data.lastDay, today);
      const id = options.id ?? uuidv7();
      await this.deps.groups.createOccasionInTx(tx, context, {
        id,
        name: data.name,
        lastDay: data.lastDay,
      });
      const personId = actorPersonId(context);
      await this.deps.memberships.addGroupOwnerInTx(tx, context, id, personId, "club_manager");
      // eslint-disable-next-line laganda/no-role-names -- the role that is given, not a decision
      await this.deps.memberships.addToGroupInTx(tx, context, id, personId, "head_coach");
      if (data.groupIds.length > 0) await this.addInTx(tx, context, id, data.groupIds, leads);
      return this.viewInTx(tx, id, today);
    });
  }

  get(context: TenantContext, occasionId: string): Promise<OccasionView> {
    return this.db.withTenant(context, async (tx) =>
      this.viewInTx(tx, occasionId, await this.today(tx, context.clubId)),
    );
  }

  /** Moves the last day, until it is archived: never before something that is planned. */
  update(
    context: TenantContext,
    occasionId: string,
    input: UpdateOccasionInput,
  ): Promise<OccasionView> {
    return this.db.withTenant(context, async (tx) => {
      const { lastDay } = parseInput(UpdateOccasionSchema, input);
      const occasion = await this.lock(tx, occasionId);
      const { timeZone } = await this.deps.clubs.getClubInTx(tx, context.clubId);
      const today = localDate(this.now(), timeZone);
      if (lastDay !== occasion.lastDay) {
        checkDay(lastDay, today);
        const planned = await this.deps.activities.lastPlannedEndInTx(tx, occasionId);
        if (planned && localDate(new Date(planned.getTime() - 1), timeZone) > lastDay) {
          throw new DomainError("occasion_last_day_invalid");
        }
        await this.deps.groups.setLastDayInTx(tx, occasionId, lastDay);
        await this.deps.activities.endSeriesByInTx(tx, occasionId, lastDay);
      }
      return this.viewInTx(tx, occasionId, today);
    });
  }

  addGroups(
    context: TenantContext,
    occasionId: string,
    input: { groupIds: readonly string[] },
    leads: ReadonlySet<string>,
  ): Promise<OccasionView> {
    return this.db.withTenant(context, async (tx) => {
      const { groupIds } = parseInput(AddOccasionGroupsSchema, input);
      const occasion = await this.lock(tx, occasionId);
      const today = await this.today(tx, context.clubId);
      if (today > occasion.lastDay!) throw new DomainError("occasion_ended");
      await this.addInTx(tx, context, occasionId, groupIds, leads);
      return this.viewInTx(tx, occasionId, today);
    });
  }

  /** Takes a group out: one that is in it leaves, a question is taken back. */
  removeGroup(context: TenantContext, occasionId: string, groupId: string): Promise<OccasionView> {
    return this.db.withTenant(context, async (tx) => {
      await this.lock(tx, occasionId);
      await this.takeOut(tx, context, occasionId, groupId);
      return this.viewInTx(tx, occasionId, await this.today(tx, context.clubId));
    });
  }

  // --- The other side: the leaders of a group ------------------------------------------

  ofGroup(context: TenantContext, groupId: string): Promise<GroupOccasionView[]> {
    return this.db.withTenant(context, (tx) => this.ofGroupInTx(tx, context.clubId, groupId));
  }

  /**
   * The group's yes or no. The same answer twice (two of its leaders at once)
   * is one answer; another one than what was said is refused.
   */
  answer(
    context: TenantContext,
    groupId: string,
    occasionId: string,
    input: AnswerOccasionInput,
  ): Promise<GroupOccasionView[]> {
    return this.db.withTenant(context, async (tx) => {
      const wanted = parseInput(AnswerOccasionSchema, input).answer === "yes" ? "in" : "declined";
      const occasion = await this.lock(tx, occasionId);
      await repo.lockGroups(tx, [groupId]);
      const link = await repo.lockLink(tx, occasionId, groupId, this.since());
      if (!link || link.status === "left" || link.status === "ended") {
        throw new DomainError("not_found");
      }
      if (link.status !== "asked" && link.status !== wanted) {
        throw new DomainError("occasion_group_already");
      }
      if (link.status === "asked") {
        if (wanted === "in" && (await this.today(tx, context.clubId)) > occasion.lastDay!) {
          throw new DomainError("occasion_ended");
        }
        const by = actorPersonId(context);
        await repo.answer(tx, link.id, wanted, by, this.now());
        await audit.record(tx, {
          action: wanted === "in" ? "group.occasion.joined" : "group.occasion.declined",
          resourceType: "group_occasion_group",
          resourceId: link.id,
          changedFields: ["status"],
        });
        await outbox.publish(tx, "occasion.group.answered", {
          clubId: context.clubId,
          occasionId,
          groupId,
          status: wanted,
          byPersonId: by,
        });
      }
      return this.ofGroupInTx(tx, context.clubId, groupId);
    });
  }

  /** A group can leave at any time (decision 11). */
  leave(context: TenantContext, groupId: string, occasionId: string): Promise<GroupOccasionView[]> {
    return this.db.withTenant(context, async (tx) => {
      await this.lock(tx, occasionId);
      await this.takeOut(tx, context, occasionId, groupId, { onlyLeave: true });
      return this.ofGroupInTx(tx, context.clubId, groupId);
    });
  }

  // --- Helpers ---------------------------------------------------------------------------

  private async addInTx(
    tx: Tx,
    context: TenantContext,
    occasionId: string,
    ids: readonly string[],
    leads: ReadonlySet<string>,
  ): Promise<void> {
    const groupIds = [...new Set(ids)].sort();
    await repo.lockGroups(tx, groupIds);
    const groups = await this.deps.groups.findGroupsInTx(tx, groupIds);
    if (groups.length !== groupIds.length) throw new DomainError("not_found");
    if (groups.some((g) => g.archivedAt)) throw new DomainError("group_archived");
    if (groups.some((g) => GROUP_KINDS_NOT_IN_OCCASIONS.includes(g.kind))) {
      throw new DomainError("not_for_group_kind");
    }
    const there = (await repo.links(tx, occasionId, this.since())).filter(
      (l) => l.status === "asked" || l.status === "in",
    );
    if (there.some((l) => groupIds.includes(l.groupId))) {
      throw new DomainError("occasion_group_already");
    }
    if (there.length + groupIds.length > OCCASION_MAX_GROUPS) {
      throw new DomainError("occasion_too_many_groups");
    }
    const by = actorPersonId(context);
    for (const groupId of groupIds) {
      const own = leads.has(groupId);
      const id = await repo.putLink(tx, {
        clubId: context.clubId,
        occasionId,
        groupId,
        by,
        at: this.now(),
        in: own,
      });
      await audit.record(tx, {
        action: own ? "group.occasion.joined" : "group.occasion.asked",
        resourceType: "group_occasion_group",
        resourceId: id,
      });
      if (!own) {
        await outbox.publish(tx, "occasion.group.asked", {
          clubId: context.clubId,
          occasionId,
          groupId,
        });
      }
    }
  }

  private async takeOut(
    tx: Tx,
    context: TenantContext,
    occasionId: string,
    groupId: string,
    options: { onlyLeave?: boolean } = {},
  ): Promise<void> {
    await repo.lockGroups(tx, [groupId]);
    const link = await repo.lockLink(tx, occasionId, groupId, this.since());
    if (link?.status === "in") {
      await repo.leave(tx, link.id, this.now());
      await audit.record(tx, {
        action: "group.occasion.left",
        resourceType: "group_occasion_group",
        resourceId: link.id,
        changedFields: ["status", "left_at"],
      });
      await this.leftInTx(tx, context, occasionId, groupId);
    } else if (link?.status === "asked" && !options.onlyLeave) {
      await repo.withdraw(tx, link.id);
      await audit.record(tx, {
        action: "group.occasion.withdrawn",
        resourceType: "group_occasion_group",
        resourceId: link.id,
      });
    } else {
      throw new DomainError("not_found");
    }
  }

  /** The registrations to its events of those who came through the group, and the notice. */
  private async leftInTx(
    tx: Tx,
    context: TenantContext,
    occasionId: string,
    groupId: string,
  ): Promise<void> {
    await this.deps.events.cancelRegistrationsOutsideInTx(tx, context, occasionId);
    await outbox.publish(tx, "occasion.group.answered", {
      clubId: context.clubId,
      occasionId,
      groupId,
      status: "left",
      byPersonId: actorPersonId(context),
    });
  }

  private async lock(tx: Tx, occasionId: string): Promise<Group> {
    const group = await this.deps.groups.lockGroupInTx(tx, occasionId);
    if (group.kind !== "occasion") throw new DomainError("not_found");
    if (group.archivedAt) throw new DomainError("group_archived");
    return group;
  }

  private since(): Date {
    return new Date(this.now().getTime() - OCCASION_REQUEST_DAYS * DAY_MS);
  }

  private async today(tx: Tx, clubId: string): Promise<string> {
    return localDate(this.now(), (await this.deps.clubs.getClubInTx(tx, clubId)).timeZone);
  }

  private async viewInTx(tx: Tx, occasionId: string, today: string): Promise<OccasionView> {
    const group = await this.deps.groups.getGroupInTx(tx, occasionId);
    if (group.kind !== "occasion") throw new DomainError("not_for_group_kind");
    const lastDay = group.lastDay!;
    return {
      groupId: group.id,
      name: group.name,
      lastDay,
      archivesOn: addDays(lastDay, OCCASION_ARCHIVE_DAYS),
      ended: today > lastDay,
      archived: group.archivedAt !== null,
      withoutLeader: await repo.withoutLeader(tx, occasionId),
      groups: await repo.links(tx, occasionId, this.since()),
    };
  }

  private async ofGroupInTx(tx: Tx, clubId: string, groupId: string): Promise<GroupOccasionView[]> {
    const { timeZone } = await this.deps.clubs.getClubInTx(tx, clubId);
    return (await repo.ofGroup(tx, groupId, this.since())).map((r) => ({
      ...r,
      answerBefore:
        r.status === "asked"
          ? localDate(new Date(r.askedAt.getTime() + OCCASION_REQUEST_DAYS * DAY_MS), timeZone)
          : null,
    }));
  }
}

function checkDay(lastDay: string, today: string): void {
  if (lastDay < today || lastDay > addDays(today, OCCASION_MAX_DAYS)) {
    throw new DomainError("occasion_last_day_invalid");
  }
}
