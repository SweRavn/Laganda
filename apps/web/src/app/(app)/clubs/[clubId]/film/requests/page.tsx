// SPDX-License-Identifier: AGPL-3.0-only
// Those who want a film taken down (P4.1 part A): from outside, for the
// managers; reports from members, for whoever handles safeguarding. What they
// wrote goes when the request is closed.
import { FILM_REQUEST_OUTCOMES } from "@laganda/shared";
import { formatDateTime } from "@laganda/ui";
import { BackLink, LinkButton } from "@laganda/ui/links";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import { ActionForm, secondaryButtonClass } from "../../../../../../components/action-form.tsx";
import { FormError } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { ReportedFilm } from "../../../../../../components/reported-film.tsx";
import { getFilmRequests, getMyPermissions } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("film.requests.title") };
}

export default async function FilmRequestsPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, locale, timeZone] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
    getTimeZone(),
  ]);
  const cursor = typeof query.cursor === "string" ? query.cursor : null;
  const [page, mine] = await Promise.all([
    getFilmRequests(clubId, cursor),
    getMyPermissions(clubId),
  ]);
  const base = `/clubs/${clubId}/film`;
  const date = (iso: string) => formatDateTime(iso, { locale, timeZone, dateStyle: "medium" });
  return (
    <div className="max-w-3xl space-y-6" data-testid="film-requests-page">
      <div className="space-y-2">
        {mine.permissions.some((p) => p === "club.settings.update") ? (
          <BackLink href={base}>{t("film.club.title")}</BackLink>
        ) : null}
        <PageHeading helpTopic="film.club">{t("film.requests.title")}</PageHeading>
        <p className="text-muted">{t("film.requests.intro")}</p>
        <FormError code={query.error} />
      </div>
      {page.items.length === 0 ? (
        <p className="text-muted" data-testid="film-requests-empty">
          {t("film.requests.none")}
        </p>
      ) : (
        <ul className="space-y-4">
          {page.items.map((r) => (
            <li
              key={r.id}
              className="space-y-3 rounded-lg border border-border bg-raised p-4"
              data-testid="film-request"
              data-open={r.closedAt === null}
            >
              <div>
                <h2 className="font-semibold">{t(`film.requests.kind.${r.kind}`)}</h2>
                <p className="text-sm text-muted">
                  {t("film.requests.received", { date: date(r.createdAt) })}
                </p>
              </div>
              {r.about ? (
                <div>
                  <h3 className="text-sm font-medium">{t("film.requests.about")}</h3>
                  <p className="whitespace-pre-line break-words">{r.about}</p>
                </div>
              ) : null}
              {r.contact ? (
                <p className="break-words">
                  <span className="text-sm font-medium">{t("film.requests.contact")}</span>{" "}
                  {r.contact}
                </p>
              ) : null}
              {r.closedAt === null ? (
                <>
                  {r.kind === "report" && r.filmId ? <ReportedFilm filmId={r.filmId} /> : null}
                  <div className="space-y-2">
                    <h3 className="font-medium">{t("film.requests.close")}</h3>
                    <p className="text-sm text-muted">{t("film.requests.closeHint")}</p>
                    <ActionForm action="film-request-close" className="flex flex-wrap gap-2">
                      <input type="hidden" name="clubId" value={clubId} />
                      <input type="hidden" name="requestId" value={r.id} />
                      {FILM_REQUEST_OUTCOMES.map((outcome) => (
                        <button
                          key={outcome}
                          type="submit"
                          name="outcome"
                          value={outcome}
                          className={secondaryButtonClass}
                        >
                          {t(`film.requests.outcome.${outcome}`)}
                        </button>
                      ))}
                    </ActionForm>
                  </div>
                </>
              ) : (
                <p className="text-sm" data-testid="film-request-outcome">
                  {r.outcome ? t(`film.requests.outcome.${r.outcome}`) : null}
                  {" · "}
                  {date(r.closedAt)}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      {page.nextCursor ? (
        <LinkButton href={`${base}/requests?cursor=${page.nextCursor}`}>
          {t("film.requests.more")}
        </LinkButton>
      ) : null}
    </div>
  );
}
