// SPDX-License-Identifier: AGPL-3.0-only
// The club's fees (P3.7, decision 3): each plan with whom it applies to
// (membership types, groups), its period, amount, instalments, discounts
// and whether it is in use; changing the name, amount or use in place (a
// plan with invoices needs a second factor), and a new plan. Exemptions
// with their reasons, which only those who manage fees see. For
// club.fees.manage. The new plan's form asks for what every fee has; the rest
// is under "More choices" (P3.33 part F).
import { enumKey } from "@laganda/i18n";
import { FEE_INSTALMENTS, FEE_KINDS, type FeePlan, MEMBERSHIP_TYPES } from "@laganda/shared";
import { PersonName } from "@laganda/ui";
import { LinkButton, openerClass } from "@laganda/ui/links";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../components/action-form.tsx";
import { money } from "../../../../../../components/billing.tsx";
import { CheckList } from "../../../../../../components/check-list.tsx";
import { date, feeAccess } from "../../../../../../components/fees.tsx";
import { fieldCodesOf } from "../../../../../../components/field-errors.ts";
import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { getFeeExemptions, getFeePlans, getLastingGroups } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("fees.plansTitle") };
}

const typed = (minor: number) => (minor / 100).toFixed(2).replace(".", ",").replace(",00", "");
/** The fields under "More choices", which is open when one of them is wrong. */
const MORE_FIELDS = new Set(["instalments", "dueDays", "siblingDiscount", "familyCap"]);
/** The days of a period of one's own: hidden for the other periods (ADR 0055, "Short forms"). */
const OWN_DATES =
  "group-has-[[data-period]_option:not([value=dates]):checked]/plan:hidden flex flex-wrap items-end gap-3";
const PERIODS = ["calendar_year", "fiscal_year", "season", "group_season", "dates"] as const;

export default async function FeePlansPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const { club, permissions } = await feeAccess(clubId);
  if (!permissions.includes("club.fees.manage")) notFound();
  const [plans, groups, exemptions] = await Promise.all([
    getFeePlans(club.id),
    getLastingGroups(club.id),
    getFeeExemptions(club.id, "limit=50"),
  ]);
  const typedQuery = new URLSearchParams(
    Object.entries(query).filter((e): e is [string, string] => typeof e[1] === "string"),
  );
  const moreIsWrong = fieldCodesOf(typedQuery, "create-fee-plan").some((f) =>
    MORE_FIELDS.has(f.name),
  );
  const currency = plans.items[0]?.currency;
  const groupName = new Map(groups.map((g) => [g.id, g.name]));
  const planName = new Map(plans.items.map((p) => [p.id, p.name]));
  const protectedLabel = t("protected.tooltip");
  const appliesTo = (p: FeePlan) =>
    [
      ...p.targets.membershipTypes.map((m) => t(enumKey("membershipTypes", m))),
      ...p.targets.groupIds.map((g) => groupName.get(g) ?? t("fees.unknownGroup")),
    ].join(", ");
  const periodOf = (p: FeePlan) =>
    p.period.kind === "dates"
      ? `${date(locale, p.period.startsOn)} – ${date(locale, p.period.endsOn)}`
      : t(enumKey("fees.periods", p.period.kind));
  return (
    <div className="space-y-6" data-testid="fee-plans">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PageHeading helpTopic="fees.plans">{t("fees.plansTitle")}</PageHeading>
        {plans.items.length > 0 ? (
          <LinkButton href="#fee-plan-new" data-testid="fee-plan-to-new">
            {t("fees.newPlan")}
          </LinkButton>
        ) : null}
      </div>
      <FormError code={query.error} />
      {query.created ? <Notice>{t("fees.planCreated")}</Notice> : null}
      {query.saved ? <Notice>{t("fees.planSaved")}</Notice> : null}
      {query.exempted ? <Notice>{t("fees.exempted")}</Notice> : null}

      {plans.items.length === 0 ? (
        <p className="text-muted" data-testid="fee-plans-empty">
          {t("fees.plansEmpty")}
        </p>
      ) : (
        <ul className="space-y-3">
          {plans.items.map((p) => (
            <li
              key={p.id}
              className="space-y-2 rounded-lg border border-border bg-raised p-3"
              data-testid="fee-plan"
              data-plan-id={p.id}
            >
              <p className="text-sm text-muted">
                {t(enumKey("fees.kinds", p.kind))} · {appliesTo(p)} · {periodOf(p)}
                {p.instalments > 1
                  ? ` · ${t("fees.instalmentsCount", { count: p.instalments })}`
                  : ""}
                {p.siblingDiscountPercent
                  ? ` · ${t("fees.siblingDiscount", { percent: p.siblingDiscountPercent })}`
                  : ""}
                {p.familyCapMinor !== null
                  ? ` · ${t("fees.familyCap", { amount: money(locale, p.familyCapMinor, p.currency) })}`
                  : ""}
              </p>
              <ActionForm action="update-fee-plan" className="flex flex-wrap items-end gap-3">
                <input type="hidden" name="clubId" value={club.id} />
                <input type="hidden" name="planId" value={p.id} />
                <label className="space-y-1">
                  <span className="block text-sm font-medium">{t("fees.planName")}</span>
                  <input name="name" defaultValue={p.name} maxLength={100} className={inputClass} />
                </label>
                <label className="space-y-1">
                  <span className="block text-sm font-medium">
                    {t("fees.amountLabel", { currency: p.currency })}
                  </span>
                  <input
                    name="amount"
                    inputMode="decimal"
                    defaultValue={typed(p.amountMinor)}
                    className={inputClass}
                  />
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" name="active" defaultChecked={p.active} />
                  {t("fees.planActive")}
                </label>
                <button type="submit" className={secondaryButtonClass}>
                  {t("fees.save")}
                </button>
              </ActionForm>
              {p.invoiced ? <p className="text-sm text-muted">{t("fees.planInvoiced")}</p> : null}
            </li>
          ))}
        </ul>
      )}

      <section className="space-y-2" aria-labelledby="fee-plan-new">
        <h2 id="fee-plan-new" className="text-lg font-semibold">
          {t("fees.newPlan")}
        </h2>
        <ActionForm
          action="create-fee-plan"
          className="group/plan space-y-4"
          testId="fee-plan-form"
        >
          <input type="hidden" name="clubId" value={club.id} />
          <div className="flex flex-wrap items-end gap-3">
            <label className="space-y-1">
              <span className="block text-sm font-medium">{t("fees.planName")}</span>
              <input
                name="name"
                required
                maxLength={100}
                className={inputClass}
                data-testid="fee-plan-name"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-sm font-medium">
                {currency ? t("fees.amountLabel", { currency }) : t("fees.line.amount")}
              </span>
              <input
                name="amount"
                inputMode="decimal"
                required
                className={inputClass}
                data-testid="fee-plan-amount"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-sm font-medium">{t("fees.kindLabel")}</span>
              <select name="kind" className={inputClass} data-testid="fee-plan-kind">
                {FEE_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t(enumKey("fees.kinds", k))}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t("fees.appliesTo")}</legend>
            <div className="flex flex-wrap gap-x-4">
              {MEMBERSHIP_TYPES.map((m) => (
                <label key={m} className="flex min-h-11 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    name="membershipType"
                    value={m}
                    data-testid={`fee-plan-type-${m}`}
                  />
                  {t(enumKey("membershipTypes", m))}
                </label>
              ))}
            </div>
            {groups.length > 0 ? (
              <CheckList
                name="groupId"
                legend={t("fees.groups")}
                options={groups.map((g) => ({ value: g.id, label: g.name }))}
                testId="fee-plan-groups"
              />
            ) : null}
          </fieldset>
          <div className="flex flex-wrap items-end gap-3">
            <label className="space-y-1">
              <span className="block text-sm font-medium">{t("fees.periodLabel")}</span>
              <select
                name="period"
                className={inputClass}
                data-period
                data-testid="fee-plan-period"
              >
                {PERIODS.map((k) => (
                  <option key={k} value={k}>
                    {t(enumKey("fees.periods", k))}
                  </option>
                ))}
              </select>
            </label>
            <div className={OWN_DATES} data-testid="fee-plan-dates">
              <label className="space-y-1">
                <span className="block text-sm text-muted">{t("fees.startsOn")}</span>
                <input name="startsOn" type="date" className={inputClass} />
              </label>
              <label className="space-y-1">
                <span className="block text-sm text-muted">{t("fees.endsOn")}</span>
                <input name="endsOn" type="date" className={inputClass} />
              </label>
            </div>
          </div>
          <details
            open={moreIsWrong}
            className="rounded-lg border border-border p-3"
            data-testid="fee-plan-more"
          >
            <summary className={openerClass}>{t("fees.moreChoices")}</summary>
            <div className="mt-3 flex flex-wrap items-end gap-3">
              <label className="space-y-1">
                <span className="block text-sm font-medium">{t("fees.instalments")}</span>
                <select name="instalments" className={inputClass}>
                  {FEE_INSTALMENTS.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="block text-sm font-medium">{t("fees.dueDays")}</span>
                <input
                  name="dueDays"
                  inputMode="numeric"
                  defaultValue="30"
                  className={inputClass}
                />
              </label>
              <label className="space-y-1">
                <span className="block text-sm font-medium">{t("fees.siblingDiscountLabel")}</span>
                <input
                  name="siblingDiscount"
                  inputMode="numeric"
                  className={inputClass}
                  data-testid="fee-plan-sibling"
                />
              </label>
              <label className="space-y-1">
                <span className="block text-sm font-medium">{t("fees.familyCapLabel")}</span>
                <input name="familyCap" inputMode="decimal" className={inputClass} />
              </label>
            </div>
          </details>
          <button type="submit" className={buttonClass} data-testid="fee-plan-submit">
            {t("fees.createPlan")}
          </button>
        </ActionForm>
      </section>

      <section className="space-y-2" aria-labelledby="fee-exemptions">
        <h2 id="fee-exemptions" className="text-lg font-semibold">
          {t("fees.exemptions")}
        </h2>
        <p className="max-w-prose text-sm text-muted">{t("fees.exemptionsHint")}</p>
        {exemptions.items.length === 0 ? (
          <p className="text-sm text-muted">{t("fees.exemptionsEmpty")}</p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
            {exemptions.items.map((e) => (
              <li
                key={e.id}
                className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm"
              >
                <span>
                  <PersonName person={e.person} protectedLabel={protectedLabel} /> ·{" "}
                  {planName.get(e.planId) ?? ""} · {e.reason}
                </span>
                <ActionForm action="remove-fee-exemption">
                  <input type="hidden" name="clubId" value={club.id} />
                  <input type="hidden" name="exemptionId" value={e.id} />
                  <button type="submit" className={secondaryButtonClass}>
                    {t("fees.removeExemption")}
                  </button>
                </ActionForm>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
