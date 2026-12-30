// SPDX-License-Identifier: AGPL-3.0-only
// "Ny aktivitet" (P2.7g): a new activity of a group, for those who manage
// its activities, with the call-up list of its players. Needs a connection;
// opens the new activity when it is created.

import { groupTexts } from "@laganda/i18n";
import { router, Stack } from "expo-router";
import { useMemo } from "react";
import { useTranslations } from "use-intl";

import { useOccasion } from "../../../../api/occasions.ts";
import {
  useActivityDefaults,
  useClub,
  useClubGroups,
  useCreateActivity,
  useGroup,
  useGroupCalendar,
  useGroupMembers,
  useLocations,
} from "../../../../api/queries.ts";
import { ActivityForm, useKindTitles, useOwnKinds } from "../../../../components/activity-form.tsx";
import { newActivityValues, startKind } from "../../../../components/activity-logic.ts";
import { ErrorView } from "../../../../components/error-view.tsx";
import { groupTree, subtreeOf } from "../../../../components/group-tree.ts";
import { HelpButton } from "../../../../components/help.tsx";
import { OccasionNotices } from "../../../../components/occasions.tsx";
import { useProtectScreen } from "../../../../components/protect-screen.ts";
import { useIdParam } from "../../../../components/route-id.ts";
import { EmptyState, Loading, Muted, Screen } from "../../../../components/ui.tsx";
import NotFound from "../../../+not-found.tsx";

export default function NewActivityScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <NewActivity groupId={groupId} />;
}

function NewActivity({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const titles = useKindTitles();
  const group = useGroup(groupId);
  const calendar = useGroupCalendar(groupId);
  const club = useClub(group.data?.clubId ?? "");
  const locations = useLocations(group.data?.clubId);
  const members = useGroupMembers(groupId);
  // The group's screen has fetched it; without coverage, or a server without it: its profile's first.
  const defaults = useActivityDefaults(groupId);
  const ownKinds = useOwnKinds(group.data?.profile?.kinds);
  const create = useCreateActivity(groupId);
  // A section (ADR 0101): whom it is for, of the groups below it; nobody is listed.
  const isSection = group.data?.kind === "section";
  // A temporary group's is for all the teams in it (ADR 0101): who is left out
  // is chosen in the call-up afterwards.
  const temporary = group.data?.kind === "occasion";
  const occasion = useOccasion(groupId, temporary).data;
  const clubGroups = useClubGroups(isSection ? (group.data?.clubId ?? null) : null);
  const section =
    isSection && group.data
      ? {
          name: group.data.name,
          groups: groupTree(subtreeOf(clubGroups.data ?? [], groupId))
            .filter((r) => r.group.id !== groupId)
            .map((r) => ({ id: r.group.id, name: r.group.name, depth: r.depth })),
        }
      : null;
  // The players to call up, and the group's guests, who are not unless ticked
  // (ADR 0101); leaders take part anyway.
  const { players, guests } = useMemo(() => {
    const taking = (members.data ?? []).filter((m) => m.functions.includes("member"));
    return {
      players: taking.filter((m) => m.guest !== true).map((m) => m.person),
      guests: taking.filter((m) => m.guest === true).map((m) => m.person),
    };
  }, [members.data]);
  useProtectScreen(
    [...players, ...guests].some((p) => p.protected),
    `new-activity-${groupId}`,
  );
  const zone = club.data?.timeZone;
  // The form keeps its first values (ActivityForm's state); later renders keep what was typed.
  const initial =
    zone && group.data
      ? newActivityValues(
          new Date(),
          zone,
          titles,
          startKind(defaults.data, ownKinds, group.data?.profile),
        )
      : null;

  if (group.isError) {
    return (
      <Screen>
        <ErrorView error={group.error} onRetry={() => void group.refetch()} />
      </Screen>
    );
  }
  if (
    !group.data ||
    !calendar.data ||
    !initial ||
    !zone ||
    members.isPending ||
    defaults.isLoading
  ) {
    return <Loading label={t("common.loading")} />;
  }
  if (!calendar.data.canManage) {
    return (
      <Screen>
        <EmptyState title={t("errors.forbidden.title")} body={t("errors.forbidden.text")} />
      </Screen>
    );
  }
  return (
    <Screen testID="new-activity-screen">
      <Stack.Screen
        options={{
          title: t(groupTexts(group.data.profile).newOne),
          headerRight: () => <HelpButton topic="activities.create" />,
        }}
      />
      <Muted>{group.data.name}</Muted>
      {occasion ? <OccasionNotices occasion={occasion} link /> : null}
      {temporary ? <Muted>{t("sectionActivity.callUp")}</Muted> : null}
      <ActivityForm
        clubId={group.data.clubId}
        initial={initial}
        timeZone={zone}
        locations={locations.data ?? []}
        {...(section ? { section } : temporary ? {} : { players, guests, groupId })}
        profile={group.data.profile}
        submitLabel={t("activities.create")}
        busy={create.isPending}
        error={create.error}
        onSubmit={(body, callUp) =>
          create.mutate(
            {
              ...(body as Parameters<typeof create.mutate>[0]),
              ...callUp,
            },
            { onSuccess: (created) => router.replace(`/activities/${created.id}`) },
          )
        }
      />
    </Screen>
  );
}
