// SPDX-License-Identifier: AGPL-3.0-only
// The way from a training or a match to its films (P4.1 part A). Apart from
// films.tsx, so that the activity's screen does without the player.
import { isFilmedKind } from "@laganda/shared";
import { router } from "expo-router";
import { useTranslations } from "use-intl";

import { useFilmOn, useFilms } from "../api/films.ts";
import { Button } from "./ui.tsx";

/** "Film" on a training or a match; nothing where the club or the group has it off. */
export function FilmsButton({
  activity,
}: {
  activity: { id: string; clubId: string; kind: string } | undefined;
}) {
  const t = useTranslations("film");
  const on = useFilmOn(activity && isFilmedKind(activity.kind) ? activity.clubId : undefined);
  const films = useFilms(activity?.id ?? "", on);
  // Leaders come here to see what is missing, also when the group has it off.
  if (!on || !films.data || !(films.data.on || films.data.check)) return null;
  const count = films.data.items.filter((f) => f.canWatch).length;
  return (
    <Button
      kind="secondary"
      label={count > 0 ? `${t("title")} (${count})` : t("title")}
      onPress={() => router.push(`/films/${activity!.id}`)}
      testID="open-films"
    />
  );
}
