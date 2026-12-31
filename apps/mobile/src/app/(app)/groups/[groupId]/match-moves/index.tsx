// SPDX-License-Identifier: AGPL-3.0-only
// What other clubs ask the team about moving matches (P3.42 part D), the
// newest first, for those who plan the team's activities.
import { router } from "expo-router";
import { useTranslations } from "use-intl";

import { useAskedMatchMoves } from "../../../../../api/match-moves.ts";
import { DataAge } from "../../../../../components/data-age.tsx";
import { ErrorView } from "../../../../../components/error-view.tsx";
import { AskedRow } from "../../../../../components/match-move-asked.tsx";
import { useIdParam } from "../../../../../components/route-id.ts";
import {
  Button,
  EmptyState,
  Loading,
  Muted,
  Screen,
  Section,
} from "../../../../../components/ui.tsx";
import NotFound from "../../../../+not-found.tsx";

export default function AskedMatchMovesScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <AskedMatchMoves groupId={groupId} />;
}

function AskedMatchMoves({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const list = useAskedMatchMoves(groupId);
  if (!list.data) {
    return list.isError ? (
      <Screen>
        <ErrorView error={list.error} onRetry={() => void list.refetch()} />
      </Screen>
    ) : (
      <Loading label={t("common.loading")} />
    );
  }
  const items = list.data.pages.flatMap((page) => page.items);
  return (
    <Screen
      testID="asked-match-moves-screen"
      refreshing={list.isRefetching && !list.isFetchingNextPage}
      onRefresh={() => void list.refetch()}
    >
      <DataAge updatedAt={list.dataUpdatedAt} />
      {items.length === 0 ? (
        <EmptyState title={t("appMatchMoves.asked.none")} />
      ) : (
        <Section>
          {items.map((asked, i) => (
            <AskedRow
              key={asked.id}
              asked={asked}
              last={i === items.length - 1}
              onPress={() => router.push(`/groups/${groupId}/match-moves/${asked.id}`)}
            />
          ))}
        </Section>
      )}
      {list.isFetchNextPageError ? <Muted>{t("common.loadMoreFailed")}</Muted> : null}
      {list.hasNextPage ? (
        <Button
          kind="secondary"
          label={t("common.loadMore")}
          busy={list.isFetchingNextPage}
          onPress={() => void list.fetchNextPage()}
          testID="asked-match-moves-more"
        />
      ) : null}
    </Screen>
  );
}
