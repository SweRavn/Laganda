// SPDX-License-Identifier: AGPL-3.0-only
// What a person sees instead of a page they may not open (403) or that is not
// there (404). P3.33, W21: it says who can help and how to go on, and always
// the same, so that nobody can tell whether the page exists or why they do
// not see it. The help is the club's own page, where its administrators are
// shown as each person may see them: no names here.
import { helpHome } from "@laganda/help";
import { LinkButton } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";

export async function ErrorPage({
  testId,
  club = null,
  framed = false,
}: {
  testId: "not-found" | "forbidden";
  /** Whose administrators to ask (error-club.ts); null: said in general. */
  club?: { id: string; name: string } | null;
  /** Inside the app's frame, which has the page's <main> and the menu. */
  framed?: boolean;
}) {
  const [t, locale] = await Promise.all([getTranslations("errors.noPage"), getLocale()]);
  const home = (await getTranslations("common"))("backHome");
  const Outer = framed ? "div" : "main";
  return (
    <Outer
      id={framed ? undefined : "main"}
      className="mx-auto w-full max-w-xl flex-1 space-y-4 px-4 py-16 text-center"
      data-testid={testId}
    >
      <h1 className="text-2xl font-semibold">{t("title")}</h1>
      <p className="text-muted">{t("text")}</p>
      <p data-testid="who-can-help">{club ? t("club", { club: club.name }) : t("general")}</p>
      <p className="flex flex-wrap justify-center gap-2">
        {club ? (
          <LinkButton href={`/clubs/${club.id}#club-managers`} data-testid="ask-managers">
            {t("managers")}
          </LinkButton>
        ) : null}
        <LinkButton href="/">{home}</LinkButton>
        <LinkButton href={helpHome(locale)}>{t("help")}</LinkButton>
      </p>
    </Outer>
  );
}
