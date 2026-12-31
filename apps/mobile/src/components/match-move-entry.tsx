// SPDX-License-Identifier: AGPL-3.0-only
// The way from a match to moving it (P3.42 part D), for those who plan it, with
// what is under way. Apart from the rest, so that the match's screen stays small.
import type { ActivityDetail } from "@laganda/shared";
import { router } from "expo-router";
import { useTranslations } from "use-intl";

import { useMoveTime } from "./match-moves.tsx";
import { Body, Button } from "./ui.tsx";

export function MatchMoveEntry({
  activity: a,
}: {
  activity: Pick<
    ActivityDetail,
    "id" | "kind" | "status" | "startsAt" | "timeZone" | "canManage" | "move"
  >;
}) {
  const t = useTranslations("appMatchMoves.entry");
  const time = useMoveTime(a.timeZone);
  const coming = a.status === "scheduled" && Date.parse(a.startsAt) > Date.now();
  if (!a.canManage || a.kind !== "match" || !(a.move || coming)) return null;
  return (
    <>
      {a.move ? (
        <Body testID="match-move-state">
          {a.move.state === "applying" && a.move.agreed
            ? t("applying", { time: time(a.move.agreed) })
            : t("open")}
        </Body>
      ) : null}
      <Button
        kind="secondary"
        label={t("ask")}
        onPress={() => router.push(`/activities/${a.id}/move`)}
        testID="open-match-move"
      />
    </>
  );
}
