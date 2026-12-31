// SPDX-License-Identifier: AGPL-3.0-only
// One request from another club to move a match (P3.42 part D): the answer for
// the team, and afterwards what became of the match.
import { useTranslations } from "use-intl";

import { useAskedMatchMove } from "../../../../../api/match-moves.ts";
import { DataAge } from "../../../../../components/data-age.tsx";
import { ErrorView } from "../../../../../components/error-view.tsx";
import { useOnline } from "../../../../../components/form.tsx";
import { AskedView } from "../../../../../components/match-move-asked.tsx";
import { useIdParam } from "../../../../../components/route-id.ts";
import { Body, EmptyState, Loading, Screen } from "../../../../../components/ui.tsx";
import NotFound from "../../../../+not-found.tsx";

export default function AskedMatchMoveScreen() {
  const groupId = useIdParam("groupId");
  const askId = useIdParam("askId");
  if (!groupId || !askId) return <NotFound />;
  return <Asked key={askId} groupId={groupId} askId={askId} />;
}

function Asked({ groupId, askId }: { groupId: string; askId: string }) {
  const t = useTranslations();
  const online = useOnline();
  const asked = useAskedMatchMove(groupId, askId);
  if (asked.data === undefined) {
    return asked.isError ? (
      <Screen>
        <ErrorView error={asked.error} onRetry={() => void asked.refetch()} />
      </Screen>
    ) : (
      <Loading label={t("common.loading")} />
    );
  }
  return (
    <Screen
      testID="asked-match-move-screen"
      refreshing={asked.isRefetching}
      onRefresh={() => void asked.refetch()}
    >
      <DataAge updatedAt={asked.dataUpdatedAt} />
      {online ? null : <Body testID="match-move-offline">{t("appMatchMoves.offline")}</Body>}
      {asked.data ? (
        <AskedView groupId={groupId} asked={asked.data} />
      ) : (
        <EmptyState title={t("appMatchMoves.asked.gone")} />
      )}
    </Screen>
  );
}
