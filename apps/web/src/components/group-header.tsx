// SPDX-License-Identifier: AGPL-3.0-only
// The top of a group's pages (ADR 0055, rule 12): its name, what it is, and
// tabs for the parts of what it does. A part with several pages has a page of
// its own with a row for each (GroupPart); with one, the tab leads straight
// there. Everything only for those who may open it; the pages check again.
import { enumKey, groupTexts, profileFieldName, profileName, profileWord } from "@laganda/i18n";
import {
  assignmentField,
  GROUP_KINDS_WITHOUT_ACTIVITIES,
  GROUP_KINDS_WITHOUT_PLACES,
  type GroupDetail,
  isForMeetings,
  playsMatches,
  PUBLIC_GROUP_KINDS,
  type ShownFunctionKey,
  shows,
} from "@laganda/shared";
import { LinkButton, LinkRows, type MoreItem, type RowItem, type TabItem } from "@laganda/ui/links";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { cache, type ReactNode } from "react";

import {
  getEntitlements,
  getGivenProgrammes,
  getGroup,
  getGroupBlogGlance,
  getGroupCalendarIfAllowed,
  getGroupFilmSettings,
  getGroupPosts,
  getMatchCalendars,
  getMe,
  getMyPermissions,
  getOccasion,
  getTeamDevelopmentSettings,
  groupSharesWorkouts,
} from "../server/data.ts";
import { answersOccasions } from "./occasion.tsx";
import { historyItem, type Parts, pathBelow, SubPageHeader } from "./thing-header.tsx";

export const GROUP_PARTS = ["activities", "members", "match", "money", "settings"] as const;
export type GroupPartKey = (typeof GROUP_PARTS)[number];

interface Part {
  key: string;
  label: string;
  /** Shows something itself, not only its rows: the calendar, who is in the group. */
  page?: boolean;
  /** The calendar: the viewer plans in it. */
  plans?: boolean;
  rows: RowItem[];
}

/** The pages of a group that belong to a tab, by the first part of their address. */
const TAB_OF: Record<string, string> = {
  activities: "activities",
  attendance: "activities",
  "member-questions": "activities",
  programmes: "activities",
  duties: "activities",
  carpools: "activities",
  "match-calendars": "activities",
  "match-moves": "activities",
  bookings: "activities",
  series: "activities",
  "shared-workouts": "activities",
  "training-tips": "activities",
  "given-programmes": "activities",
  "development-plans": "members",
  members: "members",
  manage: "members",
  parts: "members",
  "member-details": "members",
  sizes: "members",
  dietary: "members",
  consents: "members",
  waitlist: "members",
  reached: "members",
  collection: "members",
  announcements: "announcements",
  blog: "blog",
  documents: "documents",
  occasion: "members",
  occasions: "activities",
  match: "match",
  rules: "match",
  "playing-time": "match",
  works: "match",
  badges: "match",
  money: "money",
  "cash-desk": "money",
  budget: "money",
  fees: "money",
  settings: "settings",
  edit: "settings",
  profile: "settings",
  automations: "settings",
  "public-page": "settings",
  film: "settings",
  "public-posts": "activities",
  move: "settings",
  archive: "settings",
  history: "settings",
};

/** Film in the group (P4.1), for its leaders; null: off for the service or the club, or not theirs. */
async function filmSettingsOf(group: GroupDetail) {
  if ((await getEntitlements(group.clubId))?.features.streaming !== true) return null;
  const settings = await getGroupFilmSettings(group.id);
  return settings?.clubOn ? settings : null;
}

/** Gives the group or somebody in it training programmes (P3.38 part B), or reads the group's. */
async function givesProgrammes(group: GroupDetail, plans: boolean): Promise<boolean> {
  if (group.archived || (await getMe()).myTraining !== true) return false;
  const mine = await getMyPermissions(group.clubId);
  const writes = mine.groups.some(
    (g) => g.groupId === group.id && g.permissions.includes("group.person_programmes.write"),
  );
  if (writes) return true;
  if (!plans && !mine.permissions.includes("club.training_library.manage")) return false;
  const page = await getGivenProgrammes(group.id, "group");
  return page !== null && (page.canGive || page.items.length > 0);
}

/** The parts of a group for the viewer, with their pages. */
const groupParts = cache(async (groupId: string): Promise<Part[]> => {
  const group = await getGroup(groupId);
  const noActivities = GROUP_KINDS_WITHOUT_ACTIVITIES.includes(group.kind);
  // A section's groups have what goes with places and presence; it has activities only.
  const team = !GROUP_KINDS_WITHOUT_PLACES.includes(group.kind);
  // A temporary group has activities, and nothing that goes with money, places
  // or a blog; after its last day nothing new is planned (ADR 0101).
  const temporary = group.kind === "occasion";
  const now = new Date();
  const mayHavePage = PUBLIC_GROUP_KINDS.some((kind) => kind === group.kind) && !group.archived;
  const [t, calendar, entitlements, blog, film, occasion] = await Promise.all([
    getTranslations(),
    // What the viewer may do with the activities is said with the calendar: a minute of it.
    noActivities
      ? null
      : getGroupCalendarIfAllowed(
          group.id,
          now.toISOString(),
          new Date(now.getTime() + 60_000).toISOString(),
        ),
    mayHavePage ? getEntitlements(group.clubId) : null,
    group.kind === "collection" || temporary ? null : getGroupBlogGlance(group.id),
    !team || group.archived ? null : filmSettingsOf(group),
    temporary ? getOccasion(group.id) : null,
  ]);
  const onSite = entitlements?.features.public_pages === true;
  const posts = onSite ? await getGroupPosts(group.id, "limit=1") : null;
  const base = `/groups/${group.id}`;
  const tools = temporary ? [] : (group.profile?.tools ?? []);
  const plans = calendar?.canManage === true && !occasion?.ended && !occasion?.archived;
  const reads = calendar?.canReadAttendance === true;
  const row = (
    key: string,
    label: string,
    hint: string | null = null,
    path = `${base}/${key}`,
  ): RowItem => ({ key, href: path, label, hint, testId: `group-row-${key}` });
  const when = (yes: unknown, item: () => RowItem) => (yes ? [item()] : []);
  // The leaders of this very group, where the club has it on (P3.25 part D).
  // So with the plans for one person's development (P3.41): null, not for the viewer or the club.
  // Matches come from a calendar link (ADR 0105) to groups that play matches; one that has a link keeps it.
  const followsMatches = async () =>
    plans &&
    team &&
    !group.archived &&
    (playsMatches(group.profile) || (await getMatchCalendars(group.id)).items.length > 0);
  const [sharing, given, development, follows] = await Promise.all([
    plans && !temporary && !group.archived && groupSharesWorkouts(group.id),
    !temporary && givesProgrammes(group, plans),
    plans && !temporary && !group.archived && team ? getTeamDevelopmentSettings(group.id) : null,
    followsMatches(),
  ]);
  // What suits the group (ADR 0093); who may open it is the permissions' to say.
  const has = (key: ShownFunctionKey) => shows(group.profile, key);
  const assignment = assignmentField(group.profile);
  const texts = groupTexts(group.profile);
  const matches = group.canManagePlayingTime || tools.includes("rules");
  return [
    {
      key: "activities",
      label: t(texts.activities),
      page: calendar !== null,
      plans,
      rows: [
        ...(calendar
          ? [
              ...when(team && reads, () =>
                row("attendance", t("attendance.summary"), t("group.rows.attendance")),
              ),
              ...when(follows, () =>
                row("match-calendars", t("matchCalendar.title"), t("group.rows.matchCalendars")),
              ),
              ...when(follows, () =>
                row("match-moves", t("matchMoves.asked.title"), t("group.rows.matchMoves")),
              ),
              ...when(team && plans && has("duties"), () =>
                row("duties", t("duties.title"), t("group.rows.duties")),
              ),
              ...when(plans, () =>
                row("bookings", t("facilities.groupTitle"), t("group.rows.bookings")),
              ),
              ...when(sharing, () =>
                row(
                  "shared-workouts",
                  t("workoutSharing.leader.title"),
                  t("workoutSharing.leader.hint"),
                ),
              ),
              ...when(sharing, () =>
                row("training-tips", t("workoutSharing.tips.title"), t("workoutSharing.tips.hint")),
              ),
              ...when(given, () =>
                row(
                  "given-programmes",
                  t("givenProgrammes.title"),
                  t("givenProgrammes.leader.hint"),
                ),
              ),
              ...when(team && has("programmes"), () =>
                row("programmes", t("programmes.title"), t("group.rows.programmes")),
              ),
              ...when(team && has("carpools"), () =>
                row("carpools", t("carpool.stats"), t("group.rows.carpools")),
              ),
            ]
          : []),
        ...when(!calendar && given, () =>
          row("given-programmes", t("givenProgrammes.title"), t("givenProgrammes.leader.hint")),
        ),
        ...when(answersOccasions(group), () =>
          row("occasions", t("occasions.title"), t("occasions.rowTeam")),
        ),
        // What the meetings gave one to do.
        ...when(calendar && isForMeetings(group.profile), () =>
          row("tasks", t("tasks.title"), t("tasks.intro"), "/me/tasks"),
        ),
        ...when(posts && (posts.kinds.length > 0 || posts.items.length > 0), () =>
          row(
            "public-posts",
            t("publicSiteAdmin.team.posts.title"),
            has("matches") ? t("group.rows.publicPosts") : null,
          ),
        ),
      ],
    },
    {
      key: "members",
      label: profileWord(t, group.profile?.words, "member")?.many ?? t("group.members"),
      page: true,
      rows: [
        ...when(group.kind === "collection", () =>
          row("collection", t("sections.collectionGroups"), t("group.rows.collection")),
        ),
        ...when(occasion, () =>
          row("occasion", t("occasions.groupTitle"), t("occasions.rowOccasion")),
        ),
        ...when(group.canManage || group.canManageMembers || group.canManageOwners, () =>
          row(
            "manage",
            t("groupAdmin.title"),
            // "Uppdrag" is another row there: chair, treasurer and so on.
            t(assignment ? "group.rows.manageOnly" : "group.rows.manage"),
          ),
        ),
        ...when(team && has("parts"), () =>
          row(
            "parts",
            profileWord(t, group.profile?.words, "part")?.many ?? t("profiles.parts.title"),
            t("group.rows.parts"),
          ),
        ),
        ...when(
          group.canManageMembers &&
            !temporary &&
            !group.archived &&
            (group.profile?.fields ?? []).some((f) => f.on === "member"),
          () =>
            row(
              "member-details",
              assignment ? profileFieldName(t, assignment) : t("profiles.memberDetails.title"),
              t(assignment ? "group.rows.assignment" : "group.rows.memberDetails"),
            ),
        ),
        ...when(development, () =>
          row(
            "development-plans",
            t("developmentPlans.leader.title"),
            t("developmentPlans.leader.hint"),
          ),
        ),
        ...when(group.canManageWaitlist && has("waitlist"), () =>
          row("waitlist", t("waitlist.tab"), t("group.rows.waitlist")),
        ),
        ...when(group.canReadSizes && (has("sizes") || has("jersey_numbers")), () =>
          row(
            "sizes",
            has("sizes") && has("jersey_numbers")
              ? t("sizes.link")
              : t(`profiles.functionNames.${has("sizes") ? "sizes" : "jersey_numbers"}`),
            has("sizes") && has("jersey_numbers") ? t("group.rows.sizes") : null,
          ),
        ),
        ...when(group.canReadDietary, () =>
          row("dietary", t("dietary.link"), t("group.rows.dietary")),
        ),
        ...when(team && reads && has("consents"), () =>
          row("consents", t("privacy.groupConsents"), t("group.rows.consents")),
        ),
        ...when(group.canReadReachedMembers, () =>
          row("reached", t("sections.reachedTitle"), t("group.rows.reached")),
        ),
      ],
    },
    {
      key: "announcements",
      label: t("announcements.title"),
      rows: [row("announcements", t("announcements.title"))],
    },
    {
      key: "blog",
      label: t(blog?.isNew ? "posts.tabNew" : "posts.title"),
      rows: when(blog && (blog.hasPosts || (blog.canWrite && !group.archived)), () =>
        row("blog", t("posts.title")),
      ),
    },
    {
      key: "documents",
      label: t(texts.documents),
      rows: [row("documents", t(texts.documents))],
    },
    {
      key: "match",
      label: t(matches ? "group.tabs.match" : "profiles.group.title"),
      rows: [
        ...when(tools.includes("rules"), () =>
          row("rules", t("profiles.toolNames.rules"), t("group.rows.rules")),
        ),
        ...when(group.canManagePlayingTime, () =>
          row("playing-time", t("matches.season.title"), t("group.rows.playingTime")),
        ),
        ...when(group.canManagePlayingTime, () =>
          row(
            "match-formats",
            t("matches.admin.title"),
            t("group.rows.matchFormats"),
            `/clubs/${group.clubId}/match-formats`,
          ),
        ),
        ...when(tools.includes("repertoire"), () =>
          row("works", t("profiles.toolNames.repertoire"), t("group.rows.works")),
        ),
        ...when(group.canGiveBadges, () =>
          row("badges", t("badges.title"), t("group.rows.badges")),
        ),
      ],
    },
    {
      key: "money",
      label: t("group.tabs.money"),
      rows: [
        ...when(group.canReadMoneySummary, () =>
          row(
            "summary",
            t("sections.moneyTitle"),
            t("group.rows.moneySummary"),
            `${base}/money#money-summary`,
          ),
        ),
        ...when(group.canReadCashDesk, () =>
          row("cash-desk", t(texts.cashDesk), t("group.rows.cashDesk")),
        ),
        ...when(group.canReadBudget, () =>
          row("budget", t("budgets.title"), t("group.rows.budget")),
        ),
        ...when(group.canReadFees, () => row("fees", t("fees.groupLink"), t("group.rows.fees"))),
      ],
    },
    {
      key: "settings",
      label: t("group.tabs.settings"),
      rows: [
        ...when(group.canManage, () =>
          row(
            "edit",
            t("groupForm.editTitle"),
            temporary
              ? t("occasions.name")
              : t(
                  has("birth_years") || has("waitlist") ? "group.rows.edit" : "group.rows.editName",
                ),
          ),
        ),
        ...when(group.canManage && !temporary, () =>
          row("profile", t("profiles.group.title"), t("group.rows.profile")),
        ),
        ...when(group.canManageAutomations && !group.archived, () =>
          row("automations", t("automations.title"), t("group.rows.automations")),
        ),
        ...when(film, () => row("film", t("film.group.title"), t("film.group.row"))),
        ...when(onSite && group.canManagePublicPage, () =>
          row("public-page", t("publicSiteAdmin.team.link"), t("group.rows.publicPage")),
        ),
        ...when(group.canManage && !group.archived && !noActivities && !temporary, () =>
          row(
            "subgroup",
            t("groupForm.newSubgroup"),
            t("group.rows.subgroup"),
            `/clubs/${group.clubId}/groups/new?parentGroupId=${group.id}`,
          ),
        ),
        ...when(group.canMove && !group.archived, () =>
          row("move", t("sections.moveTitle"), t("group.rows.move")),
        ),
        ...when(group.canManage && !group.archived, () =>
          row("archive", t("groupForm.archiveTitle"), t("group.rows.archive")),
        ),
      ],
    },
  ].filter((part) => part.page || part.rows.length > 0);
});

const isPart = (key: string): key is GroupPartKey => GROUP_PARTS.some((p) => p === key);

/** What a part is called for this group ("Spelare", "Körsångare"): its tab and its page's heading. */
export async function groupPartLabel(groupId: string, key: GroupPartKey): Promise<string> {
  return (await groupParts(groupId)).find((p) => p.key === key)?.label ?? "";
}

/** Whether the viewer sees the group's activities. */
export const groupReadsCalendar = async (groupId: string): Promise<boolean> =>
  (await groupParts(groupId)).some((p) => p.key === "activities" && p.page === true);

/** The tabs and the "Mer" menu of a group, for its header. */
export async function groupTabs(group: GroupDetail): Promise<Parts> {
  const base = `/groups/${group.id}`;
  const [t, below, parts, history] = await Promise.all([
    getTranslations(),
    pathBelow(base),
    groupParts(group.id),
    historyItem(group.clubId, base),
  ]);
  const segment = below.split("/")[1] ?? "";
  const here = segment ? TAB_OF[segment] : "start";
  const tabs: TabItem[] = [
    { key: "start", href: base, label: t("nav.overview"), current: here === "start" },
    ...parts.map((part) => ({
      key: part.key,
      href:
        isPart(part.key) && (part.page || part.rows.length > 1)
          ? `${base}/${part.key}`
          : part.rows[0]!.href,
      // One page only: it is what the tab leads to.
      label:
        isPart(part.key) && part.key === "match" && part.rows.length === 1
          ? part.rows[0]!.label
          : part.label,
      current: part.key === here,
      testId: `group-tab-${part.key}`,
    })),
  ];
  const more: (MoreItem | null)[] = [history];
  return { name: group.name, tabs, more };
}

/** What a group is, in one line: its kind, what it does where that says more, and whether it is archived. */
export async function groupFacts(group: GroupDetail): Promise<string> {
  const t = await getTranslations();
  const { profile } = group;
  const chosen = profile && profile.source !== "none" && profile.source !== "kind";
  const facts = [
    t(enumKey("kinds", group.kind)),
    chosen ? profileName(t, profile) : null,
    group.archived ? t("groups.archived") : null,
  ].filter(Boolean);
  return [...new Set(facts)].join(" · ");
}

/** The header of every page of a group but its start page. */
export async function GroupHeader({ group }: { group: GroupDetail }) {
  const [facts, parts] = await Promise.all([groupFacts(group), groupTabs(group)]);
  return <SubPageHeader name={group.name} facts={facts} parts={parts} />;
}

/** A part's own page: what it shows itself, and a row for each of its pages. */
export async function GroupPart({
  groupId,
  part: key,
  content,
  children,
}: {
  groupId: string;
  part: GroupPartKey;
  /** What the part shows itself: beside the rows on a wide screen, below them on a narrow one. */
  content?: ReactNode;
  /** The heading, and buttons for what one does there. */
  children: ReactNode;
}) {
  const part = (await groupParts(groupId)).find((p) => p.key === key);
  if (!part) notFound();
  const rows = (
    <LinkRows
      items={part.rows
        // The summary (a section's money) is on the page itself.
        .filter((r) => r.key !== "summary")
        // Above the list on a phone, the rows are short: names only.
        .map((r) =>
          content && r.hint ? { ...r, hint: <span className="max-sm:hidden">{r.hint}</span> } : r,
        )}
      testId={`group-part-${key}`}
    />
  );
  return (
    <div className="space-y-4">
      {children}
      {content && part.rows.length > 0 ? (
        <div className="grid items-start gap-x-10 gap-y-6 lg:grid-cols-[17rem_minmax(0,1fr)]">
          {rows}
          <div className="min-w-0 space-y-8">{content}</div>
        </div>
      ) : (
        (content ?? rows)
      )}
    </div>
  );
}

/** "Ny aktivitet" and "Ny träningsserie", for those who plan the group's activities. */
export async function NewActivityButtons({ groupId }: { groupId: string }) {
  const [t, parts] = await Promise.all([getTranslations(), groupParts(groupId)]);
  if (!parts.some((p) => p.plans)) return null;
  const texts = groupTexts((await getGroup(groupId)).profile);
  return (
    <>
      <LinkButton
        href={`/groups/${groupId}/activities/new`}
        look="primary"
        data-testid="new-activity"
      >
        {t(texts.newOne)}
      </LinkButton>
      <LinkButton href={`/groups/${groupId}/series/new`} data-testid="new-series">
        {t(texts.newSeries)}
      </LinkButton>
    </>
  );
}
