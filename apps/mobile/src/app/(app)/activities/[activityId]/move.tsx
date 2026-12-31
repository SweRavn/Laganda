// SPDX-License-Identifier: AGPL-3.0-only
// Asking other teams for another time for a match (P3.42 part D), for those
// who plan it: the request that runs or the latest one, and a new one.
import type { MatchMoveStatus } from "@laganda/shared";
import { useState } from "react";
import { AccessibilityInfo } from "react-native";
import { useTranslations } from "use-intl";

import { useChangeMatchMove, useMatchMove } from "../../../../api/match-moves.ts";
import { isOpen, isRunning } from "../../../../api/match-moves-cache.ts";
import { useActivity } from "../../../../api/queries.ts";
import { DataAge } from "../../../../components/data-age.tsx";
import { ErrorView } from "../../../../components/error-view.tsx";
import { useOnline } from "../../../../components/form.tsx";
import { AskForm } from "../../../../components/match-move-ask.tsx";
import {
  linksOf,
  type NewLink,
  NewLinks,
  RequestView,
  useShareLink,
} from "../../../../components/match-move-request.tsx";
import { useMoveTime } from "../../../../components/match-moves.tsx";
import { useIdParam } from "../../../../components/route-id.ts";
import { Body, Button, Heading, Loading, Muted, Screen } from "../../../../components/ui.tsx";
import NotFound from "../../../+not-found.tsx";

const OBSTACLES = ["not_a_match", "cancelled", "all_day", "too_late"] as const;

export default function MoveMatchScreen() {
  const activityId = useIdParam("activityId");
  if (!activityId) return <NotFound />;
  return <MoveMatch key={activityId} activityId={activityId} />;
}

function MoveMatch({ activityId }: { activityId: string }) {
  const t = useTranslations("appMatchMoves");
  const loading = useTranslations("common")("loading");
  const online = useOnline();
  const activity = useActivity(activityId);
  const status = useMatchMove(activityId);
  const change = useChangeMatchMove(activityId);
  // Shown once, by this screen: nothing on the phone keeps them.
  const [links, setLinks] = useState<NewLink[]>([]);
  const [chosen, setChosen] = useState<MatchMoveStatus | null>(null);
  const [again, setAgain] = useState(false);
  const a = activity.data;
  const move = status.data?.move ?? null;
  const zone = a?.timeZone ?? move?.timeZone ?? "UTC";
  const time = useMoveTime(zone);
  const share = useShareLink(
    (a?.groups ?? []).map((g) => g.name).join(", "),
    a ?? move?.from ?? { startsAt: new Date(0).toISOString() },
    zone,
  );
  const refresh = () => {
    void activity.refetch();
    void status.refetch();
  };
  if (!status.data || (!a && !move)) {
    const error = status.error ?? activity.error;
    return error ? (
      <Screen>
        <ErrorView error={error} onRetry={refresh} />
      </Screen>
    ) : (
      <Loading label={loading} />
    );
  }
  /** One link goes to the share sheet at once; several have a button each. */
  const made = (fresh: NewLink[]) => {
    setLinks((old) => [...old.filter((l) => !fresh.some((f) => f.askId === l.askId)), ...fresh]);
    if (fresh.length === 1) share(fresh[0]!);
  };
  const { canAsk, obstacle, applyIn } = status.data;
  const running = move !== null && isRunning(move);
  // Only those that still work.
  const working =
    move && isOpen(move)
      ? links.filter((l) => move.teams.some((team) => team.id === l.askId && !team.removed))
      : [];
  const known = OBSTACLES.find((o) => o === obstacle);
  return (
    <Screen testID="match-move-screen" refreshing={status.isRefetching} onRefresh={refresh}>
      <DataAge updatedAt={status.dataUpdatedAt} />
      {online ? null : <Body testID="match-move-offline">{t("offline")}</Body>}
      {a ? (
        <>
          <Heading>{a.title}</Heading>
          <Muted>{t("now")}</Muted>
          <Body style={{ fontWeight: "600" }}>{time(a)}</Body>
        </>
      ) : null}
      <NewLinks links={working} onShare={share} />
      {move ? (
        <RequestView
          activity={a}
          status={status.data}
          move={move}
          change={change}
          placeBooking={chosen?.move?.id === move.id ? chosen.placeBooking : null}
          onLinks={made}
          onChosen={setChosen}
        />
      ) : null}
      {canAsk && a ? (
        move && !again ? (
          <Button
            kind="secondary"
            label={t("ask.again")}
            onPress={() => {
              change.reset();
              setAgain(true);
            }}
            testID="match-move-again"
          />
        ) : (
          <AskForm
            match={a}
            applyIn={applyIn}
            change={change}
            onSent={(after) => {
              setAgain(false);
              AccessibilityInfo.announceForAccessibility(t("ask.sent"));
              made(linksOf(after));
            }}
          />
        )
      ) : !canAsk && !running && obstacle ? (
        <Body testID="match-move-obstacle">{t(`obstacle.${known ?? "other"}`)}</Body>
      ) : null}
    </Screen>
  );
}
