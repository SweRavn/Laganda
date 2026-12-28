// SPDX-License-Identifier: AGPL-3.0-only
// "Sponsorer" (P3.12): the club's sponsors with their level, how long the
// agreement runs and what is to be invoiced, a new sponsor, and the club's own
// names for the levels. For club.sponsors.read; the API checks again.
import { SPONSOR_BUSINESSES, SPONSOR_LEVELS } from "@laganda/shared";
import { LinkButton, LinkRows, openerClass } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { money } from "../../../../../components/billing.tsx";
import { FormError } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { levelNamer, period, sponsorAccess } from "../../../../../components/sponsors.tsx";
import { getSponsors } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("sponsors.title") };
}

export default async function SponsorsPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations("sponsors"),
    getLocale(),
  ]);
  const archived = query.archived === "1";
  const cursor = typeof query.cursor === "string" ? query.cursor : null;
  const [{ club, canManage }, page] = await Promise.all([
    sponsorAccess(clubId),
    getSponsors(clubId, { archived, cursor }),
  ]);
  const levelName = await levelNamer(page.levelNames);
  const path = `/clubs/${club.id}/sponsors`;
  const back = archived ? `${path}?archived=1` : path;
  return (
    <div className="space-y-6" data-testid="sponsors-page">
      <div className="space-y-2">
        <PageHeading helpTopic="sponsors.register">{t("title")}</PageHeading>
        <p className="max-w-prose text-muted">{t("intro")}</p>
        <p className="flex flex-wrap gap-2">
          <LinkButton href={`${path}/invoicing`} data-testid="sponsors-to-invoice">
            {t("toInvoice.title")}
          </LinkButton>
          <LinkButton href={archived ? path : `${path}?archived=1`}>
            {archived ? t("showPresent") : t("showArchived")}
          </LinkButton>
        </p>
      </div>
      <FormError code={query.error} />

      {page.items.length === 0 ? (
        <p className="text-muted" data-testid="sponsors-empty">
          {archived ? t("noneArchived") : t("none")}
        </p>
      ) : (
        <LinkRows
          testId="sponsors-register"
          items={page.items.map((s) => ({
            key: s.id,
            href: `${path}/${s.id}`,
            label: s.name,
            testId: "sponsor-link",
            hint: (
              <>
                {s.agreement
                  ? [
                      levelName(s.agreement.level),
                      s.agreement.group?.name,
                      t(`states.${s.agreement.state}`),
                      period(locale, s.agreement),
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : t("noAgreement")}
                {s.toInvoice ? (
                  <span className="block font-medium text-fg" data-testid="sponsor-due">
                    {t("due", {
                      amount: money(locale, s.toInvoice.amountMinor, s.toInvoice.currency),
                    })}
                  </span>
                ) : null}
              </>
            ),
          }))}
        />
      )}
      {page.nextCursor ? (
        <p>
          <LinkButton
            href={`${back}${archived ? "&" : "?"}cursor=${page.nextCursor}`}
            data-testid="sponsors-more"
          >
            {t("more")}
          </LinkButton>
        </p>
      ) : null}

      {canManage && !archived ? (
        <section className="space-y-3" aria-labelledby="sponsor-new">
          <h2 id="sponsor-new" className="text-lg font-semibold">
            {t("new")}
          </h2>
          <ActionForm action="sponsor-create" className="space-y-3" testId="sponsor-new-form">
            <input type="hidden" name="clubId" value={club.id} />
            <div className="grid max-w-2xl gap-3 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="block text-sm font-medium">{t("fields.name")}</span>
                <input
                  name="name"
                  required
                  maxLength={100}
                  className={inputClass}
                  data-testid="sponsor-name"
                />
              </label>
              <label className="space-y-1">
                <span className="block text-sm font-medium">{t("fields.business")}</span>
                <select
                  name="business"
                  defaultValue="other"
                  className={inputClass}
                  data-testid="sponsor-business"
                >
                  {SPONSOR_BUSINESSES.map((b) => (
                    <option key={b} value={b}>
                      {t(`businesses.${b}`)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="flex min-h-11 items-center gap-2">
              <input type="checkbox" name="private" />
              {t("fields.private")}
            </label>
            <p className="max-w-prose text-sm text-muted">{t("privateHint")}</p>
            <button type="submit" className={buttonClass} data-testid="sponsor-create">
              {t("add")}
            </button>
          </ActionForm>
        </section>
      ) : null}

      {canManage ? (
        <details className="rounded-lg border border-border p-3" data-testid="sponsor-levels">
          <summary className={openerClass}>{t("levelNames")}</summary>
          <ActionForm action="sponsor-levels" className="mt-3 space-y-3">
            <input type="hidden" name="clubId" value={club.id} />
            <p className="max-w-prose text-sm text-muted">{t("levelNamesHint")}</p>
            <div className="flex flex-wrap items-end gap-3">
              {SPONSOR_LEVELS.map((level) => (
                <label key={level} className="space-y-1">
                  <span className="block text-sm font-medium">{t(`levels.${level}`)}</span>
                  <input
                    name={level}
                    maxLength={40}
                    defaultValue={page.levelNames[level] ?? ""}
                    className={inputClass}
                  />
                </label>
              ))}
              <button type="submit" className={secondaryButtonClass}>
                {t("save")}
              </button>
            </div>
          </ActionForm>
        </details>
      ) : null}
      <p className="max-w-prose text-sm text-muted" data-testid="sponsors-no-numbers">
        {t("noNumbers")}
      </p>
    </div>
  );
}
