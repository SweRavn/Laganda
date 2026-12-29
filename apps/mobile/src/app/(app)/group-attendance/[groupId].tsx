// SPDX-License-Identifier: AGPL-3.0-only
// A group's attendance as a grid (P3.40, ADR 0102): people in rows, sessions
// in columns with the newest first, the share at the end and the guests last.
// The names and the share stay in their place while the sessions scroll
// sideways between them, and the dates while one scrolls down. The phone may
// be turned here (the signed-in layout). Without coverage it shows the last
// one read. For a screen reader each name is a button that says the share and
// opens the person's sessions in words; the signs themselves are left out.

import { type AttendanceGridMark, attendanceShare, personLabel } from "@laganda/shared";
import { router, Stack } from "expo-router";
import { memo, useCallback, useMemo, useRef, useState } from "react";
import {
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslations } from "use-intl";

import {
  ATTENDANCE_GRID_DAYS,
  type AttendanceGridPage,
  useAttendanceGrid,
} from "../../../api/attendance-grid.ts";
import { useGroup } from "../../../api/queries.ts";
import { gridRows } from "../../../components/attendance-logic.ts";
import { DataAge } from "../../../components/data-age.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import { Sheet } from "../../../components/match-parts.tsx";
import { useProtectScreen } from "../../../components/protect-screen.ts";
import { ProtectedBadge } from "../../../components/protected-badge.tsx";
import { useIdParam } from "../../../components/route-id.ts";
import { Text } from "../../../components/text.tsx";
import { Body, Button, EmptyState, Loading, Muted, Row, Screen } from "../../../components/ui.tsx";
import { useFormatter } from "../../../i18n/use-formatter.ts";
import { useTheme } from "../../../theme.ts";
import NotFound from "../../+not-found.tsx";

type Session = AttendanceGridPage["sessions"][number];
type Person = AttendanceGridPage["people"][number];
type Mark = Person["marks"][number];

/** Different shapes, so that nobody needs the colours; the same as on the web. */
const SIGNS: Record<AttendanceGridMark, string> = {
  present: "✓",
  absent: "×",
  excused: "–",
  unmarked: "?",
};
const HIDDEN = {
  accessibilityElementsHidden: true,
  importantForAccessibility: "no-hide-descendants",
} as const;
const percent = (rate: number | null) => (rate === null ? "–" : `${Math.round(rate * 100)} %`);

export default function GroupAttendanceScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <GroupAttendance groupId={groupId} />;
}

function GroupAttendance({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const grid = useAttendanceGrid(groupId);
  const name = useGroup(groupId).data?.name;
  const pages = grid.data?.pages;
  const first = pages?.[0];
  const people = useMemo(() => gridRows(pages ?? []), [pages]);
  useProtectScreen(pages?.some((p) => p.hasProtected) === true, `group-attendance-${groupId}`);
  if (!first)
    return grid.isError ? (
      <Screen>
        <ErrorView error={grid.error} onRetry={() => void grid.refetch()} />
      </Screen>
    ) : (
      <Loading label={t("common.loading")} />
    );
  return (
    <>
      <Stack.Screen options={{ title: name ?? t("attendance.title") }} />
      {first.sessions.length === 0 || people.length === 0 ? (
        <Screen refreshing={grid.isRefetching} onRefresh={() => void grid.refetch()}>
          <DataAge updatedAt={grid.dataUpdatedAt} />
          <EmptyState
            title={t(
              first.sessions.length === 0 ? "attendance.noSessions" : "attendance.grid.nobody",
            )}
          />
        </Screen>
      ) : (
        <Grid
          first={first}
          people={people}
          updatedAt={grid.dataUpdatedAt}
          refreshing={grid.isRefetching}
          onRefresh={() => void grid.refetch()}
          more={
            grid.hasNextPage
              ? { busy: grid.isFetchingNextPage, load: () => void grid.fetchNextPage() }
              : null
          }
        />
      )}
    </>
  );
}

/** One session's signs, below its date. */
const Column = memo(function Column({
  index,
  people,
  width,
  height,
}: {
  index: number;
  people: readonly Person[];
  width: number;
  height: number;
}) {
  const theme = useTheme();
  const colour: Record<AttendanceGridMark, string> = {
    present: theme.colors.accent,
    absent: theme.colors.fg,
    excused: theme.colors.muted,
    unmarked: theme.colors.muted,
  };
  return (
    <View style={{ width }}>
      {people.map((p) => {
        const mark: Mark = p.marks[index] ?? null;
        return (
          <Text
            key={p.person.id}
            style={{
              height,
              lineHeight: height - 1,
              textAlign: "center",
              borderBottomWidth: 1,
              borderBottomColor: theme.colors.border,
              fontSize: theme.type.h2,
              fontWeight: mark === "unmarked" ? "400" : "700",
              ...(mark === "present" ? { backgroundColor: theme.colors.accentSoft } : {}),
              ...(mark ? { color: colour[mark] } : {}),
            }}
          >
            {mark ? SIGNS[mark] : ""}
          </Text>
        );
      })}
    </View>
  );
});

function Grid({
  first,
  people,
  updatedAt,
  refreshing,
  onRefresh,
  more,
}: {
  first: AttendanceGridPage;
  people: readonly Person[];
  updatedAt: number;
  refreshing: boolean;
  onRefresh: () => void;
  more: { busy: boolean; load: () => void } | null;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const format = useFormatter();
  const insets = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const [open, setOpen] = useState<string | null>(null);
  const close = useCallback(() => setOpen(null), []);
  const dates = useRef<FlatList<Session>>(null);
  const { sessions, timeZone } = first;

  // Everything has a fixed size, so that names, signs and shares stay in line;
  // a name takes at most two lines and is whole when it is opened.
  const large = Math.max(1, fontScale);
  const line = Math.ceil(theme.type.small * large * 1.35);
  const height = Math.max(theme.touch, line * 2 + 8);
  const cell = Math.max(theme.touch, Math.ceil(theme.type.small * large * 2.6));
  const share = Math.ceil(theme.type.small * large * 3.6);
  const names = Math.min(Math.round(width * 0.4), Math.round(Math.max(116, width * 0.24) * large));
  const layout = useCallback(
    (_: unknown, index: number) => ({ length: cell, offset: cell * index, index }),
    [cell],
  );
  const texts: Record<AttendanceGridMark, string> = {
    present: t("attendanceStatus.present"),
    absent: t("attendanceStatus.absent"),
    excused: t("attendanceStatus.excused"),
    unmarked: t("attendanceMarks.notMarked"),
  };
  const day = (s: Session, options: Parameters<typeof format.dateTime>[1]) =>
    format.dateTime(new Date(s.startsAt), { ...options, timeZone });
  const small = { color: theme.colors.fg, fontSize: theme.type.small } as const;
  const rowLine = { borderBottomWidth: 1, borderBottomColor: theme.colors.border } as const;
  const opened = people.find((p) => p.person.id === open);

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.bg }}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: theme.layout.screen + insets.bottom }}
        stickyHeaderIndices={[1]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        testID="attendance-grid-screen"
        {...(opened ? HIDDEN : {})}
      >
        <View
          style={{
            gap: theme.space(2),
            paddingVertical: theme.space(2),
            paddingLeft: theme.layout.screen + insets.left,
            paddingRight: theme.layout.screen + insets.right,
          }}
        >
          <DataAge updatedAt={updatedAt} />
          <Muted>{t("attendance.grid.appHint", { days: ATTENDANCE_GRID_DAYS })}</Muted>
          <View
            accessible
            accessibilityLabel={`${t("attendance.grid.marks")}: ${Object.values(texts).join(", ")}`}
            style={{ flexDirection: "row", flexWrap: "wrap", columnGap: theme.space(4) }}
          >
            {(Object.keys(SIGNS) as AttendanceGridMark[]).map((mark) => (
              <Muted key={mark}>
                <Text style={{ fontWeight: "700", color: theme.colors.fg }}>{SIGNS[mark]}</Text>
                {`  ${texts[mark]}`}
              </Muted>
            ))}
          </View>
        </View>

        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            height,
            paddingLeft: insets.left,
            paddingRight: insets.right,
            backgroundColor: theme.colors.surface,
            borderTopWidth: 1,
            borderTopColor: theme.colors.border,
            ...rowLine,
          }}
        >
          <View style={{ width: names, paddingLeft: theme.space(2) }}>
            <Text style={{ ...small, fontWeight: "600" }} numberOfLines={1}>
              {t("attendance.member")}
            </Text>
          </View>
          <FlatList
            ref={dates}
            style={{ flex: 1 }}
            horizontal
            // Follows the signs below.
            scrollEnabled={false}
            showsHorizontalScrollIndicator={false}
            data={sessions}
            keyExtractor={(s) => s.activityId}
            getItemLayout={layout}
            initialNumToRender={12}
            extraData={cell}
            renderItem={({ item }) => (
              <Pressable
                onPress={() => router.push(`/attendance/${item.activityId}`)}
                accessibilityRole="button"
                accessibilityLabel={`${day(item, { dateStyle: "medium", timeStyle: "short" })}, ${item.title}`}
                testID={`grid-session-${item.activityId}`}
                style={{ width: cell, height: height - 2, justifyContent: "center" }}
              >
                <Text
                  style={{
                    color: theme.colors.accent,
                    fontSize: theme.type.small,
                    textAlign: "center",
                  }}
                  numberOfLines={2}
                >
                  {`${day(item, { day: "numeric" })}\n${day(item, { month: "short" })}`}
                </Text>
              </Pressable>
            )}
          />
          <View style={{ width: share }}>
            <Text style={{ ...small, fontWeight: "600", textAlign: "center" }} numberOfLines={1}>
              {t("attendance.rate")}
            </Text>
          </View>
        </View>

        <View
          style={{
            flexDirection: "row",
            paddingLeft: insets.left,
            paddingRight: insets.right,
            backgroundColor: theme.colors.surface,
          }}
        >
          <View
            style={{ width: names, borderRightWidth: 1, borderRightColor: theme.colors.border }}
          >
            {people.map((p) => {
              const label = personLabel(p.person);
              return (
                <Pressable
                  key={p.person.id}
                  onPress={() => setOpen(p.person.id)}
                  accessibilityRole="button"
                  accessibilityLabel={t(
                    p.guest ? "attendance.grid.guestRow" : "attendance.grid.row",
                    {
                      name: label,
                      rate: p.rate === null ? t("attendance.grid.noMarks") : percent(p.rate),
                      present: p.present,
                      counted: attendanceShare(p).counted,
                    },
                  )}
                  testID={`grid-person-${p.person.id}`}
                  style={({ pressed }) => ({
                    height,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    paddingHorizontal: theme.space(2),
                    opacity: pressed ? 0.6 : 1,
                    ...rowLine,
                  })}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={{ ...small, fontWeight: "600" }} numberOfLines={p.guest ? 1 : 2}>
                      {label}
                    </Text>
                    {p.guest ? <Muted>{t("invitees.guest")}</Muted> : null}
                  </View>
                  {p.person.protected ? <ProtectedBadge /> : null}
                </Pressable>
              );
            })}
          </View>
          <FlatList
            style={{ flex: 1 }}
            horizontal
            data={sessions}
            keyExtractor={(s) => s.activityId}
            getItemLayout={layout}
            initialNumToRender={12}
            maxToRenderPerBatch={8}
            windowSize={5}
            extraData={people}
            scrollEventThrottle={16}
            onScroll={({ nativeEvent }) =>
              dates.current?.scrollToOffset({
                offset: nativeEvent.contentOffset.x,
                animated: false,
              })
            }
            renderItem={({ index }) => (
              <Column index={index} people={people} width={cell} height={height} />
            )}
            testID="attendance-grid-marks"
            {...HIDDEN}
          />
          <View
            style={{ width: share, borderLeftWidth: 1, borderLeftColor: theme.colors.border }}
            {...HIDDEN}
          >
            {people.map((p) => (
              <Text
                key={p.person.id}
                style={{
                  ...small,
                  ...rowLine,
                  height,
                  lineHeight: height - 1,
                  fontWeight: "600",
                  textAlign: "center",
                }}
              >
                {percent(p.rate)}
              </Text>
            ))}
          </View>
        </View>

        <View style={{ gap: theme.space(2), padding: theme.layout.screen }}>
          {first.sessionCount > sessions.length ? (
            <Muted>
              {t("attendance.grid.shown", { shown: sessions.length, total: first.sessionCount })}
            </Muted>
          ) : null}
          {more ? (
            <Button
              kind="secondary"
              label={t("attendance.grid.morePeople")}
              busy={more.busy}
              onPress={more.load}
              testID="attendance-grid-more"
            />
          ) : null}
        </View>
      </ScrollView>
      {opened ? (
        <Sheet
          title={personLabel(opened.person)}
          onClose={close}
          closeLabel={t("help.close")}
          testID="attendance-grid-person"
        >
          <Body>
            {opened.rate === null
              ? t("attendance.grid.noMarks")
              : t("attendance.grid.ofThem", {
                  rate: percent(opened.rate),
                  present: opened.present,
                  counted: attendanceShare(opened).counted,
                })}
          </Body>
          {sessions.map((s, index) => {
            const mark = opened.marks[index] ?? null;
            const said = mark ? texts[mark] : t("attendance.grid.notOnList");
            return (
              <Row
                key={s.activityId}
                last={index === sessions.length - 1}
                onPress={() => {
                  close();
                  router.push(`/attendance/${s.activityId}`);
                }}
              >
                <Body>{`${mark ? `${SIGNS[mark]} ` : ""}${said}`}</Body>
                <Muted>
                  {`${day(s, { dateStyle: "medium", timeStyle: "short" })} · ${s.title}`}
                </Muted>
              </Row>
            );
          })}
        </Sheet>
      ) : null}
    </View>
  );
}
