// SPDX-License-Identifier: AGPL-3.0-only
// "Hjälp och support" (P3.42 part A, ADR 0104 decision 1): one place for
// everybody who is logged in. The help first, then the support for each club
// one may write to it for, else whom to ask in one's own club (its page shows
// its administrators, as each person may see them), and the clubs nearby. A
// child's account may write for no club, so it finds the help and its club.
import { helpHome } from "@laganda/help";
import { LinkRows } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";

import { inputClass, secondaryButtonClass } from "../../../components/action-form.tsx";
import { PageHeading } from "../../../components/page-heading.tsx";
import { findForum, findForums, getMyClubs, getMyWards } from "../../../server/data.ts";

export async function generateMetadata() {
  return { title: (await getTranslations())("helpSupport.title") };
}

export default async function HelpAndSupportPage() {
  const [t, locale, mine, wards, forum, forums] = await Promise.all([
    getTranslations(),
    getLocale(),
    getMyClubs(),
    getMyWards(),
    findForum(),
    findForums(),
  ]);
  const mayWrite = mine.clubs
    .filter((c) => c.permissions.includes("club.support.manage"))
    .map((c) => c.club);
  // My clubs, and my children's that I am not in myself.
  const clubs = [
    ...mine.clubs.map((c) => c.club),
    ...wards.wards.flatMap((w) => w.clubs ?? []),
  ].filter((c, i, every) => every.findIndex((other) => other.id === c.id) === i);
  const ask = clubs.filter((c) => !mayWrite.some((m) => m.id === c.id));
  const one = clubs.length === 1;
  return (
    <div className="max-w-2xl space-y-8" data-testid="help-support">
      <div className="space-y-2">
        <PageHeading helpTopic="support.home">{t("helpSupport.title")}</PageHeading>
        <p className="text-muted">{t("helpSupport.intro")}</p>
      </div>

      <section aria-label={t("help.title")} className="space-y-2">
        {/* The page of the search has the help's answers, also without JavaScript. */}
        <form method="get" action="/search" role="search" className="flex gap-2">
          <input
            type="search"
            name="q"
            required
            maxLength={100}
            autoComplete="off"
            aria-label={t("help.search.label")}
            placeholder={t("help.search.label")}
            className={inputClass}
            data-testid="help-support-query"
          />
          <button type="submit" className={secondaryButtonClass}>
            {t("functionSearch.submit")}
          </button>
        </form>
        <LinkRows
          items={[
            {
              key: "help",
              href: helpHome(locale),
              label: t("helpSupport.help"),
              hint: t("helpSupport.helpHint"),
              testId: "help-support-help",
            },
          ]}
        />
      </section>

      {mayWrite.length > 0 ? (
        <section aria-labelledby="write-support" className="space-y-2">
          <h2 id="write-support" className="text-lg font-semibold">
            {t("helpSupport.support")}
          </h2>
          <p className="text-muted">{t("helpSupport.supportText")}</p>
          <LinkRows
            testId="help-support-write"
            items={mayWrite.flatMap((club) => [
              {
                key: `write-${club.id}`,
                href: `/clubs/${club.id}/support/new`,
                label:
                  mayWrite.length === 1
                    ? t("help.support.write")
                    : t("help.support.writeFor", { club: club.name }),
              },
              {
                key: `cases-${club.id}`,
                href: `/clubs/${club.id}/support`,
                label:
                  mayWrite.length === 1
                    ? t("helpSupport.cases")
                    : t("helpSupport.casesFor", { club: club.name }),
              },
            ])}
          />
        </section>
      ) : null}

      {forum || forums ? (
        <section aria-labelledby="the-forum" className="space-y-2">
          <h2 id="the-forum" className="text-lg font-semibold">
            {t("forum.title")}
          </h2>
          <LinkRows
            items={[
              ...(forum
                ? [
                    {
                      key: "forum",
                      href: "/forum",
                      label: t("forum.hint"),
                      testId: "help-support-forum",
                    },
                  ]
                : []),
              ...(forums
                ? [
                    {
                      key: "forums",
                      href: "/forums",
                      label: t("forums.hint"),
                      testId: "help-support-forums",
                    },
                  ]
                : []),
            ]}
          />
        </section>
      ) : null}

      {ask.length > 0 ? (
        <section aria-labelledby="ask-club" className="space-y-2">
          <h2 id="ask-club" className="text-lg font-semibold">
            {t("helpSupport.club")}
          </h2>
          <p className="text-muted">{t("helpSupport.clubText")}</p>
          <LinkRows
            testId="help-support-ask"
            items={ask.map((club) => ({
              key: club.id,
              href: `/clubs/${club.id}#club-managers`,
              label: club.name,
            }))}
          />
        </section>
      ) : null}

      <section aria-labelledby="other-clubs" className="space-y-2">
        <h2 id="other-clubs" className="text-lg font-semibold">
          {t("helpSupport.clubs")}
        </h2>
        {clubs.length === 0 ? <p className="text-muted">{t("helpSupport.noClub")}</p> : null}
        <LinkRows
          testId="help-support-clubs"
          items={[
            ...clubs.map((club) => ({
              key: club.id,
              href: `/clubs/${club.id}/nearby`,
              label: one ? t("nearbyClubs.title") : t("helpSupport.nearbyFor", { club: club.name }),
              ...(one ? { hint: t("nearbyClubs.hint") } : {}),
            })),
            { key: "find", href: "/clubs/find", label: t("helpSupport.find") },
          ]}
        />
      </section>
    </div>
  );
}
