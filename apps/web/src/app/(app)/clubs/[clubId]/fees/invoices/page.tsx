// SPDX-License-Identifier: AGPL-3.0-only
// The club's invoices and credit notes (P3.7), newest first, a page at a
// time: all, or those one of the treasurer's sums is made up of (P3.33 part
// F), and by status and kind; each opens the invoice with its lines, payments,
// reminders, "Registrera betalning" and credit. From the unpaid ones the
// reminders are one tap away.
// People only as the API presented them (ADR 0022).
import { enumKey } from "@laganda/i18n";
import {
  FEE_EXPORT_KINDS,
  FEE_INVOICE_KINDS,
  FEE_INVOICE_STATUSES,
  type FeeInvoiceSummary,
  isUuid,
} from "@laganda/shared";
import { PersonName } from "@laganda/ui";
import { Choices, LinkButton, openerClass, RowLink } from "@laganda/ui/links";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { inputClass, secondaryButtonClass } from "../../../../../../components/action-form.tsx";
import { money } from "../../../../../../components/billing.tsx";
import {
  date,
  FEE_SUMS_SHOWN,
  feeAccess,
  invoiceStateText,
  payable,
} from "../../../../../../components/fees.tsx";
import { FormError } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { clubToday } from "../../../../../../server/club-today.ts";
import { getClubFeeInvoices } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("fees.invoicesTitle") };
}

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

export default async function ClubInvoicesPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const { club, permissions } = await feeAccess(clubId);
  if (!permissions.includes("club.fees.read")) notFound();
  const status = FEE_INVOICE_STATUSES.find((s) => s === one(query.status)) ?? null;
  const kind = FEE_INVOICE_KINDS.find((k) => k === one(query.kind)) ?? null;
  // "overdue=true": how the list was filtered before there were sums.
  const sum =
    FEE_SUMS_SHOWN.find((s) => s === one(query.sum)) ??
    (one(query.overdue) === "true" ? "overdue" : null);
  const cursor = isUuid(one(query.cursor)) ? one(query.cursor) : null;
  const runId = isUuid(one(query.runId)) ? one(query.runId) : null;
  const filters = new URLSearchParams({
    ...(status ? { status } : {}),
    ...(kind ? { kind } : {}),
    ...(runId ? { runId } : {}),
  });
  const all = filters.toString();
  if (sum) filters.set("sum", sum);
  const page = await getClubFeeInvoices(
    club.id,
    `${filters.toString()}${cursor ? `&cursor=${cursor}` : ""}&limit=50`,
  );
  const base = `/clubs/${club.id}/fees/invoices`;
  const today = await clubToday(club.id);
  const protectedLabel = t("protected.tooltip");
  const states = await Promise.all(page.items.map((i) => invoiceStateText(i)));
  const unpaid = sum === "overdue" || sum === "open";
  // The amounts shown are those that make the sum.
  const amountOf = (i: FeeInvoiceSummary) =>
    unpaid
      ? i.balanceMinor
      : sum === "paid"
        ? i.paidMinor
        : sum === "credited"
          ? i.creditedMinor
          : i.totalMinor;
  const beside = (i: FeeInvoiceSummary) => {
    if (sum && sum !== "invoiced") {
      return amountOf(i) === i.totalMinor
        ? null
        : t("fees.ofTotal", { amount: money(locale, i.totalMinor, i.currency) });
    }
    return payable(i) && i.balanceMinor !== i.totalMinor
      ? t("fees.left", { amount: money(locale, i.balanceMinor, i.currency) })
      : null;
  };
  return (
    <div className="space-y-6" data-testid="club-fee-invoices">
      <PageHeading helpTopic="fees.invoices">{t("fees.invoicesTitle")}</PageHeading>
      <FormError code={query.error} />
      <Choices aria-label={t("fees.invoicesTitle")} data-testid="fee-sums">
        <a
          href={all ? `${base}?${all}` : base}
          {...(sum ? {} : { "aria-current": "page" as const })}
          data-testid="fee-sum-all"
        >
          {t("fees.summary.all")}
        </a>
        {FEE_SUMS_SHOWN.map((s) => (
          <a
            key={s}
            href={`${base}?sum=${s}${all ? `&${all}` : ""}`}
            {...(s === sum ? { "aria-current": "page" as const } : {})}
            data-testid={`fee-sum-${s}`}
          >
            {t(`fees.summary.${s}`)}
          </a>
        ))}
      </Choices>
      {unpaid && page.items.length > 0 && permissions.includes("club.fees.manage") ? (
        <LinkButton
          href={`/clubs/${club.id}/fees/reminders`}
          look="primary"
          data-testid="fee-to-reminders"
        >
          {t("fees.remindersSend")}
        </LinkButton>
      ) : null}
      <details open={Boolean(status || kind)}>
        <summary className={openerClass}>{t("members.filters")}</summary>
        <form method="get" action={base} className="mt-3 flex flex-wrap items-end gap-3">
          {sum ? <input type="hidden" name="sum" value={sum} /> : null}
          {runId ? <input type="hidden" name="runId" value={runId} /> : null}
          <label className="space-y-1">
            <span className="block text-sm font-medium">{t("payments.statusLabel")}</span>
            <select name="status" defaultValue={status ?? ""} className={inputClass}>
              <option value="">{t("payments.all")}</option>
              {FEE_INVOICE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t(enumKey("fees.status", s))}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="block text-sm font-medium">{t("fees.kindLabel")}</span>
            <select name="kind" defaultValue={kind ?? ""} className={inputClass}>
              <option value="">{t("payments.all")}</option>
              {FEE_INVOICE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(enumKey("fees.invoiceKinds", k))}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className={secondaryButtonClass}>
            {t("payments.filter")}
          </button>
        </form>
      </details>
      {page.items.length === 0 ? (
        <p className="text-muted" data-testid="club-fee-invoices-empty">
          {t("fees.invoicesEmpty")}
        </p>
      ) : (
        <ul data-testid="club-fee-invoices-list">
          {page.items.map((i, n) => {
            const more = beside(i);
            return (
              <li
                key={i.id}
                className="flex items-start justify-between gap-3"
                data-testid="club-fee-invoice"
                data-invoice-id={i.id}
                data-payer-id={i.payer.id}
              >
                <span className="min-w-0">
                  <PersonName person={i.payer} protectedLabel={protectedLabel} />
                  <span className="block text-sm">
                    <RowLink href={`${base}/${i.id}`}>
                      {t(i.kind === "invoice" ? "fees.invoiceTitle" : "fees.creditNoteTitle", {
                        number: i.number,
                      })}
                    </RowLink>
                  </span>
                  <span className="block text-sm text-muted">
                    <span data-testid="club-fee-invoice-state">{states[n]}</span>
                    {payable(i)
                      ? ` · ${t(i.overdue ? "fees.wasDue" : "fees.isDue", { date: date(locale, i.dueDate) })}`
                      : ""}
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block font-medium" data-testid="club-fee-invoice-amount">
                    {money(locale, amountOf(i), i.currency)}
                  </span>
                  {more ? <span className="block text-sm text-muted">{more}</span> : null}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {page.nextCursor ? (
        <LinkButton href={`${base}?${filters.toString()}&cursor=${page.nextCursor}`}>
          {t("payments.more")}
        </LinkButton>
      ) : null}
      <section className="space-y-2" aria-labelledby="fee-export">
        <h2 id="fee-export" className="text-lg font-semibold">
          {t("fees.exportTitle")}
        </h2>
        <p className="max-w-prose text-sm text-muted">{t("fees.exportHint")}</p>
        <form
          method="get"
          action={`/clubs/${club.id}/fees/export`}
          className="flex flex-wrap items-end gap-3"
          data-testid="fee-export"
        >
          <label className="space-y-1">
            <span className="block text-sm font-medium">{t("fees.exportKind")}</span>
            <select name="kind" className={inputClass}>
              {FEE_EXPORT_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(enumKey("fees.exportKinds", k))}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="block text-sm font-medium">{t("fees.exportFrom")}</span>
            <input
              type="date"
              name="from"
              required
              defaultValue={`${today.slice(0, 4)}-01-01`}
              className={inputClass}
            />
          </label>
          <label className="space-y-1">
            <span className="block text-sm font-medium">{t("fees.exportTo")}</span>
            <input type="date" name="to" required defaultValue={today} className={inputClass} />
          </label>
          <button type="submit" className={secondaryButtonClass} data-testid="fee-export-submit">
            {t("fees.exportSubmit")}
          </button>
        </form>
      </section>
    </div>
  );
}
