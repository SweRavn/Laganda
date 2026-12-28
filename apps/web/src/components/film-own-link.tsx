// SPDX-License-Identifier: AGPL-3.0-only
// "Vill du eller ditt barn inte vara med på film?" (P4.1): the way to the page
// where it is said, only where a club films for its teams' own learning.
import { TextLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { getFilmObjections } from "../server/data.ts";

export async function FilmOwnLink({ personIds }: { personIds: readonly string[] }) {
  const [t, lists] = await Promise.all([
    getTranslations("film.own"),
    Promise.all(personIds.map((id) => getFilmObjections(id))),
  ]);
  if (!lists.some((list) => list && list.items.length > 0)) return null;
  return (
    <section className="space-y-1" aria-labelledby="film" data-testid="film-own-link">
      <h2 id="film" className="text-xl font-semibold">
        {t("link")}
      </h2>
      <TextLink href="/me/film">{t("linkText")}</TextLink>
    </section>
  );
}
