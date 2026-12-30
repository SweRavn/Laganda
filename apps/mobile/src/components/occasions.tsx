// SPDX-License-Identifier: AGPL-3.0-only
// What the screens of a temporary group (P3.39 part C, ADR 0101) have in
// common: what everybody should know about it, its days, and the teams to ask.
import { GROUP_KINDS_NOT_IN_OCCASIONS, type Occasion } from "@laganda/shared";
import { router } from "expo-router";
import { Alert, View } from "react-native";
import { useTranslations } from "use-intl";

import { type Group, useClubGroups, useMyPermissions } from "../api/queries.ts";
import { useFormatter } from "../i18n/use-formatter.ts";
import { useTheme } from "../theme.ts";
import { SwitchField } from "./form.tsx";
import { Banner, Button, Heading, Muted } from "./ui.tsx";

/** "11 feb. 2027": a day of the club's calendar, in no time zone. */
export function useDayText() {
  const format = useFormatter();
  return (day: string) =>
    format.dateTime(new Date(`${day}T12:00:00Z`), { dateStyle: "medium", timeZone: "UTC" });
}

/** It is over, or nobody leads it; with the way to move the last day for whoever may. */
export function OccasionNotices({ occasion, link }: { occasion: Occasion; link?: boolean }) {
  const t = useTranslations();
  const theme = useTheme();
  const day = useDayText();
  if (occasion.archived)
    return <Banner testID="occasion-archived">{t("occasions.archived")}</Banner>;
  if (!occasion.ended && !occasion.withoutLeader) return null;
  return (
    <View style={{ gap: theme.space(2) }}>
      {occasion.ended ? (
        <Banner testID="occasion-ended">
          {t("occasions.ended", { day: day(occasion.archivesOn) })}
        </Banner>
      ) : null}
      {occasion.ended && link && occasion.canManage ? (
        <Button
          kind="secondary"
          label={t("occasions.changeLastDay")}
          onPress={() => router.push(`/occasion/${occasion.groupId}`)}
          testID="occasion-move-last-day"
        />
      ) : null}
      {occasion.withoutLeader ? (
        <Banner testID="occasion-without-leader">{t("occasions.noLeader")}</Banner>
      ) : null}
    </View>
  );
}

/** Asks first, and says what the team's players lose. */
export function useConfirmLeaving() {
  const t = useTranslations();
  return (label: string, onYes: () => void) =>
    Alert.alert(label, t("occasions.leaveConfirm"), [
      { text: t("mobile.cancel"), style: "cancel" },
      { text: label, style: "destructive", onPress: onYes },
    ]);
}

/** The groups that can be in one, those the person leads first. */
export function useTeamsToAsk(clubId: string, except: ReadonlySet<string>): Group[] | null {
  const groups = useClubGroups(clubId || null).data;
  const mine = useMyPermissions(clubId).data;
  if (!groups) return null;
  const leads = new Set(
    (mine?.groups ?? [])
      .filter((g) => g.permissions.includes("group.activities.manage"))
      .map((g) => g.groupId),
  );
  const teams = groups.filter(
    (g) =>
      !g.archived &&
      !except.has(g.id) &&
      !(GROUP_KINDS_NOT_IN_OCCASIONS as readonly string[]).includes(g.kind),
  );
  return [...teams.filter((g) => leads.has(g.id)), ...teams.filter((g) => !leads.has(g.id))];
}

/** The teams to choose: some are in it at once, the leaders of the others are asked. */
export function TeamChoice({
  teams,
  chosen,
  onChange,
}: {
  teams: readonly Group[];
  chosen: ReadonlySet<string>;
  onChange: (chosen: ReadonlySet<string>) => void;
}) {
  const t = useTranslations();
  const theme = useTheme();
  if (teams.length === 0) return <Muted>{t("occasions.noTeams")}</Muted>;
  return (
    <View style={{ gap: theme.space(1) }} testID="occasion-choose-teams">
      <Heading level={2}>{t("occasions.teams")}</Heading>
      <Muted>{t("occasions.teamsHint")}</Muted>
      {teams.map((g) => (
        <SwitchField
          key={g.id}
          name={`occasion-choose-${g.id}`}
          label={g.name}
          value={chosen.has(g.id)}
          onChange={(on) => {
            const next = new Set(chosen);
            if (on) next.add(g.id);
            else next.delete(g.id);
            onChange(next);
          }}
        />
      ))}
    </View>
  );
}
