// SPDX-License-Identifier: AGPL-3.0-only
// A link that no longer works (P3.42 part D): the request is over, or a new
// link was made. It says the same for one that never was.
import { getTranslations } from "next-intl/server";

export default async function MatchMoveNotFound() {
  const t = await getTranslations("matchMoves.public");
  return (
    <main id="main" className="mx-auto w-full max-w-lg flex-1 space-y-4 px-4 py-8">
      <h1 className="text-2xl font-semibold">{t("gone")}</h1>
      <p data-testid="match-move-gone">{t("goneText")}</p>
    </main>
  );
}
