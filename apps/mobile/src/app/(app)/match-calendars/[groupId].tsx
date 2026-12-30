// SPDX-License-Identifier: AGPL-3.0-only
// "Hämta matcher" (P3.43 part A, ADR 0105), for those who plan the team's
// activities: the links it has, and adding one: paste, look, say yes.
import type { MatchCalendarPreview } from "@laganda/shared";
import { router, Stack } from "expo-router";
import { useState } from "react";
import { AccessibilityInfo } from "react-native";
import { useTranslations } from "use-intl";

import {
  useChangeMatchCalendar,
  useMatchCalendars,
  usePreviewMatchCalendar,
} from "../../../api/match-calendars.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import { FormError, formErrorsOf } from "../../../components/form.tsx";
import {
  AddMatchCalendar,
  MatchCalendarCard,
  MatchCalendarPreviewView,
} from "../../../components/match-calendars.tsx";
import { useIdParam } from "../../../components/route-id.ts";
import { Loading, Muted, Screen, Section } from "../../../components/ui.tsx";
import NotFound from "../../+not-found.tsx";

export default function MatchCalendarsScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <MatchCalendars groupId={groupId} />;
}

function MatchCalendars({ groupId }: { groupId: string }) {
  const t = useTranslations("matchCalendar");
  const loading = useTranslations("common")("loading");
  const calendars = useMatchCalendars(groupId);
  const look = usePreviewMatchCalendar(groupId);
  const change = useChangeMatchCalendar(groupId);
  const [preview, setPreview] = useState<MatchCalendarPreview | null>(null);
  if (!calendars.data) {
    return calendars.isError ? (
      <Screen>
        <ErrorView error={calendars.error} onRetry={() => void calendars.refetch()} />
      </Screen>
    ) : (
      <Loading label={loading} />
    );
  }
  const { items, timeZone } = calendars.data;
  const say = (text: string) => AccessibilityInfo.announceForAccessibility(text);
  const add = (
    <AddMatchCalendar
      busy={look.isPending}
      error={look.error}
      onShow={(address) => look.mutate({ address }, { onSuccess: setPreview })}
    />
  );
  return (
    <Screen
      testID="match-calendars-screen"
      refreshing={calendars.isRefetching}
      onRefresh={() => void calendars.refetch()}
    >
      <Stack.Screen options={{ title: t("title") }} />
      {preview ? (
        <MatchCalendarPreviewView
          // Another name is another look: every match is ticked again.
          key={preview.teamName ?? ""}
          preview={preview}
          busy={look.isPending || change.isPending}
          error={change.error ?? look.error}
          onTeam={(teamName) =>
            look.mutate({ token: preview.token, teamName }, { onSuccess: setPreview })
          }
          onConnect={(body) =>
            change.mutate(
              { kind: "connect", ...body },
              {
                onSuccess: () => {
                  setPreview(null);
                  say(t("connectedShort"));
                },
              },
            )
          }
          onBack={() => {
            setPreview(null);
            look.reset();
            change.reset();
          }}
        />
      ) : (
        <>
          <Muted>{t("intro")}</Muted>
          <FormError errors={formErrorsOf(change.error)} />
          {items.map((c) => (
            <MatchCalendarCard
              key={c.id}
              calendar={c}
              timeZone={timeZone}
              busy={change.isPending}
              onChange={(what) =>
                change.mutate(what, {
                  onSuccess: () => {
                    if (what.kind === "check") say(t("checkedNow"));
                    if (what.kind === "remove") say(t("removed"));
                  },
                })
              }
              onActivity={(id) => router.push(`/activities/${id}`)}
            />
          ))}
          {calendars.data.offered === false ? (
            <Muted>{t("notOffered")}</Muted>
          ) : items.length === 0 ? (
            add
          ) : (
            <Section title={t("another")} collapsible initiallyCollapsed>
              <Muted>{t("anotherHint")}</Muted>
              {add}
            </Section>
          )}
        </>
      )}
    </Screen>
  );
}
