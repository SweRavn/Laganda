// SPDX-License-Identifier: AGPL-3.0-only
// A group: owners, leaders and members, as the API returns them (people the
// viewer may not see are left out by the API; protected people carry the
// crossed-camera icon). The roster is keyset-paginated. With protected
// people on screen, screenshots are blocked (Android) and the app switcher
// snapshot is blurred (iOS). Since P2.7g the coming activities with "Skapa
// samåkning", and for leaders "Ny aktivitet", "Närvaro", "Nytt anslag" and
// "Ny kanal" (each shown only to those who may). Since P3.20 a section
// lists the groups below it and a collection its groups; neither has
// activities of its own, and a reached member sees the section's chat and
// announcements but not its roster. Since P3.34 at most three buttons come
// before the coming activities; the rest is folded under "Hantera laget".

import { ApiError } from "@laganda/api-client";
import {
  activityName,
  assignmentName,
  enumKey,
  groupFunctionName,
  groupTexts,
  ownRoleName,
  profileFieldName,
  profileWord,
} from "@laganda/i18n";
import {
  assignmentField,
  byAssignment,
  GROUP_KINDS_NOT_IN_OCCASIONS,
  GROUP_KINDS_WITHOUT_ACTIVITIES,
  GROUP_KINDS_WITHOUT_PLACES,
  isSport,
  playsMatches,
  SHARING_GROUP_KINDS,
  type ShownFunctionKey,
  shows,
} from "@laganda/shared";
import { router, Stack } from "expo-router";
import { View } from "react-native";
import { useLocale, useTranslations } from "use-intl";

import { useBookingPlaces } from "../../../api/bookings.ts";
import { usePrefetchBudget } from "../../../api/budgets.ts";
import { usePrefetchCashDesk } from "../../../api/cash-desks.ts";
import { useTeamPlans } from "../../../api/development-plans.ts";
import { useGroupFiles } from "../../../api/group-files.ts";
import { useMatchCalendars } from "../../../api/match-calendars.ts";
import { useTeamForms } from "../../../api/match-rules.ts";
import { useOccasion } from "../../../api/occasions.ts";
import { useGroupPosts, useLocalPosts, usePublicPages } from "../../../api/public-posts.ts";
import {
  type RosterEntry,
  useActivityDefaults,
  useCarpoolSummaries,
  useClubGroups,
  useCollection,
  useGroup,
  useGroupAnnouncements,
  useGroupCalendar,
  useGroupChats,
  useMe,
  useMyCarpoolSettings,
  useMyPermissions,
  useRoster,
} from "../../../api/queries.ts";
import { useGroupTips } from "../../../api/workout-sharing.ts";
import { AnnouncementRow } from "../../../components/announcements.tsx";
import { GroupBlogEntry } from "../../../components/blog.tsx";
import { CarpoolQuickButton } from "../../../components/carpool.tsx";
import { CashDeskSummarySection } from "../../../components/cash-desks.tsx";
import { ChatRow } from "../../../components/chat-parts.tsx";
import { DataAge } from "../../../components/data-age.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import { groupTree, subtreeOf } from "../../../components/group-tree.ts";
import { OccasionNotices, useDayText } from "../../../components/occasions.tsx";
import { PersonName } from "../../../components/person-name.tsx";
import { useDetailLines, withValues } from "../../../components/profile-details.tsx";
import { useProtectScreen } from "../../../components/protect-screen.ts";
import { RoleBadge } from "../../../components/role-badge.tsx";
import { holds } from "../../../components/roles.ts";
import { useIdParam } from "../../../components/route-id.ts";
import { SponsorRow } from "../../../components/sponsor-row.tsx";
import {
  Body,
  Button,
  EmptyState,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../components/ui.tsx";
import { WriteToLeaders } from "../../../components/write-to-leaders.tsx";
import { useFormatter } from "../../../i18n/use-formatter.ts";
import { useSession } from "../../../state/session.tsx";
import { useTheme } from "../../../theme.ts";
import NotFound from "../../+not-found.tsx";

export default function GroupScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <Group groupId={groupId} />;
}

function Group({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const locale = useLocale();
  const theme = useTheme();
  const format = useFormatter();
  const detailLines = useDetailLines();
  const group = useGroup(groupId);
  const roster = useRoster(groupId);
  // The group's channels (P2.1), in parallel with the group; a club without
  // chat answers 403 and the section stays hidden.
  const chats = useGroupChats(group.data?.clubId, groupId);
  // The group's files (P2.2, P3.29); hidden without access or the feature.
  const files = useGroupFiles(groupId);
  const fileNames = files.data
    ? [...files.data.documents, ...files.data.subfolders, ...files.data.folders].map((f) => f.name)
    : [];
  // The group's board (P2.3): pinned and the newest few.
  const board = useGroupAnnouncements(group.data?.clubId, groupId);
  // Sections and collections (P3.20): a collection has no activities, and
  // neither presence, places nor public posts are a section's own; a
  // section's groups from the club's (cached) list, a collection's from its rule.
  const kind = group.data?.kind;
  const noActivities = kind !== undefined && GROUP_KINDS_WITHOUT_ACTIVITIES.includes(kind);
  const noPlaces = kind !== undefined && GROUP_KINDS_WITHOUT_PLACES.includes(kind);
  // A temporary group (ADR 0101): its teams and its last day; nothing that goes
  // with money, places or a blog.
  const temporary = kind === "occasion";
  const occasionQuery = useOccasion(groupId, temporary);
  const occasion = occasionQuery.data;
  const dayText = useDayText();
  const clubGroups = useClubGroups(kind === "section" ? (group.data?.clubId ?? null) : null);
  const collection = useCollection(groupId, kind === "collection");
  // The coming four weeks (P2.7g): who manages them, "Skapa samåkning".
  const calendar = useGroupCalendar(groupId, !noActivities);
  // The forms it plays (ADR 0073); hidden for those who may not see them.
  const team = useTeamForms(groupId, !temporary && isSport(group.data?.profile));
  const me = useMe();
  const { viewingAs } = useSession();
  const permissions = useMyPermissions(group.data?.clubId ?? "");
  // P3.25 part D: whoever has a role in this very group that plans its
  // activities (not the club's managers, and never as the child one acts for),
  // once the club has turned sharing on, which the list of tips says.
  const trains =
    me.data?.myTraining === true &&
    !viewingAs &&
    kind !== undefined &&
    !group.data?.archived &&
    SHARING_GROUP_KINDS.includes(kind);
  const holdsHere = (permission: "group.activities.manage" | "group.person_programmes.write") =>
    trains &&
    (permissions.data?.groups ?? []).some(
      (g) => g.groupId === groupId && g.permissions.includes(permission),
    );
  const leadsTeam = holdsHere("group.activities.manage");
  // P3.41: whoever leads this very team; asked once the server has plans, and
  // only shown where the club and the team use them.
  const mayLeadPlans =
    me.data?.developmentPlans === true &&
    !viewingAs &&
    kind !== undefined &&
    !group.data?.archived &&
    SHARING_GROUP_KINDS.includes(kind) &&
    (permissions.data?.groups ?? []).some(
      (g) => g.groupId === groupId && g.permissions.includes("group.development_plans.lead"),
    );
  const teamPlans = useTeamPlans(groupId, mayLeadPlans);
  const development = mayLeadPlans && !teamPlans.isError && teamPlans.data?.pages[0] != null;
  const tips = useGroupTips(groupId, leadsTeam);
  const sharing = leadsTeam && !tips.isError && tips.data?.pages[0]?.open === true;
  // P3.43: a team that plays matches is offered the match calendar; another
  // group keeps the link it has.
  const offersMatches = kind === "team" && playsMatches(group.data?.profile);
  const followed = useMatchCalendars(
    groupId,
    group.data !== undefined &&
      !group.data.archived &&
      !noPlaces &&
      !offersMatches &&
      calendar.data?.canManage === true,
  );
  const carpoolDefaults = useMyCarpoolSettings().data?.settings;
  const coming = (calendar.data?.items ?? []).filter(
    (a) => a.status === "scheduled" && Date.parse(a.startsAt) > Date.now(),
  );
  const carpools = useCarpoolSummaries(
    group.data ? coming.slice(0, 20).map((a) => ({ activityId: a.id, clubId: a.clubId })) : [],
  );
  // P3.8: "Lagkassa" opens at once (cache first).
  usePrefetchCashDesk(group.data?.clubId, groupId, group.data?.canReadCashDesk === true);
  // P3.10: "Budget" too.
  usePrefetchBudget(groupId, group.data?.canReadBudget === true);
  // P3.11: match reports and posts, where the club has public pages.
  const publicPages = usePublicPages(group.data?.clubId) && !noPlaces;
  const posts = useGroupPosts(groupId, publicPages).data?.pages[0];
  const localPosts = useLocalPosts(groupId).posts;
  // The kind "Ny aktivitet" begins with, so that the form opens at once.
  useActivityDefaults(groupId, calendar.data?.canManage === true);
  // P3.15: the places its activities can book, for the form and "Bokningar av lokaler".
  const bookable =
    (useBookingPlaces(group.data?.clubId, calendar.data?.canManage === true).data?.items ?? [])
      .length > 0;
  const entries: RosterEntry[] = roster.data?.pages.flatMap((page) => page.items) ?? [];
  const showsProtected =
    entries.some((e) => e.person.protected) || (group.data?.owners ?? []).some((p) => p.protected);
  useProtectScreen(showsProtected, `group-${groupId}`);

  if (!group.data) {
    if (group.isError)
      return (
        <Screen>
          <ErrorView error={group.error} onRetry={() => void group.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  const clubId = group.data.clubId;
  // A section's subtree, depth first (its own row left out).
  const below =
    kind === "section" && clubGroups.data
      ? groupTree(subtreeOf(clubGroups.data, groupId)).filter((r) => r.group.id !== groupId)
      : [];
  const inCollection = collection.data?.groups ?? [];
  // Reach is not insight: a reached member may not read the section's roster.
  const rosterHidden = roster.error instanceof ApiError && roster.error.status === 403;
  const leaders = entries.filter((e) => e.functions.some((fn) => fn !== "member"));
  const total = roster.data?.pages[0]?.totalCount ?? entries.length;
  const refresh = () => {
    void group.refetch();
    void roster.refetch();
    void chats.refetch();
    void files.refetch();
    void board.refetch();
    if (!noActivities) void calendar.refetch();
    if (kind === "section") void clubGroups.refetch();
    if (kind === "collection") void collection.refetch();
    if (temporary) void occasionQuery.refetch();
  };
  const mayPost =
    permissions.data?.permissions.includes("club.announcements.send") === true ||
    (permissions.data?.groups ?? []).some(
      (g) => g.groupId === groupId && g.permissions.includes("group.announcements.send"),
    );
  // What the group's activity profile (P3.23) says: its words, and the details about members.
  const profile = group.data.profile;
  const word = (which: "member" | "leader" | "part") => profileWord(t, profile?.words, which)?.many;
  // What suits the group (ADR 0093); who may open it is the permissions' to say.
  const has = (key: ShownFunctionKey) => shows(profile, key);
  // What a member is in a board stands in the role's place, not among the details.
  const assignment = assignmentField(profile);
  const memberFields = (profile?.fields ?? []).filter((f) => f.on === "member" && f !== assignment);
  const groupDetails = detailLines(
    withValues(profile?.fields ?? [], "group", group.data.fieldValues),
  );
  // After its last day nothing new is planned.
  const canManage = calendar.data?.canManage === true && !occasion?.ended && !occasion?.archived;
  const followsMatches = canManage && (offersMatches || (followed.data?.items.length ?? 0) > 0);
  const publishes =
    publicPages &&
    (holds(permissions.data, "group.public_posts.publish", groupId) ||
      holds(permissions.data, "club.public_posts.publish"));
  const writesPosts =
    (posts?.kinds.length ?? 0) > 0 || (posts?.items.length ?? 0) > 0 || localPosts.length > 0;
  // In sight, before what comes next (P3.34 A6): at most three, with "Skriv till ledarna".
  const firstActions = [
    canManage
      ? {
          label: t(groupTexts(profile).newOne),
          href: `/activities/new/${groupId}`,
          testID: "group-new-activity",
        }
      : null,
    calendar.data?.canReadAttendance && !noPlaces
      ? {
          label: t("attendance.title"),
          href: `/attendance?groupId=${groupId}`,
          testID: "group-attendance",
        }
      : null,
    mayPost
      ? {
          label: t("mobile.newAnnouncement"),
          href: `/announcements/new?clubId=${clubId}&groupId=${groupId}`,
          testID: "group-new-announcement",
        }
      : null,
  ].filter((a) => a !== null);
  // The rest, folded under "Hantera laget".
  const manageActions = [
    development
      ? {
          label: t("developmentPlans.leader.title"),
          href: `/group-development/${groupId}`,
          testID: "group-development",
        }
      : null,
    // P3.43: the matches come from the federation's calendar.
    followsMatches
      ? {
          label: t("matchCalendar.title"),
          href: `/match-calendars/${groupId}`,
          testID: "group-match-calendars",
        }
      : null,
    // P3.42 part D: other clubs that ask the team for another time for a match.
    followsMatches && kind === "team"
      ? {
          label: t("appMatchMoves.asked.title"),
          href: `/groups/${groupId}/match-moves`,
          testID: "group-match-moves",
        }
      : null,
    occasion?.canManage
      ? {
          label: t("occasions.groupTitle"),
          href: `/occasion/${groupId}`,
          testID: "group-occasion",
        }
      : null,
    // The teams in it come to what is planned: asked by the notice, or found here.
    group.data.canAnswerOccasions && !GROUP_KINDS_NOT_IN_OCCASIONS.some((k) => k === kind)
      ? {
          label: t("occasions.title"),
          href: `/group-occasions/${groupId}`,
          testID: "group-occasions",
        }
      : null,
    sharing
      ? {
          label: t("workoutSharing.leader.title"),
          href: `/shared-workouts/${groupId}`,
          testID: "group-shared-workouts",
        }
      : null,
    sharing
      ? {
          label: t("workoutSharing.tips.title"),
          href: `/group-tips/${groupId}`,
          testID: "group-tips",
        }
      : null,
    // P3.38 part B: programmes for the team, and for one person where the club
    // lets somebody write them, who may lead nothing.
    leadsTeam || (trains && holds(permissions.data, "club.training_library.manage"))
      ? {
          label: t("givenProgrammes.title"),
          href: `/group-programmes/${groupId}`,
          testID: "group-programmes",
        }
      : holdsHere("group.person_programmes.write")
        ? {
            label: t("givenProgrammes.title"),
            href: `/person-programmes/${groupId}`,
            testID: "person-programmes",
          }
        : null,
    // Roles in the group (P3.2): for those who manage its members.
    holds(permissions.data, "group.members.manage", groupId)
      ? {
          label: t("mobile.admin.groupRoles"),
          href: `/group-roles/${groupId}`,
          testID: "group-roles",
        }
      : null,
    // P3.11: match reports and posts with the queue, and what the team shows.
    publishes
      ? {
          label: t("publicSiteAdmin.team.posts.title"),
          href: `/group-posts/${groupId}`,
          testID: "group-posts",
        }
      : null,
    publicPages && group.data?.canManagePublicPage
      ? {
          label: t("publicSiteAdmin.team.title"),
          href: `/group-public-page/${groupId}`,
          testID: "group-public-page",
        }
      : null,
    // P3.2 part C: the waiting list and the duty shifts.
    group.data?.canManageWaitlist && has("waitlist")
      ? {
          label: t("waitlist.tab"),
          href: `/waitlist/${groupId}`,
          testID: "group-waitlist",
        }
      : null,
    // P3.15: what the group has asked for at the club's places.
    canManage && bookable
      ? {
          label: t("facilities.groupTitle"),
          href: `/group-bookings/${groupId}`,
          testID: "group-bookings",
        }
      : null,
    canManage && !noPlaces && has("duties")
      ? {
          label: t("duties.title"),
          href: `/duties/${groupId}`,
          testID: "group-duties",
        }
      : null,
    group.data?.canReadSizes && (has("sizes") || has("jersey_numbers"))
      ? {
          label: t("sizes.link"),
          href: `/sizes/${groupId}`,
          testID: "group-sizes",
        }
      : null,
    // P3.22: the season's playing time, for the team's coaches.
    (group.data?.canManagePlayingTime ??
    holds(permissions.data, "group.playing_time.manage", groupId))
      ? {
          label: t("matches.season.title"),
          href: `/playing-time/${groupId}`,
          testID: "group-playing-time",
        }
      : null,
    // P3.23: what the group does, and the details about its members.
    (group.data?.canManage || team.data?.canManage) && !temporary && !group.data.archived && profile
      ? {
          label: t("profiles.group.title"),
          href: `/group-profile/${groupId}`,
          testID: "group-profile",
        }
      : null,
    (memberFields.length > 0 || assignment) &&
    !temporary &&
    group.data?.canManageMembers &&
    !group.data.archived
      ? {
          label: assignment ? profileFieldName(t, assignment) : t("profiles.memberDetails.title"),
          href: `/member-details/${groupId}`,
          testID: "group-member-details",
        }
      : null,
    // P3.8: the team's cash desk, for its keepers and readers.
    group.data?.canReadCashDesk
      ? {
          label: t(groupTexts(profile).cashDesk),
          href: `/cash-desk/${groupId}`,
          testID: "group-cash-desk",
        }
      : null,
    // P3.10: the group's budget, for its leaders.
    group.data?.canReadBudget
      ? {
          label: t("budgets.title"),
          href: `/budget/${groupId}`,
          testID: "group-budget",
        }
      : null,
    // P3.7: paid or not per participant, when the club shows it to leaders.
    group.data?.canReadFees
      ? {
          label: t("fees.groupLink"),
          href: `/group-fees/${groupId}`,
          testID: "group-fees",
        }
      : null,
    group.data?.canReadDietary
      ? {
          label: t("dietary.link"),
          href: `/dietary/${groupId}`,
          testID: "group-dietary",
        }
      : null,
    chats.data?.canCreate
      ? {
          label: t("chat.newChannel"),
          href: `/chats/new?clubId=${clubId}&groupId=${groupId}`,
          testID: "group-new-channel",
        }
      : null,
    group.data.canGiveBadges
      ? {
          label: t("badges.title"),
          href: `/group-badges/${groupId}`,
          testID: "group-badges",
        }
      : null,
  ].filter((a) => a !== null);
  const writeToLeaders = <WriteToLeaders clubId={clubId} groupId={groupId} />;
  const memberLines = (entry: RosterEntry) =>
    detailLines(withValues(memberFields, "member", entry.fieldValues)).map(
      (d) => `${d.label}: ${d.text}`,
    );
  const renderEntry = (
    entry: RosterEntry,
    index: number,
    list: RosterEntry[],
    onlyLeaders: boolean,
    said = assignmentName(t, profile, entry.fieldValues),
  ) => (
    <Row key={entry.person.id} last={index === list.length - 1}>
      <PersonName
        avatar="xs"
        person={entry.person}
        href={`/people/${entry.person.id}?clubId=${clubId}`}
      >
        {entry.functions.map((fn, i) =>
          fn === "member" && (onlyLeaders || said) ? null : (
            <RoleBadge
              key={i}
              tone={fn === "member" ? "neutral" : "accent"}
              label={groupFunctionName(t, profile, fn, ownRoleName(locale, entry.roleNames?.[i]))}
            />
          ),
        )}
        {said && !onlyLeaders ? <RoleBadge tone="neutral" label={said} /> : null}
      </PersonName>
      {memberLines(entry).map((line) => (
        <Muted key={line}>{line}</Muted>
      ))}
    </Row>
  );

  return (
    <Screen
      refreshing={group.isRefetching || roster.isRefetching}
      onRefresh={refresh}
      testID="group-screen"
    >
      <Stack.Screen options={{ title: group.data.name }} />
      <View style={{ flexDirection: "row", gap: theme.space(2), flexWrap: "wrap" }}>
        <RoleBadge label={t(enumKey("kinds", group.data.kind))} />
        {!temporary && profile && profile.source !== "none" && profile.source !== "kind" ? (
          <RoleBadge
            label={activityName(t, profile, team.data?.items.map((i) => i.format) ?? [])}
          />
        ) : null}
      </View>
      {group.data.lastDay ? (
        <Muted testID="group-last-day">
          {t("occasions.until", { day: dayText(group.data.lastDay) })}
        </Muted>
      ) : null}
      {occasion ? <OccasionNotices occasion={occasion} link /> : null}
      {groupDetails.map((d) => (
        <Muted key={d.key}>{`${d.label}: ${d.text}`}</Muted>
      ))}
      <DataAge updatedAt={roster.dataUpdatedAt || group.dataUpdatedAt} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(2) }}>
        {firstActions.map((a) => (
          <Button
            key={a.testID}
            kind="secondary"
            label={a.label}
            onPress={() => router.push(a.href)}
            testID={a.testID}
          />
        ))}
        {firstActions.length < 3 ? writeToLeaders : null}
      </View>
      {coming.length > 0 ? (
        <Section title={t("mobile.coming")}>
          {coming.slice(0, 8).map((a, index, list) => (
            <Row
              key={a.id}
              onPress={() => router.push(`/activities/${a.id}`)}
              last={index === list.length - 1}
              testID={`group-activity-${a.id}`}
            >
              <Body style={{ fontWeight: "600" }}>{a.title}</Body>
              <Muted>
                {format.dateTime(new Date(a.startsAt), {
                  weekday: "short",
                  day: "numeric",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                  timeZone: a.timeZone,
                })}
                {a.location?.name || a.locationText
                  ? ` · ${a.location?.name ?? a.locationText}`
                  : ""}
              </Muted>
              <CarpoolQuickButton
                activityId={a.id}
                summary={carpools.get(a.id)}
                settings={carpoolDefaults}
                returnPlace={a.location?.name ?? a.locationText}
              />
            </Row>
          ))}
        </Section>
      ) : null}
      {manageActions.length > 0 ? (
        <Section
          title={t("mobile.easier.manage", { team: kind === "team" ? "yes" : "no" })}
          collapsible
          initiallyCollapsed
          summary={String(manageActions.length)}
          testID="group-manage"
        >
          {manageActions.map((a, index) => (
            <Row
              key={a.testID}
              onPress={() => router.push(a.href)}
              accessibilityLabel={a.label}
              last={index === manageActions.length - 1}
              testID={a.testID}
            >
              <Body>{a.label}</Body>
            </Row>
          ))}
        </Section>
      ) : null}
      {occasion ? (
        <Section title={t("occasions.teams")} testID="group-occasion-teams">
          {occasion.groups.map((g, index, list) => (
            <Row
              key={g.group.id}
              onPress={() => router.push(`/groups/${g.group.id}`)}
              last={index === list.length - 1}
              testID={`group-occasion-team-${g.group.id}`}
            >
              <Body>{g.group.name}</Body>
              {occasion.canManage ? <Muted>{t(`occasions.status.${g.status}`)}</Muted> : null}
            </Row>
          ))}
          {!occasion.canManage && occasion.groups.some((g) => g.canLeave) ? (
            <Button
              kind="secondary"
              label={t("occasions.groupTitle")}
              onPress={() => router.push(`/occasion/${groupId}`)}
              testID="group-occasion"
            />
          ) : null}
        </Section>
      ) : null}
      {kind === "section" || kind === "collection" ? (
        <Section
          title={t(kind === "section" ? "sections.appSubgroups" : "sections.appCollectionGroups")}
          testID="group-subgroups"
        >
          <Muted style={{ paddingTop: theme.space(2) }}>
            {t(kind === "section" ? "sections.appReach" : "sections.appCollectionReach")}
          </Muted>
          {(kind === "section" ? below : inCollection.map((g) => ({ group: g, depth: 1 }))).map(
            ({ group: g, depth }, index, list) => (
              <Row
                key={g.id}
                onPress={() => router.push(`/groups/${g.id}`)}
                last={index === list.length - 1}
                testID={`group-subgroup-${g.id}`}
              >
                <View
                  style={{
                    paddingLeft: Math.max(0, depth - 1) * theme.space(4),
                    flexDirection: "row",
                    alignItems: "center",
                    gap: theme.space(2),
                    flexWrap: "wrap",
                  }}
                >
                  <Body>{g.name}</Body>
                  <RoleBadge label={t(enumKey("kinds", g.kind))} />
                </View>
              </Row>
            ),
          )}
        </Section>
      ) : null}
      {chats.data ? (
        <Section title={t("chat.groupChannels")}>
          {chats.data.items.length === 0 ? (
            <Muted style={{ paddingVertical: theme.space(2) }}>{t("chat.groupChannelsHint")}</Muted>
          ) : (
            chats.data.items.map((chat, index, list) => (
              <ChatRow
                key={chat.id}
                chat={chat}
                showContext={false}
                last={index === list.length - 1}
              />
            ))
          )}
        </Section>
      ) : null}
      {board.data && board.data.pinned.length + board.data.items.length > 0 ? (
        <Section title={t("announcements.title")}>
          {[...board.data.pinned, ...board.data.items].map((a, index, list) => (
            <AnnouncementRow key={a.id} announcement={a} last={index === list.length - 1} />
          ))}
        </Section>
      ) : null}
      {files.data ? (
        <Section title={t("documents.groupTitle")}>
          <Row
            onPress={() => router.push(`/group-files/${groupId}`)}
            accessibilityLabel={t("documents.groupTitle")}
            last
            testID="group-files"
          >
            <Body>
              {fileNames.length > 0 ? fileNames.slice(0, 3).join(", ") : t("documents.noFiles")}
            </Body>
          </Row>
        </Section>
      ) : null}
      {temporary ? null : <GroupBlogEntry groupId={groupId} />}
      {/* The cash desk's summary for the families, when shared (P3.9). */}
      {clubId && group.data && !temporary && group.data.canReadCashDesk !== true ? (
        <CashDeskSummarySection clubId={clubId} groupId={groupId} />
      ) : null}
      <Section
        title={t("group.owners")}
        collapsible
        storageKey="group.owners"
        summary={String(group.data.owners.length)}
        testID="group-owners"
      >
        {group.data.owners.length === 0 ? (
          <EmptyState title={t("group.noOwners")} />
        ) : (
          group.data.owners.map((person, index) => (
            <Row key={person.id} last={index === group.data.owners.length - 1}>
              <PersonName
                avatar="xs"
                person={person}
                href={`/people/${person.id}?clubId=${clubId}`}
              />
            </Row>
          ))
        )}
      </Section>
      {!temporary && group.data?.profile?.tools.includes("repertoire") ? (
        <Button
          kind="secondary"
          label={t("profiles.toolNames.repertoire")}
          onPress={() => router.push(`/group-works/${groupId}`)}
          testID="group-works"
        />
      ) : null}
      {writesPosts && !publishes ? (
        <Button
          kind="secondary"
          label={t("publicSiteAdmin.team.posts.title")}
          onPress={() => router.push(`/group-posts/${groupId}`)}
          testID="group-posts"
        />
      ) : null}
      {!temporary && group.data?.profile?.tools.includes("rules") ? (
        <Button
          kind="secondary"
          label={t("profiles.toolNames.rules")}
          onPress={() => router.push(`/match-rules/${groupId}`)}
          testID="group-rules"
        />
      ) : null}
      {rosterHidden ? (
        <Section title={t("group.members")}>
          <Muted style={{ paddingVertical: theme.space(2) }} testID="roster-hidden">
            {t("group.rosterHidden")}
          </Muted>
        </Section>
      ) : roster.isError ? (
        <Section title={t("group.members")}>
          <ErrorView error={roster.error} onRetry={() => void roster.refetch()} />
        </Section>
      ) : (
        <>
          {has("coaching") || leaders.length > 0 ? (
            <Section
              title={word("leader") ?? t("group.leaders")}
              collapsible
              storageKey="group.leaders"
              summary={String(leaders.length)}
              testID="group-leaders"
            >
              {leaders.length === 0 ? (
                <EmptyState title={t("group.noLeaders")} />
              ) : (
                leaders.map((entry, index, list) => renderEntry(entry, index, list, true))
              )}
            </Section>
          ) : null}
          {firstActions.length < 3 ? null : writeToLeaders}
          <Section title={word("member") ?? t("group.members")}>
            <Muted style={{ paddingTop: theme.space(2) }}>
              {t("group.memberCount", { count: total })}
            </Muted>
            {temporary ? <Muted>{t("occasions.peopleHint")}</Muted> : null}
            {noPlaces || !has("parts") ? null : (
              <Button
                kind="secondary"
                label={word("part") ?? t("profiles.parts.title")}
                onPress={() => router.push(`/group-parts/${groupId}`)}
                testID="group-parts"
              />
            )}
            {entries.length === 0 && !roster.isPending ? (
              <EmptyState title={t("group.noMembers")} />
            ) : (
              byAssignment(profile, entries).map((entry, index, list) =>
                renderEntry(entry, index, list, false),
              )
            )}
          </Section>
          {roster.hasNextPage ? (
            <Button
              label={t("common.loadMore")}
              kind="secondary"
              busy={roster.isFetchingNextPage}
              onPress={() => void roster.fetchNextPage()}
              testID="roster-more"
            />
          ) : null}
        </>
      )}
      <SponsorRow clubId={clubId} groupId={groupId} />
    </Screen>
  );
}
