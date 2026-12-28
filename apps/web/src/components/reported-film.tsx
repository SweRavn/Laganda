// SPDX-License-Identifier: AGPL-3.0-only
// The player with its texts, for a film outside its own page: a report that
// somebody who handles safeguarding opens (each opening is an audit event).
import { getTranslations } from "next-intl/server";

import { FilmPlayer, type FilmPlayerTexts } from "./film-player.tsx";

export async function filmPlayerTexts(): Promise<FilmPlayerTexts> {
  const t = await getTranslations("film");
  return {
    watch: t("watch"),
    opening: t("opening"),
    failed: t("watchFailed"),
    again: t("tryAgain"),
    cannotPlay: t("cannotPlay"),
    before: { title: t("before.title"), text: t("before.text"), ok: t("before.ok") },
  };
}

export async function ReportedFilm({ filmId }: { filmId: string }) {
  const t = await getTranslations("film.requests");
  return (
    <FilmPlayer
      filmId={filmId}
      name={t("kind.report")}
      still={null}
      texts={{ ...(await filmPlayerTexts()), watch: t("look") }}
    />
  );
}
