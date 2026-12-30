// SPDX-License-Identifier: AGPL-3.0-only
// The club's groups as a tree (sections, teams, training groups), with kind
// labels; collections and temporary groups, which cut across the tree, on
// their own (P3.20, P3.39 part C).

import { enumKey } from "@laganda/i18n";
import { Link, router } from "expo-router";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import { type Group, useClubGroups, useMyClubs } from "../../../../api/queries.ts";
import { ErrorView } from "../../../../components/error-view.tsx";
import { groupTree } from "../../../../components/group-tree.ts";
import { RoleBadge } from "../../../../components/role-badge.tsx";
import { useIdParam } from "../../../../components/route-id.ts";
import {
  Body,
  Button,
  EmptyState,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../../components/ui.tsx";
import { useTheme } from "../../../../theme.ts";
import NotFound from "../../../+not-found.tsx";

export default function ClubGroups() {
  const clubId = useIdParam("clubId");
  if (!clubId) return <NotFound />;
  return <Groups clubId={clubId} />;
}

function Groups({ clubId }: { clubId: string }) {
  const t = useTranslations();
  const theme = useTheme();
  const groups = useClubGroups(clubId);
  const clubs = useMyClubs();
  if (!groups.data) {
    if (groups.isError)
      return (
        <Screen>
          <ErrorView error={groups.error} onRetry={() => void groups.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  const active = groups.data.filter((g) => !g.archived);
  const tree = groupTree(active.filter((g) => g.kind !== "collection" && g.kind !== "occasion"));
  const apart = (kind: "collection" | "occasion") =>
    active.filter((g) => g.kind === kind).sort((a, b) => a.name.localeCompare(b.name));
  const collections = apart("collection");
  const occasions = apart("occasion");
  const canGather =
    clubs.data?.clubs
      .find((c) => c.club.id === clubId)
      ?.permissions.includes("club.occasions.create") === true;
  return (
    <Screen refreshing={groups.isRefetching} onRefresh={() => void groups.refetch()}>
      <Section title={t("club.groups")}>
        {tree.length === 0 ? (
          <EmptyState title={t("groups.empty")} />
        ) : (
          tree.map(({ group, depth }, index) => (
            <Row
              key={group.id}
              last={index === tree.length - 1}
              testID={`club-group-${group.kind}-${group.id}`}
            >
              <View
                style={{
                  paddingLeft: depth * theme.space(4),
                  flexDirection: "row",
                  alignItems: "center",
                  gap: theme.space(2),
                  flexWrap: "wrap",
                }}
              >
                <Link href={`/groups/${group.id}`}>
                  <Body
                    style={{ color: theme.colors.accent, fontWeight: depth === 0 ? "700" : "500" }}
                  >
                    {group.name}
                  </Body>
                </Link>
                <RoleBadge label={t(enumKey("kinds", group.kind))} />
              </View>
            </Row>
          ))
        )}
      </Section>
      <Apart title={t("sections.collections")} groups={collections} testID="club-collections" />
      <Apart
        title={t("occasions.title")}
        hint={t("occasions.hint")}
        groups={occasions}
        testID="club-occasions"
      />
      {canGather ? (
        <Button
          kind="secondary"
          label={t("occasions.new")}
          onPress={() => router.push(`/occasion-new/${clubId}`)}
          testID="club-new-occasion"
        />
      ) : null}
    </Screen>
  );
}

/** Groups that cut across the tree (ADR 0069, 0101): listed on their own. */
function Apart({
  title,
  hint,
  groups,
  testID,
}: {
  title: string;
  hint?: string;
  groups: readonly Group[];
  testID: string;
}) {
  const t = useTranslations();
  const theme = useTheme();
  if (groups.length === 0) return null;
  return (
    <Section title={title} testID={testID}>
      {hint ? <Muted>{hint}</Muted> : null}
      {groups.map((group, index) => (
        <Row
          key={group.id}
          last={index === groups.length - 1}
          testID={`club-group-${group.kind}-${group.id}`}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: theme.space(2),
              flexWrap: "wrap",
            }}
          >
            <Link href={`/groups/${group.id}`}>
              <Body style={{ color: theme.colors.accent, fontWeight: "600" }}>{group.name}</Body>
            </Link>
            <RoleBadge label={t(enumKey("kinds", group.kind))} />
          </View>
        </Row>
      ))}
    </Section>
  );
}
