// SPDX-License-Identifier: AGPL-3.0-only
// Personal data breaches (P3.31 part C, ADR 0091): record what has happened,
// and what is ongoing with its last hour. The list says nothing about what
// happened: that is on the breach's own page.
import { enumKey } from "@laganda/i18n";
import { BREACH_STATES, BREACH_TEXT_MAX } from "@laganda/shared";
import { EmptyState, formatDateTime, RoleBadge } from "@laganda/ui";
import { Choices, LinkButton, RowLink } from "@laganda/ui/links";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import { ActionForm, buttonClass, inputClass } from "../../../../../../components/action-form.tsx";
import { minuteValue } from "../../../../../../components/data-protection.tsx";
import { FormError } from "../../../../../../components/form-error.tsx";
import { HistoryError } from "../../../../../../components/history-list.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { getPrivacyBreaches, getPrivacyOverview } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("dataProtection.breaches.title") };
}

export default async function BreachesPage({ params, searchParams }: Props) {
  const [{ clubId }, query] = await Promise.all([params, searchParams]);
  const state = BREACH_STATES.find((s) => s === query.state) ?? "open";
  const cursor = typeof query.cursor === "string" ? query.cursor : null;
  const [t, tAll, locale, timeZone, breaches, overview] = await Promise.all([
    getTranslations("dataProtection.breaches"),
    getTranslations(),
    getLocale(),
    getTimeZone(),
    getPrivacyBreaches(clubId, state, cursor),
    getPrivacyOverview(clubId),
  ]);
  const heading = <PageHeading helpTopic="data-protection.incident">{t("title")}</PageHeading>;
  if (!breaches.page || !overview.page) {
    const code = !breaches.page ? breaches.error : !overview.page ? overview.error : "";
    return (
      <div className="space-y-4">
        {heading}
        <HistoryError code={code} />
      </div>
    );
  }
  const base = `/clubs/${clubId}/data-protection/breaches`;
  const { authority, breachHours } = overview.page;
  const time = (iso: string) =>
    formatDateTime(iso, { locale, timeZone, dateStyle: "medium", timeStyle: "short" });
  const { items, nextCursor } = breaches.page;
  return (
    <div className="max-w-3xl space-y-8">
      <div className="space-y-1">
        {heading}
        <p>{t("intro", { authority: authority.name, hours: breachHours })}</p>
      </div>
      <FormError code={query.error} />

      <section className="space-y-3" aria-labelledby="record">
        <h2 id="record" className="text-xl font-semibold">
          {t("record")}
        </h2>
        <ActionForm action="privacy-breach-record" back={base} className="space-y-3" guard>
          <input type="hidden" name="clubId" value={clubId} />
          <input type="hidden" name="timeZone" value={timeZone} />
          <label className="block space-y-1">
            <span className="font-medium">{t("what")}</span>
            <span className="block text-sm text-muted">{t("whatHint")}</span>
            <textarea
              name="what"
              rows={3}
              required
              maxLength={BREACH_TEXT_MAX}
              className={inputClass}
              data-testid="breach-what"
            />
          </label>
          <label className="block space-y-1">
            <span className="font-medium">{t("knownAt")}</span>
            <span className="block text-sm text-muted">{t("knownAtHint")}</span>
            <input
              type="datetime-local"
              name="knownAt"
              required
              defaultValue={minuteValue(new Date().toISOString(), timeZone)}
              className={inputClass}
              data-testid="breach-known"
            />
          </label>
          <button type="submit" className={buttonClass} data-testid="breach-record">
            {t("recordButton")}
          </button>
        </ActionForm>
      </section>

      <section className="space-y-3" aria-label={t("title")}>
        <Choices aria-label={t("title")}>
          {BREACH_STATES.map((s) => (
            <a
              key={s}
              href={`${base}?state=${s}`}
              aria-current={s === state ? "page" : undefined}
              data-testid={`breaches-${s}`}
            >
              {t(s)}
            </a>
          ))}
        </Choices>
        {items.length > 0 ? (
          <ul className="divide-y divide-border" data-testid="breaches">
            {items.map((b) => (
              <li key={b.id} className="space-y-1 py-2" data-testid="breach">
                <div className="flex flex-wrap items-center gap-2">
                  <RowLink href={`${base}/${b.id}`}>
                    {t("known", { when: time(b.knownAt) })}
                  </RowLink>
                  {b.late ? <RoleBadge label={t("late")} tone="accent" /> : null}
                  {b.source === "operator" ? <RoleBadge label={t("fromOperatorBadge")} /> : null}
                  {b.risk === "unknown" ? null : (
                    <RoleBadge label={tAll(enumKey("dataProtection.breaches.risks", b.risk))} />
                  )}
                </div>
                <p className="text-sm text-muted">
                  {b.state === "open" && b.authority === "undecided"
                    ? `${t("due", { when: time(b.dueAt) })} · `
                    : null}
                  {b.reference}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title={t(state === "open" ? "emptyOpen" : "emptyClosed")} />
        )}
        {nextCursor ? (
          <LinkButton href={`${base}?state=${state}&cursor=${nextCursor}`}>
            {tAll("dataProtection.more")}
          </LinkButton>
        ) : null}
      </section>
    </div>
  );
}
