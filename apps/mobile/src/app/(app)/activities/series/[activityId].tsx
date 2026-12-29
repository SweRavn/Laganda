// SPDX-License-Identifier: AGPL-3.0-only
// The call-up of the series an activity belongs to (ADR 0101 decisions 3 and
// 6): one session at a time with the people under it, starting with this
// one, or the standing call-up that every session starts from. Shows what is
// cached at once; changing it needs a connection. For those who manage it.

import type { PersonSummary } from "@laganda/shared";
import { useState } from "react";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import {
  type SeriesInvitees,
  useActivity,
  useSeriesInvitees,
  useSetInvitee,
  useSetSeriesCallUp,
} from "../../../../api/queries.ts";
import { isCalledUp } from "../../../../components/activity-logic.ts";
import { CallUpPeople, CallUpStatus } from "../../../../components/call-up.tsx";
import { CallUpModeChoice } from "../../../../components/call-up-mode.tsx";
import { ErrorView } from "../../../../components/error-view.tsx";
import { Choice, useOnline } from "../../../../components/form.tsx";
import { useProtectScreen } from "../../../../components/protect-screen.ts";
import { useIdParam } from "../../../../components/route-id.ts";
import {
  Button,
  EmptyState,
  Heading,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../../components/ui.tsx";
import { useFormatter } from "../../../../i18n/use-formatter.ts";
import { useTheme } from "../../../../theme.ts";
import NotFound from "../../../+not-found.tsx";

type Session = SeriesInvitees["sessions"][number];
type SeriesPerson = SeriesInvitees["people"][number];

export default function SeriesCallUpScreen() {
  const activityId = useIdParam("activityId");
  if (!activityId) return <NotFound />;
  return <SeriesCallUp activityId={activityId} />;
}

function SeriesCallUp({ activityId }: { activityId: string }) {
  const t = useTranslations();
  const activity = useActivity(activityId);
  const seriesId = activity.data?.seriesId ?? null;
  const series = useSeriesInvitees(seriesId);
  const [part, setPart] = useState<"sessions" | "standing">("sessions");
  const [shown, setShown] = useState<string>(activityId);
  const pages = series.data?.pages ?? [];
  // Each page has the people of its own sessions: everybody, once.
  const people = [
    ...new Map(pages.flatMap((p) => p.people).map((p) => [p.person.id, p] as const)).values(),
  ];
  useProtectScreen(
    people.some((p) => (p.person as PersonSummary).protected),
    `series-call-up-${activityId}`,
  );
  const failed = activity.isError && !activity.data ? activity : series.isError ? series : null;
  if (failed && !series.data) {
    return (
      <Screen>
        <ErrorView error={failed.error} onRetry={() => void failed.refetch()} />
      </Screen>
    );
  }
  if (!activity.data || (seriesId !== null && !series.data)) {
    return <Loading label={t("common.loading")} />;
  }
  if (!seriesId || !activity.data.canManage) {
    return (
      <Screen>
        <EmptyState title={t("errors.forbidden.title")} body={t("errors.forbidden.text")} />
      </Screen>
    );
  }
  const sessions = pages.flatMap((p) => p.sessions);
  const groupId = activity.data.groups[0]?.id ?? null;
  const zone = activity.data.timeZone;
  const at = Math.max(
    0,
    sessions.findIndex((s) => s.activityId === shown),
  );
  const session = sessions[at];
  const go = (to: number) => {
    const next = sessions[to];
    if (next) setShown(next.activityId);
    // The next page is there before one has come to its first session.
    if (to >= sessions.length - 2 && series.hasNextPage && !series.isFetchingNextPage) {
      void series.fetchNextPage();
    }
  };
  return (
    <Screen testID="series-callup-screen">
      <Muted>{activity.data.title}</Muted>
      <Choice
        label={t("seriesInvitees.title")}
        name="series-callup-part"
        value={part}
        onChange={setPart}
        options={[
          { value: "sessions", label: t("seriesInvitees.perSession") },
          { value: "standing", label: t("seriesInvitees.standing") },
        ]}
      />
      {pages[0]?.nextPersonCursor ? (
        <Muted testID="series-callup-on-web">
          {t("sectionActivity.onWeb", { count: people.length })}
        </Muted>
      ) : null}
      {part === "standing" ? (
        <Standing seriesId={seriesId} first={pages[0]!} people={people} groupId={groupId} />
      ) : session ? (
        <OneSession
          key={session.activityId}
          session={session}
          people={people}
          groupId={groupId}
          timeZone={zone}
          previous={at > 0 ? () => go(at - 1) : null}
          next={at < sessions.length - 1 ? () => go(at + 1) : null}
        />
      ) : (
        <Muted>{t("seriesInvitees.none")}</Muted>
      )}
    </Screen>
  );
}

function OneSession({
  session,
  people,
  groupId,
  timeZone,
  previous,
  next,
}: {
  session: Session;
  people: readonly SeriesPerson[];
  groupId: string | null;
  timeZone: string;
  previous: (() => void) | null;
  next: (() => void) | null;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const format = useFormatter();
  const set = useSetInvitee(session.activityId);
  const cells = new Map(session.cells.map((c) => [c.personId, c]));
  return (
    <View style={{ gap: theme.space(3) }} testID={`series-session-${session.activityId}`}>
      <Heading level={2}>
        {format.dateTime(new Date(session.startsAt), {
          dateStyle: "full",
          timeStyle: "short",
          timeZone,
        })}
      </Heading>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(2) }}>
        <Button
          kind="secondary"
          label={t("seriesInvitees.previous")}
          disabled={previous === null}
          onPress={() => previous?.()}
          testID="series-previous"
        />
        <Button
          kind="secondary"
          label={t("seriesInvitees.next")}
          disabled={next === null}
          onPress={() => next?.()}
          testID="series-next"
        />
      </View>
      {session.status === "scheduled" ? (
        <Section title={t("invitees.title")}>
          <Row last={false}>
            <CallUpStatus
              sent={session.callUpSentAt !== null}
              goesOutAt={session.callUpGoesOutAt}
              announced={session.announced === true}
              timeZone={timeZone}
            />
            <Muted>
              {session.detached ? t("seriesInvitees.detached") : t("seriesInvitees.sessionHint")}
            </Muted>
          </Row>
          <CallUpPeople
            people={people.map((p) => {
              const cell = cells.get(p.person.id);
              return {
                person: p.person,
                on: cell?.calledUp === true,
                guest: p.guest,
                exception: (cell?.override ?? null) !== null,
              };
            })}
            groupId={groupId}
            announced={session.announced === true}
            busy={set.isPending}
            error={set.error}
            onSet={set.mutate}
          />
        </Section>
      ) : (
        <Muted>{t("activities.cancelled")}</Muted>
      )}
    </View>
  );
}

function Standing({
  seriesId,
  first,
  people,
  groupId,
}: {
  seriesId: string;
  first: SeriesInvitees;
  people: readonly SeriesPerson[];
  groupId: string | null;
}) {
  const t = useTranslations();
  const online = useOnline();
  const set = useSetSeriesCallUp(seriesId);
  const changing = set.isPending && "followsGroups" in set.variables ? set.variables : null;
  return (
    <Section title={t("seriesInvitees.standing")} testID="series-standing">
      <Row last={false}>
        <Muted>{t("seriesInvitees.selectedHint")}</Muted>
        {online ? null : <Muted>{t("mobile.needsConnection")}</Muted>}
      </Row>
      <CallUpPeople
        people={people.map((p) => ({
          person: p.person,
          on: isCalledUp(first.inviteesOnly, { listed: p.inSeries, guest: p.guest }),
          guest: p.guest,
        }))}
        groupId={groupId}
        // The nearest session is the first whose call-up goes out.
        announced={first.sessions.some((s) => s.announced === true)}
        busy={set.isPending}
        error={set.error}
        onSet={set.mutate}
      />
      <Row last>
        <CallUpModeChoice
          follows={changing ? changing.followsGroups : first.followsGroups !== false}
          onChange={(followsGroups) => {
            if (online && !set.isPending) set.mutate({ followsGroups });
          }}
        />
      </Row>
    </Section>
  );
}
