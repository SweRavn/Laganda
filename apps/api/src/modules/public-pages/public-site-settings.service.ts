// SPDX-License-Identifier: AGPL-3.0-only
// What a club and its teams show to everyone (P3.11, ADR 0077): the page on
// and off, its look, blocks and contacts, a team's page, and single things
// shown or hidden. Every change is audited (IDs and field names) and drops
// the page's cached answers.

import { audit, type Database, outbox, type TenantContext, type Tx } from "@laganda/db";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import {
  type CreatePublicContactInput,
  CreatePublicContactSchema,
  groupItemBlock,
  type GroupPublicPage,
  pictureReferences,
  PUBLIC_CONTACTS_MAX,
  PUBLIC_GROUP_ITEMS,
  PUBLIC_ITEMS,
  PUBLIC_POST_PICTURE_SIZES,
  publicBlocks,
  type PublicContactSetting,
  type PublicMarkItem,
  publicPictureKey,
  type PublicSiteSettings,
  type PutPublicMarkInput,
  RESULTS_HINT_BELOW_AGE,
  squadsFunction,
  storedPostText,
  themeColours,
  type TurnOnPublicSiteInput,
  TurnOnPublicSiteSchema,
  type UpdateGroupPublicPageInput,
  UpdateGroupPublicPageSchema,
  type UpdatePublicContactInput,
  UpdatePublicContactSchema,
  type UpdatePublicSiteInput,
  UpdatePublicSiteSchema,
  widensSquads,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, definedOnly, parseInput } from "../../platform/domain/run.ts";
import type { ClubLooksService } from "../club-looks/index.ts";
import type { Club, ClubsService } from "../clubs/index.ts";
import { publicPageGroups, publicSquadCounts } from "../groups/index.ts";
import type { PrivacyAssessmentsService } from "../privacy/index.ts";
import type { ClubRoleRow, ClubRolesService } from "../roles/index.ts";
import {
  picturesForText,
  PUBLIC_MARK_SOURCES,
  publicColours,
  textPictures,
} from "./public-content.ts";
import * as repo from "./public-pages.repository.ts";

type AuditAction = Parameters<typeof audit.record>[1]["action"];

export class PublicSiteSettingsService {
  private readonly db: Database;
  private readonly deps: {
    clubs: ClubsService;
    roles: ClubRolesService;
    looks: ClubLooksService;
    assessments: PrivacyAssessmentsService;
    storage: ObjectStorage | null;
  };

  constructor(db: Database, deps: PublicSiteSettingsService["deps"]) {
    this.db = db;
    this.deps = deps;
  }

  private async recordInTx(
    tx: Tx,
    clubId: string,
    action: AuditAction,
    resource: { type: string; id: string },
    changedFields: string[] = [],
  ): Promise<void> {
    await audit.record(tx, {
      action,
      resourceType: resource.type,
      resourceId: resource.id,
      ...(changedFields.length > 0 ? { changedFields } : {}),
    });
    await outbox.publish(tx, "club.public_site.changed", { clubId });
  }

  // --- The club's page ---------------------------------------------------------------

  settings(context: TenantContext): Promise<PublicSiteSettings> {
    return this.db.withTenant(context, async (tx) =>
      this.settingsInTx(tx, await this.deps.clubs.getClubInTx(tx, context.clubId)),
    );
  }

  private async settingsInTx(tx: Tx, club: Club): Promise<PublicSiteSettings> {
    const site = await repo.findSite(tx, club.id);
    const groups = await publicPageGroups(tx, club.id, { hintAge: RESULTS_HINT_BELOW_AGE });
    const own = new Map((await repo.groupSettings(tx, club.id)).map((s) => [s.groupId, s]));
    // The colours, the header and the logo are the club's look (ADR 0092).
    const { look, logoUpload } = await this.deps.looks.lookInTx(tx, club.id);
    const chosen = publicColours(look, site?.storedColour ?? null);
    const { adjusted, ...colours } = themeColours(chosen.primaryColour, chosen.accentColour);
    return {
      clubId: club.id,
      slug: club.slug,
      on: site?.turnedOnAt != null,
      turnedOnAt: site?.turnedOnAt ? new Date(site.turnedOnAt).toISOString() : null,
      theme: look.headerStyle ?? "clear",
      ...chosen,
      colours,
      adjusted,
      about: site?.about ?? null,
      aboutPictures: await this.aboutPicturesInTx(tx, club.id, site?.about ?? null),
      blocks: publicBlocks(site?.blocks ?? []),
      groupItems: site?.groupItems ?? [],
      indexed: site?.indexed ?? true,
      logo: look.logo,
      logoUrl: this.deps.looks.present(look).logo?.large ?? null,
      logoUpload,
      squads: club.publicSquads,
      postApproval: club.publicPostApproval,
      childrenMonths: club.publicChildrenMonths,
      purposesNotAsked: (["name_publication", "contact_publication"] as const).filter(
        (p) => !club.consentPurposes.includes(p),
      ),
      groups: groups.map((g) => ({
        id: g.id,
        name: g.name,
        slug: own.get(g.id)?.slug ?? "",
        shown: !own.get(g.id)?.hidden,
        childrens: g.childrens,
        items: own.get(g.id)?.items ?? [],
      })),
    };
  }

  /** What the text about the club can show: pictures whose people have said yes (ADR 0077). */
  private async aboutPicturesInTx(
    tx: Tx,
    clubId: string,
    about: string | null,
  ): Promise<PublicSiteSettings["aboutPictures"]> {
    const has = pictureReferences(about ?? "").map((p) => p.id);
    const signedAt = new Date();
    return (await picturesForText(tx, clubId, has)).map(({ id, alt }) => {
      const key = publicPictureKey(id, PUBLIC_POST_PICTURE_SIZES[0]);
      const url = this.deps.storage?.presignView(key, { expiresSeconds: 3600, signedAt });
      return { id, alt, url: url ?? null };
    });
  }

  /**
   * The text about the club as it is stored: a picture it did not have has to
   * be one that a visitor may see now. What it shows is said by the picture.
   */
  private async aboutInTx(tx: Tx, clubId: string, about: string, before: string | null) {
    const ids = pictureReferences(about).map((p) => p.id);
    const had = new Set(pictureReferences(before ?? "").map((p) => p.id));
    const added = ids.filter((id) => !had.has(id));
    if ((await textPictures(tx, clubId, added)).length < added.length) {
      throw new DomainError("public_text_picture_unknown");
    }
    return storedPostText(about, ids);
  }

  update(context: TenantContext, input: UpdatePublicSiteInput): Promise<PublicSiteSettings> {
    const {
      theme,
      squads,
      postApproval,
      childrenMonths,
      primaryColour,
      accentColour,
      withoutAssessment,
      ...data
    } = definedOnly(parseInput(UpdatePublicSiteSchema, input));
    return this.db.withTenant(context, async (tx) => {
      const fields = Object.keys(data) as (keyof typeof data)[];
      if (fields.length > 0) {
        const site = await repo.lockSite(tx, context.clubId);
        if (data.about)
          data.about = await this.aboutInTx(tx, context.clubId, data.about, site.about);
        const changed = fields.filter(
          (key) => JSON.stringify(data[key]) !== JSON.stringify(site[key]),
        );
        if (changed.length > 0) {
          await repo.updateSite(tx, { ...site, ...data });
          await this.recordInTx(
            tx,
            context.clubId,
            "public_site.changed",
            { type: "club", id: context.clubId },
            changed,
          );
        }
      }
      // The colours and the style are the club's look, wherever they are chosen.
      const chosen = definedOnly({ primaryColour, accentColour, headerStyle: theme });
      if (Object.keys(chosen).length > 0) {
        await this.deps.looks.updateInTx(tx, context.clubId, chosen);
      }
      // More names than before: assessed first, or with a reason (P3.31).
      const shows = squads && squadsFunction(squads);
      if (shows) {
        const { publicSquads } = await this.deps.clubs.lockClubInTx(tx, context.clubId);
        if (widensSquads(publicSquads, squads)) {
          await this.deps.assessments.turnOnInTx(tx, context, shows, withoutAssessment);
        }
      }
      // What the club decides for all its teams is a setting of the club.
      const rules = definedOnly({
        publicSquads: squads,
        publicPostApproval: postApproval,
        publicChildrenMonths: childrenMonths,
      });
      const club =
        Object.keys(rules).length > 0
          ? await this.deps.clubs.updatePublicPageRulesInTx(tx, context, rules)
          : await this.deps.clubs.getClubInTx(tx, context.clubId);
      return this.settingsInTx(tx, club);
    });
  }

  /** The switch: the page exists for everyone from now on, or for nobody. */
  turn(
    context: TenantContext,
    on: boolean,
    input: TurnOnPublicSiteInput = {},
  ): Promise<PublicSiteSettings> {
    const { withoutAssessment } = parseInput(TurnOnPublicSiteSchema, input);
    const by = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const site = on
        ? await repo.lockSite(tx, context.clubId)
        : await repo.findSite(tx, context.clubId);
      if (site && (site.turnedOnAt !== null) !== on) {
        if (on) {
          await this.deps.assessments.turnOnInTx(tx, context, "public_page", withoutAssessment);
        }
        await repo.setOn(tx, site.id, on ? by : null);
        await this.recordInTx(
          tx,
          context.clubId,
          on ? "public_site.turned_on" : "public_site.turned_off",
          { type: "club", id: context.clubId },
        );
      }
      return this.settingsInTx(tx, await this.deps.clubs.getClubInTx(tx, context.clubId));
    });
  }

  // --- A team's page ----------------------------------------------------------------------

  /** `counts`: the viewer sees everyone in the group, so also how many are shown. */
  groupPage(
    context: TenantContext,
    groupId: string,
    options: { counts: boolean },
  ): Promise<GroupPublicPage> {
    return this.db.withTenant(context, (tx) => this.groupPageInTx(tx, context, groupId, options));
  }

  private async groupPageInTx(
    tx: Tx,
    context: TenantContext,
    groupId: string,
    options: { counts: boolean },
  ): Promise<GroupPublicPage> {
    const { clubId } = context;
    // Boards, committees and collections have no page.
    const [group] = await publicPageGroups(tx, clubId, {
      groupId,
      hintAge: RESULTS_HINT_BELOW_AGE,
    });
    if (!group) throw new DomainError("not_found");
    const club = await this.deps.clubs.getClubInTx(tx, clubId);
    const site = await repo.findSite(tx, clubId);
    const [own] = await repo.groupSettings(tx, clubId, { groupId });
    const shows = own?.shows ?? "names";
    const on = new Set(own?.items ?? []);
    const rules = {
      allowed: site?.groupItems ?? [],
      squads: club.publicSquads,
      childrens: group.childrens,
      shows,
    };
    const groupsShown = publicBlocks(site?.blocks ?? []).some((b) => b.key === "groups" && b.shown);
    return {
      groupId,
      clubSlug: club.slug,
      slug: own?.slug ?? "",
      siteOn: site?.turnedOnAt != null,
      shown: groupsShown && !own?.hidden,
      childrens: group.childrens,
      shows,
      introduction: own?.introduction ?? null,
      memberPosts: own?.memberPosts ?? false,
      resultsHint: group.young,
      items: PUBLIC_GROUP_ITEMS.filter((key) => PUBLIC_ITEMS[key].available).map((key) => ({
        key,
        on: on.has(key),
        blockedBy: groupItemBlock(key, rules),
      })),
      squad: options.counts ? await publicSquadCounts(tx, clubId, groupId) : null,
    };
  }

  updateGroupPage(
    context: TenantContext,
    groupId: string,
    input: UpdateGroupPublicPageInput,
    options: { counts: boolean },
  ): Promise<GroupPublicPage> {
    const data = definedOnly(parseInput(UpdateGroupPublicPageSchema, input));
    return this.db.withTenant(context, async (tx) => {
      const { clubId } = context;
      const [group] = await publicPageGroups(tx, clubId, {
        groupId,
        hintAge: RESULTS_HINT_BELOW_AGE,
      });
      if (!group) throw new DomainError("not_found");
      const club = await this.deps.clubs.getClubInTx(tx, clubId);
      const site = await repo.lockSite(tx, clubId);
      const [own] = await repo.groupSettings(tx, clubId, { groupId, lock: true });
      if (!own) throw new DomainError("not_found");
      const shows = data.shows ?? own.shows;
      const allowed = (key: (typeof own.items)[number]) =>
        groupItemBlock(key, {
          allowed: site.groupItems,
          squads: club.publicSquads,
          childrens: group.childrens,
          shows,
        });
      // Only what is turned on now is refused; what a changed choice between
      // names and times rules out is turned off with it.
      for (const key of data.items ?? []) {
        if (own.items.includes(key) && !data.shows) continue;
        const block = allowed(key);
        if (block === "club") throw new DomainError("public_item_not_allowed");
        if (block === "squads") throw new DomainError("public_squads_not_allowed");
        if (block === "names_or_times") throw new DomainError("public_names_or_times");
      }
      const items = (data.items ?? own.items).filter(
        (key) => !data.shows || allowed(key) !== "names_or_times",
      );
      const next = {
        groupId,
        items,
        shows,
        introduction: data.introduction === undefined ? own.introduction : data.introduction,
        memberPosts: data.memberPosts ?? own.memberPosts,
      };
      const changed = (["items", "shows", "introduction", "memberPosts"] as const).filter(
        (key) => JSON.stringify(next[key]) !== JSON.stringify(own[key]),
      );
      if (changed.length > 0) {
        await repo.updateGroupSettings(tx, next);
        await this.recordInTx(
          tx,
          clubId,
          "public_site.group_changed",
          { type: "group", id: groupId },
          changed,
        );
      }
      return this.groupPageInTx(tx, context, groupId, options);
    });
  }

  // --- Marks -----------------------------------------------------------------------------

  /** The groups a thing belongs to (empty: the club's own); not found: no such thing. */
  markGroups(context: TenantContext, item: PublicMarkItem, sourceId: string): Promise<string[]> {
    return this.db.withTenant(context, async (tx) => {
      const groups = await PUBLIC_MARK_SOURCES[item].groupsOf(tx, context.clubId, sourceId);
      if (!groups) throw new DomainError("not_found");
      return groups;
    });
  }

  async mark(context: TenantContext, item: PublicMarkItem, sourceId: string): Promise<boolean> {
    const shown = await this.db.withTenant(context, (tx) =>
      repo.findMark(tx, context.clubId, item, sourceId),
    );
    return shown ?? PUBLIC_ITEMS[item].marks === "opt_out";
  }

  setMark(
    context: TenantContext,
    item: PublicMarkItem,
    sourceId: string,
    { shown }: PutPublicMarkInput,
  ): Promise<void> {
    const by = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      if (!(await PUBLIC_MARK_SOURCES[item].groupsOf(tx, context.clubId, sourceId))) {
        throw new DomainError("not_found");
      }
      const id = await repo.putMark(tx, { clubId: context.clubId, item, sourceId, shown, by });
      if (!id) return;
      await this.recordInTx(
        tx,
        context.clubId,
        shown ? "public_site.thing_shown" : "public_site.thing_hidden",
        { type: "public_mark", id },
      );
    });
  }

  // --- Contacts ----------------------------------------------------------------------------

  private toContact(row: repo.ContactRow, roles: ReadonlyMap<string, ClubRoleRow>) {
    const role = row.roleId ? roles.get(row.roleId) : undefined;
    return { ...row, role: role ? { key: role.templateKey, names: role.names } : null };
  }

  private async rolesInTx(tx: Tx, clubId: string): Promise<Map<string, ClubRoleRow>> {
    return new Map((await this.deps.roles.rolesOfClubInTx(tx, clubId)).map((r) => [r.id, r]));
  }

  contacts(context: TenantContext): Promise<PublicContactSetting[]> {
    return this.db.withTenant(context, async (tx) => {
      const rows = await repo.contacts(tx, context.clubId, { limit: PUBLIC_CONTACTS_MAX });
      const roles = await this.rolesInTx(tx, context.clubId);
      return rows.map((r) => this.toContact(r, roles));
    });
  }

  createContact(
    context: TenantContext,
    input: CreatePublicContactInput,
  ): Promise<PublicContactSetting> {
    const data = parseInput(CreatePublicContactSchema, input);
    const { clubId } = context;
    return this.db.withTenant(context, async (tx) => {
      // Serialises the count.
      await repo.lockSite(tx, clubId);
      if (
        (await repo.contacts(tx, clubId, { limit: PUBLIC_CONTACTS_MAX })).length >=
        PUBLIC_CONTACTS_MAX
      ) {
        throw new DomainError("public_contacts_full");
      }
      if (data.groupId) {
        const [group] = await publicPageGroups(tx, clubId, {
          groupId: data.groupId,
          hintAge: RESULTS_HINT_BELOW_AGE,
        });
        if (!group) throw new DomainError("not_found");
      }
      const roles = await this.rolesInTx(tx, clubId);
      if (data.roleId) {
        const role = roles.get(data.roleId);
        if (role?.scope !== (data.groupId ? "group" : "club")) {
          throw new DomainError("public_contact_role_invalid");
        }
      }
      const row = await repo.insertContact(tx, { clubId, ...data });
      await this.recordInTx(tx, clubId, "public_site.contacts_changed", {
        type: "public_contact",
        id: row.id,
      });
      return this.toContact(row, roles);
    });
  }

  updateContact(
    context: TenantContext,
    contactId: string,
    input: UpdatePublicContactInput,
  ): Promise<PublicContactSetting> {
    const data = definedOnly(parseInput(UpdatePublicContactSchema, input));
    return this.db.withTenant(context, async (tx) => {
      const [current] = await repo.contacts(tx, context.clubId, { id: contactId, limit: 1 });
      if (!current) throw new DomainError("not_found");
      const next = { ...current, ...data };
      // A role is named by the club's list of roles, a function by its label.
      if ((next.roleId === null) === (next.label === null)) throw new DomainError("invalid_input");
      await repo.updateContact(tx, next);
      await this.recordInTx(
        tx,
        context.clubId,
        "public_site.contacts_changed",
        { type: "public_contact", id: contactId },
        Object.keys(data),
      );
      return this.toContact(next, await this.rolesInTx(tx, context.clubId));
    });
  }

  deleteContact(context: TenantContext, contactId: string): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      if (!(await repo.deleteContact(tx, context.clubId, contactId))) {
        throw new DomainError("not_found");
      }
      await this.recordInTx(tx, context.clubId, "public_site.contacts_changed", {
        type: "public_contact",
        id: contactId,
      });
    });
  }
}
