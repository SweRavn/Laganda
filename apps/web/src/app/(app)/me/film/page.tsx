// SPDX-License-Identifier: AGPL-3.0-only
// "Ska inte filmas" (P4.1 part A, ADR 0090): one answer per person and club,
// for oneself and for the children one answers for. No reason is asked for and
// nobody is told. Nothing here says that a person with a protected identity is
// never filmed: that is so without an answer.
import { isFullGuardianshipKind } from "@laganda/shared";
import { personLabel } from "@laganda/ui";
import { BackLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { ActionForm } from "../../../../components/action-form.tsx";
import { FormError } from "../../../../components/form-error.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { TapChoice } from "../../../../components/tap-choice.tsx";
import { getFilmObjections, getMe, getMyWards } from "../../../../server/data.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await getTranslations())("film.own.title") };
}

export default async function FilmObjectionsPage({ searchParams }: Props) {
  const [query, t, me, wards] = await Promise.all([
    searchParams,
    getTranslations(),
    getMe(),
    getMyWards(),
  ]);
  const people = [
    { id: me.personId, name: t("film.own.me") },
    ...wards.wards
      .filter((w) => isFullGuardianshipKind(w.kind))
      .map((w) => ({ id: w.person.id, name: personLabel(w.person) })),
  ];
  const lists = await Promise.all(
    people.map(async (p) => ({ ...p, items: (await getFilmObjections(p.id))?.items ?? [] })),
  );
  const asked = lists.filter((p) => p.items.length > 0);
  return (
    <div className="max-w-3xl space-y-6" data-testid="film-own-page">
      <div className="space-y-2">
        <BackLink href="/me/privacy">{t("privacy.title")}</BackLink>
        <PageHeading helpTopic="film.mine">{t("film.own.title")}</PageHeading>
        <p>{t("film.own.intro")}</p>
        <p className="text-muted">{t("film.own.noReason")}</p>
        <FormError code={query.error} />
      </div>
      {asked.length === 0 ? (
        <p className="text-muted" data-testid="film-own-none">
          {t("film.own.none")}
        </p>
      ) : null}
      {asked.map((person) => (
        <section
          key={person.id}
          aria-labelledby={`film-${person.id}`}
          className="space-y-3 rounded-lg border border-border bg-raised p-4"
          data-testid={`film-own-${person.id}`}
        >
          <h2 id={`film-${person.id}`} className="text-lg font-semibold">
            {person.name}
          </h2>
          <ul className="space-y-3">
            {person.items.map((item) => (
              <li key={item.clubId} className="space-y-2">
                <p className="font-medium">{item.clubName}</p>
                <ActionForm action="film-objection" className="flex flex-wrap gap-2">
                  <input type="hidden" name="personId" value={person.id} />
                  <input type="hidden" name="clubId" value={item.clubId} />
                  <TapChoice
                    name="objected"
                    value="false"
                    chosen={!item.objected}
                    disabled={!item.canChange}
                    testId={`film-may-${person.id}`}
                  >
                    {t("film.own.may")}
                  </TapChoice>
                  <TapChoice
                    name="objected"
                    value="true"
                    chosen={item.objected}
                    disabled={!item.canChange}
                    testId={`film-not-${person.id}`}
                  >
                    {t("film.own.not")}
                  </TapChoice>
                </ActionForm>
                {item.canChange ? null : (
                  <p className="text-sm text-muted">{t("film.own.cannotChange")}</p>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
