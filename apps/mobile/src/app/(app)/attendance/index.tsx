// SPDX-License-Identifier: AGPL-3.0-only
// "Närvaro" (P2.7g): the sessions of the groups I lead (or one group, from
// its page) where somebody still lacks a mark, until they are locked, newest
// first and with how many are left (P3.34); a tap opens the attendance
// screen. Without coverage it shows what was last fetched, with what has
// opened since from the schedule; marks waiting on the phone count as made.
// From here the group's attendance as a grid (P3.40): from a group's page for
// whoever may read it, otherwise for each group one leads. From a group's
// page also to what the club asks its leaders (P3.40 B).

import { router, Stack, useLocalSearchParams } from "expo-router";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import { ATTENDANCE_GRID_DAYS, usePrefetchAttendanceGrid } from "../../../api/attendance-grid.ts";
import { useUnsentAttendance } from "../../../api/attendance-outbox.ts";
import { useMemberQuestions } from "../../../api/member-questions.ts";
import {
  useCachedSheets,
  useGroup,
  useMyGroups,
  useSchedule,
  useSessionsWaitingForAttendance,
} from "../../../api/queries.ts";
import { clockOffset, serverNow } from "../../../api/server-clock.ts";
import { isLeaderFunction, waitingSessions } from "../../../components/attendance-logic.ts";
import { DataAge } from "../../../components/data-age.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import { Body, EmptyState, Loading, Muted, Row, Screen, Section } from "../../../components/ui.tsx";
import { useFormatter } from "../../../i18n/use-formatter.ts";

/** The club asks whether somebody is still in the group (P3.40): shown only while it does. */
function ClubAsks({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const group = useGroup(groupId).data;
  const questions = useMemberQuestions(
    group?.canAnswerMemberQuestions ? group.clubId : null,
    groupId,
  );
  const count = questions.data?.items.length ?? 0;
  if (count === 0) return null;
  return (
    <Row
      last
      onPress={() => router.push(`/member-questions/${groupId}`)}
      testID="member-questions-link"
    >
      <Body style={{ fontWeight: "600" }}>{`${t("fees.memberQuestions.open")} ›`}</Body>
      <Muted>{t("fees.memberQuestions.openText", { count })}</Muted>
    </Row>
  );
}

export default function AttendanceListScreen() {
  const t = useTranslations();
  const format = useFormatter();
  const { groupId } = useLocalSearchParams<{ groupId?: string }>();
  const myGroups = useMyGroups();
  const led = (myGroups.data?.groups ?? []).filter(
    (g) => g.functions.some(isLeaderFunction) && (!groupId || g.group.id === groupId),
  );
  usePrefetchAttendanceGrid(groupId ?? null);
  const gridRow = (id: string, name: string, last: boolean) => (
    <Row
      key={id}
      last={last}
      onPress={() => router.push(`/group-attendance/${id}`)}
      testID={`attendance-grid-${id}`}
    >
      <Body style={{ fontWeight: "600" }}>{`${name} ›`}</Body>
      <Muted>{t("attendance.grid.openHint", { days: ATTENDANCE_GRID_DAYS })}</Muted>
    </Row>
  );
  const names = new Map(led.map((g) => [g.group.id, g.group.name]));
  const { results, sessions } = useSessionsWaitingForAttendance(led.map((g) => g.group.id));
  const coming = (useSchedule().data?.items ?? []).flatMap((e) => {
    const group = e.groups.find((g) => names.has(g.id));
    return group ? [{ ...e, groupId: group.id, timeZone: e.club.timeZone }] : [];
  });
  const ids = [...new Set([...sessions, ...coming].map((s) => s.activityId))];
  const sheets = useCachedSheets(ids);
  const unsent = new Map<string, Set<string>>();
  for (const { activityId, marks } of useUnsentAttendance())
    unsent.set(
      activityId,
      new Set([...(unsent.get(activityId) ?? []), ...marks.map((m) => m.personId)]),
    );
  const waiting = waitingSessions(
    {
      listed: sessions,
      coming,
      listReadAt: new Map(
        led.map((g, i) => [g.group.id, (results[i]?.dataUpdatedAt ?? 0) + clockOffset()]),
      ),
      sheets: new Map(
        sheets.flatMap(({ data, dataUpdatedAt }) =>
          data
            ? [
                [
                  data.activityId,
                  {
                    unmarked: [...data.participants, ...data.leaders]
                      .filter((m) => m.status === null)
                      .map((m) => m.person.id),
                    readAt: dataUpdatedAt,
                  },
                ] as const,
              ]
            : [],
        ),
      ),
      waiting: unsent,
    },
    serverNow(),
  );
  const loading = myGroups.isPending || results.some((r) => r.isPending && !r.data);
  const failed = results.find((r) => r.isError && !r.data);
  const refresh = () => {
    void myGroups.refetch();
    for (const r of results) void r.refetch();
  };
  const updatedAt = Math.min(...results.map((r) => r.dataUpdatedAt || Infinity));

  return (
    <Screen
      refreshing={results.some((r) => r.isRefetching)}
      onRefresh={refresh}
      testID="attendance-list-screen"
    >
      <Stack.Screen options={{ title: t("attendance.title") }} />
      {Number.isFinite(updatedAt) ? <DataAge updatedAt={updatedAt} /> : null}
      {groupId ? <View>{gridRow(groupId, t("attendance.grid.open"), true)}</View> : null}
      {groupId ? <ClubAsks groupId={groupId} /> : null}
      <Muted>{t("mobile.attendanceWaitingIntro")}</Muted>
      {waiting.length === 0 ? (
        loading ? (
          <Loading label={t("common.loading")} />
        ) : failed ? (
          <ErrorView error={failed.error} onRetry={refresh} />
        ) : (
          <EmptyState title={t("mobile.attendanceNoneWaiting")} />
        )
      ) : (
        <Section title={t("mobile.attendanceWaiting")}>
          {waiting.map((s, index) => (
            <Row
              key={s.activityId}
              onPress={() => router.push(`/attendance/${s.activityId}`)}
              last={index === waiting.length - 1}
              testID={`waiting-${s.activityId}`}
            >
              <Body style={{ fontWeight: "600" }}>{s.title}</Body>
              <Muted>
                {`${format.dateTime(new Date(s.startsAt), {
                  weekday: "short",
                  day: "numeric",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                  timeZone: s.timeZone,
                })} · ${names.get(s.groupId) ?? ""}`}
              </Muted>
              {s.left !== null ? (
                <Muted testID={`left-${s.activityId}`}>
                  {t("attendanceMarks.left", { count: s.left })}
                </Muted>
              ) : null}
            </Row>
          ))}
        </Section>
      )}
      {!groupId && led.length > 0 ? (
        <Section title={t("attendance.grid.open")}>
          {led.map((g, index) => gridRow(g.group.id, g.group.name, index === led.length - 1))}
        </Section>
      ) : null}
    </Screen>
  );
}
