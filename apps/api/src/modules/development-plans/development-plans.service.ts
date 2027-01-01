// SPDX-License-Identifier: AGPL-3.0-only
// A plan for one person's development (P3.41 part A, ADR 0103;
// docs/dpia-development-plan.md).
// - Who reads is asked at every request: by the endpoint's policy
//   (developmentRights) and again by row-level security.
// - The plan starts with a yes: the person's from 13, a guardian's under 16.
//   Nothing is written, and no leader reads, before everybody needed has said it.
// - Everything a leader writes is read by the person, and by the guardians of
//   somebody under 18, at once. Adults who write to children follow the chat's
//   rules (ADR 0047).
// - A leader is never told whether somebody has said no, has not answered or
//   has a plan with another team; nor that something is left out.
// - Events, the audit log, the history and the logs hold IDs, never words.

import {
  type ActorContext,
  audit,
  type Database,
  outbox,
  type TenantContext,
  type Tx,
} from "@laganda/db";
import { isSwitchedOn, type Switch } from "@laganda/server-kit/features";
import {
  type AuditAction,
  type ChangeDevelopmentFollowupInput,
  type ConsentToDevelopmentPlanInput,
  DEVELOPMENT_PLAN_AGES,
  DEVELOPMENT_PLAN_LIMITS,
  DEVELOPMENT_PLAN_TEXT_VERSION,
  developmentPlanWaitsFor,
  type DevelopmentRole,
  type DevelopmentWaitsFor,
  type PutDevelopmentDraftInput,
  type PutDevelopmentGoalStatusInput,
  type PutNextDevelopmentFollowupInput,
  SHARING_GROUP_KINDS,
  type StartDevelopmentPlanInput,
  type TrainingVersion,
  type UpdateClubDevelopmentSettingsInput,
  uuidv7,
  type WriteDevelopmentFollowupInput,
  type WriteDevelopmentGoalInput,
  type WriteDevelopmentTemplateInput,
} from "@laganda/shared";

import type { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId } from "../../platform/domain/run.ts";
import {
  type DevelopmentPlanResource,
  type GroupResource,
  trainingAge,
} from "../authorization/index.ts";
import type { BadgesService } from "../badges/index.ts";
import type { ChatService, OpenedMessage } from "../chat/index.ts";
import type { MembershipsService } from "../memberships/index.ts";
import type { TrainingProgrammesService } from "../my-training/index.ts";
import type { PrivacyAssessmentsService } from "../privacy/index.ts";
import type { RepertoireService, SeenWork } from "../repertoire/index.ts";
import type { TrainingLibraryService } from "../training-library/index.ts";
import type { DevelopmentConversationService } from "./development-conversation.service.ts";
import * as repo from "./development-plans.repository.ts";
import type { PlanAccess } from "./plan-access.ts";

interface GoalWords {
  text: string;
  practice: string;
}
export interface GoalBadge {
  id: string;
  name: string;
  description: string | null;
}
export interface GoalView extends Omit<repo.GoalRow, "sealed" | "fresh">, GoalWords {
  exercises: { versionId: string; itemId: string; title: string }[];
  programmes: { id: string; title: string | null }[];
  works: SeenWork[];
  badges: GoalBadge[];
  mine: boolean;
  canChange: boolean;
}
export interface FollowupView extends Omit<repo.FollowupRow, "sealed" | "fresh"> {
  text: string;
  mine: boolean;
  canChange: boolean;
}
export interface PlanStateView {
  clubId: string;
  clubName: string;
  state: "none" | "waiting" | "open" | "ended";
  planId: string | null;
  waitingFor: DevelopmentWaitsFor[];
  readOnly: boolean;
  deletedAt: Date | null;
  teams: { groupId: string; groupName: string; chosen: boolean }[];
  offers: repo.OfferRow[];
}
export interface PlanView {
  createdAt: Date;
  state: "waiting" | "open" | "ended";
  waitingFor: DevelopmentWaitsFor[];
  deletedAt: Date | null;
  teams: { groupId: string; groupName: string }[];
  readers: repo.ReaderRow[];
  goals: GoalView[];
  nextFollowupOn: string | null;
}
type GoalParts = "exercises" | "programmes" | "works" | "badges";
export interface PlansExport {
  plans: (Omit<repo.ExportPlanRow, "chatId"> & {
    /** With the titles of the works and the badges that the person may see. */
    goals: (Omit<GoalView, "mine" | "canChange" | GoalParts> & {
      works: string[];
      badges: string[];
    })[];
    followups: Omit<FollowupView, "mine" | "canChange">[];
    /** What others have taken back is not in it. */
    conversation: OpenedMessage[];
  })[];
  written: { day: string; text: string; createdAt: Date }[];
  /** In the conversations of others' plans. */
  wrote: OpenedMessage[];
}

const goalAad = (id: string) => `development_goals:${id}`;
const followupAad = (id: string) => `development_followups:${id}`;
const draftAad = (id: string) => `development_drafts:${id}`;
const PLAN = "development_plan";
const TEMPLATE = "development_followup_template";
const goalBadge = ({ id, name, description }: GoalBadge): GoalBadge => ({ id, name, description });
const idsOf = (items: readonly repo.GoalItemRow[], key: "workId" | "badgeId") =>
  items.flatMap((i) => i[key] ?? []);

/** May give a yes that a plan needs: the person from 13, a guardian under 16; nobody without a birth date. */
const saysYes = (self: boolean, age: number | null): boolean =>
  age !== null && (self ? age >= DEVELOPMENT_PLAN_AGES.own : age < DEVELOPMENT_PLAN_AGES.alone);
function requireAge(self: boolean, age: number | null): void {
  if (age === null) throw new DomainError("development_plan_birth_date");
  if (!saysYes(self, age)) throw new DomainError("development_plan_age");
}
const asksChild = (age: number | null) => age !== null && age < DEVELOPMENT_PLAN_AGES.own;

function requireYes(age: number | null, yes: ConsentToDevelopmentPlanInput): void {
  if (yes.textVersion !== DEVELOPMENT_PLAN_TEXT_VERSION) {
    throw new DomainError("development_plan_text");
  }
  if (asksChild(age) && !yes.childAsked) throw new DomainError("development_plan_child_not_asked");
}

export class DevelopmentPlansService {
  private readonly db: Database;
  private readonly encryption: FieldEncryption;
  private readonly chat: ChatService;
  private readonly assessments: PrivacyAssessmentsService;
  private readonly library: TrainingLibraryService;
  private readonly programmes: TrainingProgrammesService;
  private readonly conversation: DevelopmentConversationService;
  private readonly memberships: MembershipsService;
  private readonly repertoire: RepertoireService;
  private readonly badges: BadgesService;
  /** FEATURE_DEVELOPMENT_PLANS: off until section 10 of the DPIA is done. */
  private readonly switch: Switch;

  constructor(
    db: Database,
    deps: {
      encryption: FieldEncryption;
      chat: ChatService;
      assessments: PrivacyAssessmentsService;
      library: TrainingLibraryService;
      programmes: TrainingProgrammesService;
      conversation: DevelopmentConversationService;
      memberships: MembershipsService;
      repertoire: RepertoireService;
      badges: BadgesService;
      switchedOn: Switch;
    },
  ) {
    this.db = db;
    this.encryption = deps.encryption;
    this.chat = deps.chat;
    this.assessments = deps.assessments;
    this.library = deps.library;
    this.programmes = deps.programmes;
    this.conversation = deps.conversation;
    this.memberships = deps.memberships;
    this.repertoire = deps.repertoire;
    this.badges = deps.badges;
    this.switch = deps.switchedOn;
  }

  /** Asked each time: the operators turn it on and off (ADR 0107). */
  get switchedOn(): boolean {
    return isSwitchedOn(this.switch);
  }

  // --- The switches ------------------------------------------------------------------------

  clubSettings(context: TenantContext): Promise<{ plansOn: boolean }> {
    return this.db.withTenant(context, async (tx) => ({
      plansOn: await repo.plansOn(tx, context.clubId, null),
    }));
  }

  /** Off hides every plan from the leaders at the next request; 90 days later they are deleted. */
  async updateClubSettings(
    context: TenantContext,
    input: UpdateClubDevelopmentSettingsInput,
  ): Promise<void> {
    const { clubId } = context;
    await this.db.withTenant(context, async (tx) => {
      if ((await repo.plansOn(tx, clubId, null)) === input.plansOn) return;
      if (input.plansOn) {
        await this.assessments.turnOnInTx(
          tx,
          context,
          "development_plans",
          input.withoutAssessment,
        );
      }
      await this.switchInTx(tx, clubId, null, input.plansOn);
    });
  }

  /** The team's switch, by those who lead it. Not there while the club's is off. */
  teamSettings(context: TenantContext, groupId: string): Promise<{ plansOn: boolean }> {
    return this.db.withTenant(context, async (tx) => {
      await this.requireClubOn(tx, context.clubId);
      return { plansOn: await repo.plansOn(tx, context.clubId, groupId) };
    });
  }

  updateTeamSettings(
    context: TenantContext,
    group: GroupResource,
    plansOn: boolean,
  ): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      await this.requireClubOn(tx, context.clubId);
      if ((await repo.plansOn(tx, context.clubId, group.groupId)) === plansOn) return;
      const fits = !group.groupKind || SHARING_GROUP_KINDS.includes(group.groupKind);
      if (plansOn && (group.archived || !fits)) throw new DomainError("development_plans_group");
      await this.switchInTx(tx, context.clubId, group.groupId, plansOn);
    });
  }

  private async switchInTx(tx: Tx, clubId: string, groupId: string | null, on: boolean) {
    await repo.setPlansOn(tx, clubId, groupId, on);
    await audit.record(tx, {
      action: groupId ? "group.development_plans.changed" : "club.development_plans.changed",
      resourceType: groupId ? "group" : "club",
      resourceId: groupId ?? clubId,
      changedFields: ["plans_on"],
    });
    if (!on) await outbox.publish(tx, "development_plan.turned_off", { clubId, groupId });
  }

  private async requireClubOn(tx: Tx, clubId: string): Promise<void> {
    if (!(await repo.plansOn(tx, clubId, null))) throw new DomainError("not_found");
  }

  // --- One's own: offers and plans ------------------------------------------------------------

  /** Of oneself or a child under 18, club by club: only where there is something. */
  mine(
    context: ActorContext,
    personId: string | undefined,
  ): Promise<{
    personId: string;
    self: boolean;
    canConsent: boolean;
    birthDateMissing: boolean;
    askChild: boolean;
    items: PlanStateView[];
  }> {
    return this.db.withActor(context, async (tx) => {
      const who = await this.subject(tx, context, personId);
      const plans = await repo.plansOf(tx, who.personId);
      const teams = await repo.teamsOf(tx, who.personId);
      const offers = teams.length > 0 ? await repo.offersTo(tx, who.personId) : [];
      const clubs = new Map([...plans, ...teams].map((c) => [c.clubId, c.clubName]));
      const items = [...clubs].map(([clubId, clubName]): PlanStateView => {
        const plan = plans.find((p) => p.clubId === clubId);
        const waitingFor =
          plan && !plan.ended
            ? developmentPlanWaitsFor(who.age, {
                person: plan.personYes,
                guardian: plan.guardianYes,
              })
            : [];
        const chosen = new Set(plan?.groupIds);
        const here = teams.filter((t) => t.clubId === clubId);
        return {
          clubId,
          clubName,
          state: !plan ? "none" : plan.ended ? "ended" : waitingFor.length > 0 ? "waiting" : "open",
          planId: plan?.planId ?? null,
          waitingFor,
          readOnly: plan?.closed ?? false,
          deletedAt: plan?.deletedAt ?? null,
          teams: here.map(({ groupId, groupName }) => ({
            groupId,
            groupName,
            chosen: chosen.has(groupId),
          })),
          offers: offers.filter(
            (o) => !chosen.has(o.groupId) && here.some((t) => t.groupId === o.groupId),
          ),
        };
      });
      return {
        personId: who.personId,
        self: who.self,
        canConsent: saysYes(who.self, who.age),
        birthDateMissing: who.age === null,
        askChild: asksChild(who.age),
        items: items.sort((a, b) => a.clubName.localeCompare(b.clubName)),
      };
    });
  }

  /** One's own, or an offer accepted: with a team whose leaders read it. */
  start(context: ActorContext, input: StartDevelopmentPlanInput): Promise<string> {
    const { clubId, groupId } = input;
    return this.db.withTenant({ ...context, clubId }, async (tx) => {
      const who = await this.subject(tx, context, input.personId);
      const team = (await repo.teamsOf(tx, who.personId)).find(
        (t) => t.clubId === clubId && t.groupId === groupId,
      );
      if (!team) throw new DomainError("not_found");
      requireAge(who.self, who.age);
      requireYes(who.age, input);
      const found = await repo.findPlan(tx, { clubId, personId: who.personId }, true);
      if (found && !found.ended) throw new DomainError("development_plan_exists");
      const planId = found?.id ?? uuidv7();
      if (found) await repo.reopenPlan(tx, planId);
      else await repo.insertPlan(tx, { id: planId, clubId, personId: who.personId });
      await this.addTeamInTx(tx, context, { clubId, planId, personId: who.personId }, team);
      await this.yesInTx(tx, context, { clubId, planId }, who, {
        textVersion: input.textVersion,
        before: { person: false, guardian: false },
      });
      return planId;
    });
  }

  /** The yes that a plan still waits for. Given twice it is once. */
  consent(
    context: TenantContext,
    { plan }: PlanAccess,
    input: ConsentToDevelopmentPlanInput,
  ): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const self = actorPersonId(context) === plan.personId;
      requireAge(self, plan.age);
      requireYes(plan.age, input);
      const row = await repo.findPlan(tx, { id: plan.planId }, true);
      if (!row || row.ended) throw new DomainError("not_found");
      if (self ? row.personYes : row.guardianYes) return;
      await this.yesInTx(
        tx,
        context,
        plan,
        { self, age: plan.age },
        {
          textVersion: input.textVersion,
          before: { person: row.personYes, guardian: row.guardianYes },
        },
      );
    });
  }

  /** A no to an offer. The leader sees no difference from no answer. */
  async declineOffer(context: ActorContext, offerId: string): Promise<void> {
    const offer = await this.db.withActor(context, async (tx) => {
      const found = await repo.offerToAnswer(tx, offerId);
      if (!found) throw new DomainError("not_found");
      const who = await this.subject(tx, context, found.personId);
      requireAge(who.self, who.age);
      return found;
    });
    await this.db.withTenant({ ...context, clubId: offer.clubId }, async (tx) => {
      await repo.declineOffers(tx, offerId, offer.personId);
      await audit.record(tx, {
        action: "development_plan.offer_declined",
        resourceType: "development_plan_offer",
        resourceId: offerId,
      });
    });
  }

  /** Gone for the leaders at once. It can be started again within 30 days. */
  end(context: TenantContext, { plan }: PlanAccess): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      await repo.endPlan(tx, plan.planId);
      await this.record(tx, "development_plan.ended", plan.planId);
    });
  }

  /** Another team's leaders read it from now on. */
  addTeam(context: TenantContext, { plan }: PlanAccess, groupId: string): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const team = (await repo.teamsOf(tx, plan.personId)).find(
        (t) => t.clubId === plan.clubId && t.groupId === groupId,
      );
      if (!team) throw new DomainError("not_found");
      if (!(await this.addTeamInTx(tx, context, plan, team))) return;
      await repo.planOpened(tx, plan.planId);
      await this.written(tx, context, plan);
    });
  }

  removeTeam(context: TenantContext, { plan }: PlanAccess, groupId: string): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      if (!(await repo.removeTeam(tx, plan.planId, groupId))) throw new DomainError("not_found");
      await this.record(tx, "development_plan.team_removed", plan.planId);
    });
  }

  private async addTeamInTx(
    tx: Tx,
    context: ActorContext,
    plan: { clubId: string; planId: string; personId: string },
    team: repo.TeamRow,
  ): Promise<boolean> {
    const added = await repo.addTeam(tx, {
      clubId: plan.clubId,
      planId: plan.planId,
      personId: plan.personId,
      groupId: team.groupId,
      by: actorPersonId(context),
      knownLeaders: team.leaderIds,
    });
    if (added) await this.record(tx, "development_plan.team_added", plan.planId);
    return added;
  }

  private async yesInTx(
    tx: Tx,
    context: ActorContext,
    plan: { clubId: string; planId: string },
    who: { self: boolean; age: number | null },
    yes: { textVersion: number; before: { person: boolean; guardian: boolean } },
  ): Promise<void> {
    const { clubId, planId } = plan;
    await repo.giveYes(tx, planId, {
      by: actorPersonId(context),
      guardian: !who.self,
      textVersion: yes.textVersion,
    });
    await this.record(tx, "development_plan.consented", planId);
    const waitsFor = developmentPlanWaitsFor(who.age, {
      person: yes.before.person || who.self,
      guardian: yes.before.guardian || !who.self,
    });
    if (waitsFor.length === 0) {
      await repo.planOpened(tx, planId);
      await this.written(tx, context, plan);
      return;
    }
    if (waitsFor.includes("person")) await repo.personAsked(tx, planId);
    await outbox.publish(tx, "development_plan.waiting", { clubId, planId });
  }

  // --- One plan ----------------------------------------------------------------------------------

  view(context: TenantContext, { plan, rights }: PlanAccess): Promise<PlanView> {
    return this.db.withTenant(context, async (tx) => {
      const row = await repo.findPlan(tx, { id: plan.planId });
      if (!row) throw new DomainError("not_found");
      const leader = rights.as === "leader";
      const waitingFor = plan.ended ? [] : developmentPlanWaitsFor(plan.age, plan.yes);
      const teams = await repo.planTeams(tx, plan.planId);
      // To a leader another team is not named; that somebody else reads is.
      const known = (groupId: string | null) =>
        !leader || (groupId !== null && rights.leads.includes(groupId));
      const own = leader
        ? undefined
        : (await repo.plansOf(tx, plan.personId)).find((p) => p.planId === plan.planId);
      return {
        createdAt: row.createdAt,
        state: plan.ended ? "ended" : waitingFor.length > 0 ? "waiting" : "open",
        waitingFor,
        deletedAt: own?.deletedAt ?? null,
        teams: teams.filter((t) => known(t.groupId)),
        readers: (await repo.audience(tx, plan.planId)).map((r) => ({
          ...r,
          groupId: known(r.groupId) ? r.groupId : null,
        })),
        goals: await this.goalViews(tx, context, { plan, rights }),
        nextFollowupOn: plan.closed ? null : row.nextOn,
      };
    });
  }

  private async goalViews(
    tx: Tx,
    context: TenantContext,
    { plan, rights }: PlanAccess,
  ): Promise<GoalView[]> {
    const me = actorPersonId(context);
    const rows = await repo.goals(tx, plan.planId);
    const items = rows.length > 0 ? await repo.goalItems(tx, { planId: plan.planId }) : [];
    const versionIds = [...new Set(items.flatMap((i) => i.versionId ?? []))];
    const versions = new Map(
      (versionIds.length > 0 ? await this.library.versionsInTx(tx, versionIds) : []).map((v) => [
        v.id,
        v,
      ]),
    );
    // A leader gets none of the person's own programmes, and is not told (DPIA R4).
    const programmeIds =
      rights.as === "leader" ? [] : [...new Set(items.flatMap((i) => i.programmeId ?? []))];
    const titles =
      programmeIds.length > 0
        ? await this.programmes.titlesInTx(tx, plan.personId, programmeIds, {
            personal: me === plan.personId || asksChild(plan.age),
          })
        : new Map<string, string | null>();
    const seen = await this.seenInTx(tx, plan, items);
    const views: GoalView[] = [];
    for (const { sealed, fresh, ...row } of rows) {
      const mine = row.proposedBy === me;
      const under = items.filter((i) => i.goalId === row.id);
      views.push({
        ...row,
        ...(await this.goalWords(tx, row.id, sealed)),
        exercises: under.flatMap(({ versionId }) => {
          const version = versionId ? versions.get(versionId) : undefined;
          return version
            ? [{ versionId: version.id, itemId: version.itemId, title: version.content.title }]
            : [];
        }),
        programmes: under.flatMap(({ programmeId: id }) => {
          const title = id ? titles.get(id) : undefined;
          return id && title !== undefined ? [{ id, title }] : [];
        }),
        works: idsOf(under, "workId").flatMap((id) => seen.works.get(id) ?? []),
        badges: idsOf(under, "badgeId").flatMap((id) => seen.badges.get(id) ?? []),
        mine,
        canChange: rights.decide || (rights.propose && mine && fresh && row.status === "proposed"),
      });
    }
    return views;
  }

  /**
   * The works and badges under the goals that the person may see now, by ID.
   * One that is not here is left out of the plan, and nothing says so.
   */
  private async seenInTx(
    tx: Tx,
    plan: { clubId: string; personId: string },
    items: readonly repo.GoalItemRow[],
  ): Promise<{ works: Map<string, SeenWork>; badges: Map<string, GoalBadge> }> {
    const workIds = idsOf(items, "workId");
    const badgeIds = new Set(idsOf(items, "badgeId"));
    const groupIds =
      workIds.length + badgeIds.size > 0
        ? await this.memberships.groupIdsOfPersonInTx(tx, plan.clubId, plan.personId)
        : [];
    const works = await this.repertoire.theseSeenInGroupsInTx(tx, groupIds, workIds);
    const badges =
      badgeIds.size > 0 ? await this.badges.seenInGroupsInTx(tx, plan.clubId, groupIds) : [];
    return {
      works: new Map(works.map((w) => [w.id, w])),
      badges: new Map(
        badges.filter((b) => badgeIds.has(b.id)).map((b) => [b.id, goalBadge(b)] as const),
      ),
    };
  }

  /**
   * The groups whose works and badges the caller may put under a goal: the
   * person's; to a leader only those they lead, the others are not told.
   */
  private async choiceGroupsInTx(tx: Tx, { plan, rights }: PlanAccess): Promise<string[]> {
    const own = await this.memberships.groupIdsOfPersonInTx(tx, plan.clubId, plan.personId);
    return rights.as === "leader" ? own.filter((id) => rights.leads.includes(id)) : own;
  }

  /** What may be put under a goal: the person's works, and the club's badges on the first page. */
  goalChoices(
    context: TenantContext,
    access: PlanAccess,
    page: { cursor?: string | undefined; limit: number },
  ): Promise<{ works: SeenWork[]; badges: GoalBadge[]; nextCursor: string | null }> {
    return this.db.withTenant(context, async (tx) => {
      const groupIds = await this.choiceGroupsInTx(tx, access);
      const { items: works, nextCursor } = paged(
        await this.repertoire.seenInGroupsInTx(tx, groupIds, {
          cursor: page.cursor,
          limit: page.limit + 1,
        }),
        page.limit,
      );
      const badges = page.cursor
        ? []
        : await this.badges.seenInGroupsInTx(tx, access.plan.clubId, groupIds);
      return { works, badges: badges.map(goalBadge), nextCursor };
    });
  }

  /** An exercise under a goal, whole, for those who read the plan. */
  exercise(
    context: TenantContext,
    { plan }: PlanAccess,
    goalId: string,
    versionId: string,
  ): Promise<TrainingVersion> {
    return this.db.withTenant(context, async (tx) => {
      const goal = await repo.findGoal(tx, plan.planId, goalId);
      const items = goal ? await repo.goalItems(tx, { goalId }) : [];
      const [version] = items.some((i) => i.versionId === versionId)
        ? await this.library.versionsInTx(tx, [versionId])
        : [];
      if (!version) throw new DomainError("not_found");
      return version;
    });
  }

  // --- Goals ---------------------------------------------------------------------------------------

  /** Active at once when whoever decides writes it; else a proposal. */
  writeGoal(
    context: TenantContext,
    access: PlanAccess,
    input: WriteDevelopmentGoalInput,
  ): Promise<string> {
    const { plan, rights } = access;
    return this.db.withTenant(context, async (tx) => {
      await this.requireMayWrite(tx, context, access, rights.as);
      await repo.findPlan(tx, { id: plan.planId }, true);
      const counts = await repo.goalCounts(tx, plan.planId);
      if (rights.decide && counts.active >= DEVELOPMENT_PLAN_LIMITS.activeGoals) {
        throw new DomainError("development_goals_active");
      }
      if (
        counts.all >= DEVELOPMENT_PLAN_LIMITS.goals ||
        (!rights.decide && counts.proposed >= DEVELOPMENT_PLAN_LIMITS.proposedGoals)
      ) {
        throw new DomainError("development_plan_full");
      }
      const id = uuidv7();
      await repo.insertGoal(tx, {
        id,
        clubId: plan.clubId,
        planId: plan.planId,
        sealed: await this.sealGoal(tx, plan.clubId, id, input),
        by: actorPersonId(context),
        as: rights.as!,
        active: rights.decide,
      });
      await this.putItems(tx, context, access, id, input, []);
      await this.record(tx, "development_plan.goal_written", plan.planId);
      await this.written(tx, context, plan);
      return id;
    });
  }

  /** Whoever decides changes the words at any time; who proposed it for a day, until the yes. */
  changeGoal(
    context: TenantContext,
    access: PlanAccess,
    goalId: string,
    input: WriteDevelopmentGoalInput,
  ): Promise<void> {
    const { plan, rights } = access;
    return this.db.withTenant(context, async (tx) => {
      await this.requireMayWrite(tx, context, access, rights.as);
      await repo.findPlan(tx, { id: plan.planId }, true);
      const goal = await this.goalToChange(tx, context, access, goalId);
      const before = await this.goalWords(tx, goal.id, goal.sealed);
      const reworded =
        goal.proposedBy !== actorPersonId(context) &&
        (before.text !== input.text || before.practice !== (input.practice ?? ""));
      await repo.writeGoal(tx, goal.id, {
        sealed: await this.sealGoal(tx, plan.clubId, goal.id, input),
        reworded,
      });
      await this.putItems(
        tx,
        context,
        access,
        goal.id,
        input,
        await repo.goalItems(tx, { goalId: goal.id }),
      );
      await this.record(tx, "development_plan.goal_written", plan.planId);
      await this.written(tx, context, plan);
    });
  }

  /** A yes, reached, closed, or taken up again: by whoever decides. */
  decideGoal(
    context: TenantContext,
    { plan }: PlanAccess,
    goalId: string,
    { status }: PutDevelopmentGoalStatusInput,
  ): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      await repo.findPlan(tx, { id: plan.planId }, true);
      const goal = await repo.findGoal(tx, plan.planId, goalId);
      if (!goal) throw new DomainError("not_found");
      if (goal.status === status) return;
      if (status !== "active" && goal.status !== "active") {
        throw new DomainError("development_goal_status");
      }
      if (
        status === "active" &&
        (await repo.goalCounts(tx, plan.planId)).active >= DEVELOPMENT_PLAN_LIMITS.activeGoals
      ) {
        throw new DomainError("development_goals_active");
      }
      await repo.setGoalStatus(tx, goal.id, status, actorPersonId(context));
      await this.record(tx, "development_plan.goal_decided", plan.planId);
      await this.written(tx, context, plan);
    });
  }

  /** A proposal, by whoever decides or who made it less than a day ago. No goal is deleted. */
  removeGoal(context: TenantContext, access: PlanAccess, goalId: string): Promise<void> {
    const { plan } = access;
    return this.db.withTenant(context, async (tx) => {
      const goal = await this.goalToChange(tx, context, access, goalId);
      if (goal.status !== "proposed") throw new DomainError("development_goal_status");
      await repo.deleteGoal(tx, goal.id);
      await this.record(tx, "development_plan.goal_removed", plan.planId);
    });
  }

  private async goalToChange(
    tx: Tx,
    context: TenantContext,
    { plan, rights }: PlanAccess,
    goalId: string,
  ): Promise<repo.GoalRow> {
    const goal = await repo.findGoal(tx, plan.planId, goalId);
    if (!goal) throw new DomainError("not_found");
    if (rights.decide) return goal;
    if (goal.proposedBy !== actorPersonId(context)) {
      throw new DomainError("development_goal_not_yours");
    }
    if (!goal.fresh || goal.status !== "proposed") throw new DomainError("development_change_late");
    return goal;
  }

  /**
   * Exercises that the writer may use in a plan, or that are there already;
   * and the person's own programmes, put there by them or by the guardian of
   * a child under 13. A leader leaves the programmes as they are: they are not
   * told that there are any.
   */
  private async putItems(
    tx: Tx,
    context: TenantContext,
    access: PlanAccess,
    goalId: string,
    input: WriteDevelopmentGoalInput,
    before: readonly repo.GoalItemRow[],
  ): Promise<void> {
    const { plan } = access;
    const exercises = [...new Set(input.exercises ?? [])];
    const there = new Set(before.flatMap((i) => i.versionId ?? []));
    const added = exercises.filter((id) => !there.has(id));
    if (added.length > 0) {
      await this.library.useInPlanInTx(tx, context, added);
      const versions = await this.library.versionsInTx(tx, added);
      if (versions.length < added.length || versions.some((v) => v.kind !== "exercise")) {
        throw new DomainError("training_plan_unknown");
      }
    }
    const kept = before.flatMap((i) => i.programmeId ?? []);
    let programmes = kept;
    if (input.programmes !== undefined) {
      const personal = actorPersonId(context) === plan.personId || asksChild(plan.age);
      const wanted = [...new Set(input.programmes)];
      const same = wanted.length === kept.length && wanted.every((id) => kept.includes(id));
      if (!same) {
        const titles =
          wanted.length > 0
            ? await this.programmes.titlesInTx(tx, plan.personId, wanted, { personal })
            : new Map<string, string | null>();
        if (!personal || wanted.some((id) => !titles.has(id))) {
          throw new DomainError("development_plan_programme");
        }
        programmes = wanted;
      }
    }
    await repo.putGoalItems(tx, { clubId: plan.clubId, planId: plan.planId, goalId }, [
      ...exercises.map((versionId) => ({ versionId })),
      ...programmes.map((programmeId) => ({ programmeId })),
      ...(await this.worksAndBadges(tx, access, input, before)),
    ]);
  }

  /**
   * As the writer left them. A new one is one of theirs to choose; one that is
   * there may stay. One that the person does not see now stays too, as long as
   * there is room: the writer was not shown it, and it may come back.
   */
  private async worksAndBadges(
    tx: Tx,
    access: PlanAccess,
    input: WriteDevelopmentGoalInput,
    before: readonly repo.GoalItemRow[],
  ): Promise<Partial<repo.GoalItem>[]> {
    const had = { works: idsOf(before, "workId"), badges: idsOf(before, "badgeId") };
    const wanted = {
      works: [...new Set(input.works ?? had.works)],
      badges: [...new Set(input.badges ?? had.badges)],
    };
    const added = {
      works: wanted.works.filter((id) => !had.works.includes(id)),
      badges: wanted.badges.filter((id) => !had.badges.includes(id)),
    };
    if (added.works.length + added.badges.length > 0) {
      const groupIds = await this.choiceGroupsInTx(tx, access);
      const works = await this.repertoire.theseSeenInGroupsInTx(tx, groupIds, added.works);
      const badges =
        added.badges.length > 0
          ? await this.badges.seenInGroupsInTx(tx, access.plan.clubId, groupIds)
          : [];
      if (
        works.length < added.works.length ||
        added.badges.some((id) => !badges.some((b) => b.id === id))
      ) {
        throw new DomainError("development_goal_choice");
      }
    }
    const shown =
      input.works || input.badges ? await this.seenInTx(tx, access.plan, before) : undefined;
    const unseen = {
      works: input.works ? had.works.filter((id) => !shown?.works.has(id)) : [],
      badges: input.badges ? had.badges.filter((id) => !shown?.badges.has(id)) : [],
    };
    const { worksPerGoal, badgesPerGoal } = DEVELOPMENT_PLAN_LIMITS;
    return [
      ...[...new Set([...wanted.works, ...unseen.works])]
        .slice(0, worksPerGoal)
        .map((workId) => ({ workId })),
      ...[...new Set([...wanted.badges, ...unseen.badges])]
        .slice(0, badgesPerGoal)
        .map((badgeId) => ({ badgeId })),
    ];
  }

  // --- Follow-ups ------------------------------------------------------------------------------------

  followups(
    context: TenantContext,
    { plan, rights }: PlanAccess,
    page: { cursor?: string | undefined; limit: number },
  ): Promise<{ items: FollowupView[]; nextCursor: string | null }> {
    const me = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const rows = await repo.followups(tx, plan.planId, {
        cursor: page.cursor ?? null,
        limit: page.limit + 1,
      });
      const items: FollowupView[] = [];
      for (const { sealed, fresh, ...row } of rows.slice(0, page.limit)) {
        const mine = row.authorId === me;
        items.push({
          ...row,
          text: await this.encryption.decrypt(tx, sealed, followupAad(row.id)),
          mine,
          canChange: mine && fresh && rights.writes !== null,
        });
      }
      return { items, nextCursor: rows.length > page.limit ? items.at(-1)!.id : null };
    });
  }

  /** Read by everybody concerned at once. The writer's draft goes. */
  writeFollowup(
    context: TenantContext,
    access: PlanAccess,
    input: WriteDevelopmentFollowupInput,
  ): Promise<string> {
    const { plan, rights } = access;
    return this.db.withTenant(context, async (tx) => {
      const me = actorPersonId(context);
      await this.requireMayWrite(tx, context, access, rights.writes);
      const id = input.clientId ?? uuidv7();
      const there = input.clientId ? await repo.findFollowup(tx, plan.planId, id) : null;
      if (there) {
        if (there.authorId !== me) throw new DomainError("not_found");
        return id;
      }
      const day = await repo.followupDay(tx, plan.clubId, input.day ?? null);
      if (!day) throw new DomainError("development_followup_day");
      await this.requireGoal(tx, plan, input.goalId);
      if ((await repo.followupCount(tx, plan.planId)) >= DEVELOPMENT_PLAN_LIMITS.followups) {
        throw new DomainError("development_plan_full");
      }
      const written = await repo.insertFollowup(tx, {
        id,
        clubId: plan.clubId,
        planId: plan.planId,
        goalId: input.goalId ?? null,
        by: me,
        as: rights.writes!,
        day,
        sealed: await this.encryption.encrypt(tx, plan.clubId, input.text, followupAad(id)),
      });
      // Somebody else's ID, which tells nothing about it.
      if (!written) throw new DomainError("not_found");
      if (rights.writes === "leader") await repo.deleteDraft(tx, plan.planId, me);
      await this.record(tx, "development_plan.followup_written", plan.planId);
      await this.written(tx, context, plan, day);
      return id;
    });
  }

  /** The writer's, for a day. After that a correction is a new one. */
  changeFollowup(
    context: TenantContext,
    { plan }: PlanAccess,
    followupId: string,
    input: ChangeDevelopmentFollowupInput,
  ): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const { id } = await this.followupToChange(tx, context, plan, followupId);
      const sealed = await this.encryption.encrypt(tx, plan.clubId, input.text, followupAad(id));
      await repo.writeFollowup(tx, id, sealed);
      await this.record(tx, "development_plan.followup_changed", plan.planId);
    });
  }

  removeFollowup(context: TenantContext, { plan }: PlanAccess, followupId: string): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const { id } = await this.followupToChange(tx, context, plan, followupId);
      await repo.deleteFollowup(tx, id);
      await this.record(tx, "development_plan.followup_removed", plan.planId);
    });
  }

  private async followupToChange(
    tx: Tx,
    context: TenantContext,
    plan: DevelopmentPlanResource,
    followupId: string,
  ): Promise<repo.FollowupRow> {
    const row = await repo.findFollowup(tx, plan.planId, followupId);
    if (!row || row.authorId !== actorPersonId(context)) throw new DomainError("not_found");
    if (!row.fresh) throw new DomainError("development_change_late");
    return row;
  }

  // --- Follow-ups on time (part C) ----------------------------------------------------------------------

  /**
   * The day for the next one, by whoever may write one. Choosing it tells
   * nobody; on the day itself everybody who reads the plan then is told once.
   */
  putNextFollowup(
    context: TenantContext,
    access: PlanAccess,
    { day }: PutNextDevelopmentFollowupInput,
  ): Promise<void> {
    const { plan, rights } = access;
    return this.db.withTenant(context, async (tx) => {
      await this.requireMayWrite(tx, context, access, rights.writes);
      if (day === ((await repo.findPlan(tx, { id: plan.planId }, true))?.nextOn ?? null)) return;
      if (day === null) await repo.clearNextFollowup(tx, plan.planId);
      else if (
        !(await repo.chooseNextFollowup(tx, plan.planId, day, DEVELOPMENT_PLAN_LIMITS.nextDays))
      ) {
        throw new DomainError("development_next_day");
      }
      await this.record(tx, "development_plan.followup_planned", plan.planId);
    });
  }

  /** The club's templates, for those who may write in the plan. */
  planTemplates(context: TenantContext, { plan }: PlanAccess): Promise<repo.TemplateRow[]> {
    return this.db.withTenant(context, (tx) =>
      repo.templates(tx, plan.clubId, DEVELOPMENT_PLAN_LIMITS.templates),
    );
  }

  /** The same, for those who write them. Not there while the club's switch is off. */
  clubTemplates(context: TenantContext): Promise<repo.TemplateRow[]> {
    return this.templatesInTx(context, (tx) =>
      repo.templates(tx, context.clubId, DEVELOPMENT_PLAN_LIMITS.templates),
    );
  }

  createTemplate(context: TenantContext, input: WriteDevelopmentTemplateInput): Promise<string> {
    const { templates: max } = DEVELOPMENT_PLAN_LIMITS;
    return this.templatesInTx(context, async (tx) => {
      if ((await repo.templates(tx, context.clubId, max)).length >= max) {
        throw new DomainError("development_templates_full");
      }
      const id = uuidv7();
      await repo.insertTemplate(tx, context.clubId, { id, ...input });
      await this.recordTemplate(tx, "development_followup_template.created", id);
      return id;
    });
  }

  /** What is written from it already stays as it is: that was a copy. */
  changeTemplate(
    context: TenantContext,
    id: string,
    input: WriteDevelopmentTemplateInput,
  ): Promise<void> {
    return this.templatesInTx(context, async (tx) => {
      if (!(await repo.updateTemplate(tx, context.clubId, { id, ...input }))) {
        throw new DomainError("not_found");
      }
      await this.recordTemplate(tx, "development_followup_template.changed", id);
    });
  }

  removeTemplate(context: TenantContext, id: string): Promise<void> {
    return this.templatesInTx(context, async (tx) => {
      if (!(await repo.deleteTemplate(tx, context.clubId, id))) throw new DomainError("not_found");
      await this.recordTemplate(tx, "development_followup_template.deleted", id);
    });
  }

  private templatesInTx<T>(context: TenantContext, run: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.withTenant(context, async (tx) => {
      await this.requireClubOn(tx, context.clubId);
      return run(tx);
    });
  }

  private recordTemplate(tx: Tx, action: AuditAction, resourceId: string): Promise<void> {
    return audit.record(tx, {
      action,
      resourceType: TEMPLATE,
      resourceId,
      changedFields: ["name", "questions"],
    });
  }

  // --- A leader's draft ---------------------------------------------------------------------------------

  draft(
    context: TenantContext,
    { plan }: PlanAccess,
  ): Promise<{ text: string; goalId: string | null; savedAt: Date; createdAt: Date } | null> {
    return this.db.withTenant(context, async (tx) => {
      const row = await repo.draft(tx, plan.planId, actorPersonId(context));
      return row
        ? {
            text: await this.encryption.decrypt(tx, row.sealed, draftAad(row.id)),
            goalId: row.goalId,
            savedAt: row.updatedAt,
            createdAt: row.createdAt,
          }
        : null;
    });
  }

  /** For the writer alone; 14 days from the first word, however often it is changed. */
  putDraft(
    context: TenantContext,
    { plan }: PlanAccess,
    input: PutDevelopmentDraftInput,
  ): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const me = actorPersonId(context);
      await this.requireGoal(tx, plan, input.goalId);
      const found = await repo.draft(tx, plan.planId, me);
      const id = found?.id ?? uuidv7();
      const sealed = await this.encryption.encrypt(tx, plan.clubId, input.text, draftAad(id));
      const goalId = input.goalId ?? null;
      if (found) return repo.rewriteDraft(tx, id, { goalId, sealed });
      // One past its days that the daily job has not taken yet.
      await repo.deleteDraft(tx, plan.planId, me);
      await repo.putDraft(tx, {
        id,
        clubId: plan.clubId,
        planId: plan.planId,
        goalId,
        by: me,
        sealed,
      });
    });
  }

  deleteDraft(context: TenantContext, { plan }: PlanAccess): Promise<void> {
    return this.db.withTenant(context, (tx) =>
      repo.deleteDraft(tx, plan.planId, actorPersonId(context)),
    );
  }

  // --- A team's leader ---------------------------------------------------------------------------------------

  /** Those the team has a plan with. */
  teamPlans(
    context: TenantContext,
    groupId: string,
    page: { cursor?: string | undefined; limit: number },
  ) {
    return this.db.withTenant(context, async (tx) => {
      await this.requireTeamOn(tx, context.clubId, groupId);
      return paged(
        await repo.teamPlans(tx, groupId, {
          cursor: page.cursor ?? null,
          limit: page.limit + 1,
        }),
        page.limit,
      );
    });
  }

  /** The caller's own offers, the last 30 days. */
  sentOffers(
    context: TenantContext,
    groupId: string,
    page: { cursor?: string | undefined; limit: number },
  ) {
    return this.db.withTenant(context, async (tx) => {
      await this.requireTeamOn(tx, context.clubId, groupId);
      return paged(
        await repo.sentOffers(tx, groupId, actorPersonId(context), {
          cursor: page.cursor ?? null,
          limit: page.limit + 1,
        }),
        page.limit,
      );
    });
  }

  /**
   * Answers the same whether the person is told now, has been asked before,
   * has said no or has a plan with another team.
   */
  offer(context: TenantContext, groupId: string, personId: string): Promise<void> {
    const { clubId } = context;
    return this.db.withTenant(context, async (tx) => {
      await this.requireTeamOn(tx, clubId, groupId);
      await this.chat.requireMayWriteToInTx(tx, clubId, actorPersonId(context), [personId]);
      const plans = await repo.teamPlans(tx, groupId, { cursor: null, limit: 1000 });
      if (plans.some((p) => p.personId === personId)) {
        throw new DomainError("development_plan_exists");
      }
      const { offered, tell } = await repo.offer(tx, groupId, personId);
      if (!offered) throw new DomainError("not_found");
      if (!tell) return;
      await audit.record(tx, {
        action: "development_plan.offered",
        resourceType: "development_plan_offer",
        resourceId: tell,
      });
      await outbox.publish(tx, "development_plan.offered", { clubId, offerId: tell });
    });
  }

  private async requireTeamOn(tx: Tx, clubId: string, groupId: string): Promise<void> {
    await this.requireClubOn(tx, clubId);
    if (!(await repo.plansOn(tx, clubId, groupId))) throw new DomainError("not_found");
  }

  // --- A copy to take along ---------------------------------------------------------------------------------------

  /** All of it, for the person or a guardian. */
  download(
    context: TenantContext,
    access: PlanAccess,
  ): Promise<{
    goals: GoalView[];
    followups: FollowupView[];
    conversation: OpenedMessage[];
    createdAt: Date;
  }> {
    const { plan } = access;
    return this.db.withTenant(context, async (tx) => {
      const row = await repo.findPlan(tx, { id: plan.planId });
      if (!row) throw new DomainError("not_found");
      const followups: FollowupView[] = [];
      for (const { sealed, fresh: _, ...f } of await repo.followups(tx, plan.planId, {
        cursor: null,
        limit: DEVELOPMENT_PLAN_LIMITS.followups,
      })) {
        const text = await this.encryption.decrypt(tx, sealed, followupAad(f.id));
        const mine = f.authorId === actorPersonId(context);
        followups.push({ ...f, text, mine, canChange: false });
      }
      const goals = await this.goalViews(tx, context, access);
      const conversation = await this.conversation.copyInTx(tx, plan.chatId);
      await this.record(tx, "development_plan.downloaded", plan.planId);
      return { goals, followups, conversation, createdAt: row.createdAt };
    });
  }

  /** A club's part of a "Download my data" file, as the one who asked for it may read it. */
  async exportInTx(
    tx: Tx,
    clubId: string,
    personId: string,
    requesterId: string,
  ): Promise<PlansExport | null> {
    const as = await repo.exportsAs(tx, requesterId, personId);
    if (!as) return null;
    const plans: PlansExport["plans"] = [];
    for (const { chatId, ...plan } of await repo.exportPlans(tx, clubId, personId)) {
      const goals: PlansExport["plans"][number]["goals"] = [];
      const items = await repo.goalItems(tx, { planId: plan.id });
      const seen = await this.seenInTx(tx, { clubId, personId }, items);
      for (const { sealed, fresh: _, ...goal } of await repo.goals(tx, plan.id)) {
        const under = items.filter((i) => i.goalId === goal.id);
        goals.push({
          ...goal,
          ...(await this.goalWords(tx, goal.id, sealed)),
          works: idsOf(under, "workId").flatMap((id) => seen.works.get(id)?.title ?? []),
          badges: idsOf(under, "badgeId").flatMap((id) => seen.badges.get(id)?.name ?? []),
        });
      }
      const followups: PlansExport["plans"][number]["followups"] = [];
      for (const { sealed, fresh: _, ...f } of await repo.followups(tx, plan.id, {
        cursor: null,
        limit: DEVELOPMENT_PLAN_LIMITS.followups,
      })) {
        followups.push({
          ...f,
          text: await this.encryption.decrypt(tx, sealed, followupAad(f.id)),
        });
      }
      const conversation = await this.conversation.copyInTx(tx, chatId, personId);
      plans.push({ ...plan, goals, followups, conversation });
    }
    const written: PlansExport["written"] = [];
    for (const f of as === "person" ? await repo.writtenBy(tx, clubId, personId) : []) {
      const text = await this.encryption.decrypt(tx, f.sealed, followupAad(f.id));
      written.push({ day: f.day, text, createdAt: f.createdAt });
    }
    const wrote = as === "person" ? await this.conversation.writtenInTx(tx, clubId, personId) : [];
    return { plans, written, wrote };
  }

  // --- Parts --------------------------------------------------------------------------------------------------------

  /** Oneself, or the child one acts for or asks about. */
  private async subject(
    tx: Tx,
    context: ActorContext,
    asked: string | undefined,
  ): Promise<{ personId: string; self: boolean; age: number | null }> {
    const acting = context.onBehalfOf ?? null;
    if (acting && asked && asked !== acting) throw new DomainError("not_found");
    const me = actorPersonId(context);
    const row = await repo.subject(tx, me, acting ?? asked ?? me);
    if (!row) throw new DomainError("not_found");
    return { personId: row.personId, self: row.self, age: trainingAge(row.birthDate) };
  }

  private async requireMayWrite(
    tx: Tx,
    context: TenantContext,
    { plan }: PlanAccess,
    as: DevelopmentRole | null,
  ): Promise<void> {
    if (as !== "leader") return;
    await this.chat.requireMayWriteToInTx(tx, plan.clubId, actorPersonId(context), [plan.personId]);
  }

  private async requireGoal(
    tx: Tx,
    plan: DevelopmentPlanResource,
    goalId: string | null | undefined,
  ): Promise<void> {
    if (goalId && !(await repo.findGoal(tx, plan.planId, goalId))) {
      throw new DomainError("not_found");
    }
  }

  private sealGoal(
    tx: Tx,
    clubId: string,
    id: string,
    { text, practice }: WriteDevelopmentGoalInput,
  ): Promise<string> {
    const words: GoalWords = { text, practice: practice ?? "" };
    return this.encryption.encrypt(tx, clubId, JSON.stringify(words), goalAad(id));
  }

  private async goalWords(tx: Tx, id: string, sealed: string): Promise<GoalWords> {
    return JSON.parse(await this.encryption.decrypt(tx, sealed, goalAad(id))) as GoalWords;
  }

  /** The others who read it are told that there is something new, and no more. */
  private async written(
    tx: Tx,
    context: ActorContext,
    { clubId, planId }: { clubId: string; planId: string },
    followedUpOn: string | null = null,
  ): Promise<void> {
    await repo.touchPlan(tx, planId, followedUpOn);
    await outbox.publish(tx, "development_plan.written", {
      clubId,
      planId,
      byPersonId: actorPersonId(context),
    });
  }

  private record(tx: Tx, action: AuditAction, planId: string): Promise<void> {
    return audit.record(tx, { action, resourceType: PLAN, resourceId: planId });
  }
}

function paged<T extends { id: string }>(
  rows: T[],
  limit: number,
): { items: T[]; nextCursor: string | null } {
  const items = rows.slice(0, limit);
  return { items, nextCursor: rows.length > limit ? items.at(-1)!.id : null };
}
