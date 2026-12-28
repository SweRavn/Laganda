// SPDX-License-Identifier: AGPL-3.0-only
// What running the installation costs, and how long the money lasts (D.1
// part A, ADR 0099): the operators' own account, also with billing off.
// Forms to change a line are there for the months that are being worked on;
// for an older one they open with `?change=<month>`.
import { enumKey } from "@laganda/i18n";
import {
  addCostMonths,
  CONTRIBUTION_KINDS,
  COST_KINDS,
  COST_LIMITS,
  CostMonthSchema,
  type OpenCosts,
} from "@laganda/shared";
import { GoLink, openerClass, quietButtonClass } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { amountInput } from "../../../../components/accounting.tsx";
import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../components/action-form.tsx";
import { money } from "../../../../components/billing.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { one, type OpsPageProps } from "../../../../components/ops.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { getOpsCosts } from "../../../../server/data.ts";

/** How far back something can be written, and how many months ahead what repeats is ended. */
const BACK_MONTHS = 36;
const DONE = ["added", "saved", "ended", "removed"] as const;

type Month = OpenCosts["months"][number];
type Item = Month["items"][number];

export async function generateMetadata() {
  return { title: (await getTranslations())("openCosts.title") };
}

async function costFormats(currency: string) {
  const locale = await getLocale();
  const month = new Intl.DateTimeFormat(locale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  return {
    locale,
    money: (minor: number) => money(locale, minor, currency),
    month: (m: string) => month.format(new Date(`${m}-01T00:00:00Z`)),
  };
}
type Formats = Awaited<ReturnType<typeof costFormats>>;

function MonthSelect({
  from,
  to,
  current,
  format,
}: {
  from: string;
  to: string;
  current: string;
  format: Formats;
}) {
  const months: string[] = [];
  for (let m = to; m >= from; m = addCostMonths(m, -1)) months.push(m);
  return (
    <select name="month" defaultValue={current} className={inputClass}>
      {months.map((m) => (
        <option key={m} value={m}>
          {format.month(m)}
        </option>
      ))}
    </select>
  );
}

async function AmountAndNote({
  currency,
  amount,
  note,
}: {
  currency: string;
  amount?: string;
  note?: string | null;
}) {
  const t = await getTranslations("openCosts");
  return (
    <>
      <label className="block space-y-1">
        <span className="block text-sm font-medium">{t("amount", { currency })}</span>
        <input
          name="amount"
          inputMode="decimal"
          required
          maxLength={16}
          defaultValue={amount}
          className={inputClass}
        />
        <span className="block text-xs text-muted">{t("amountHelp")}</span>
      </label>
      <label className="block space-y-1">
        <span className="block text-sm font-medium">{t("note")}</span>
        <input
          name="note"
          maxLength={COST_LIMITS.note}
          defaultValue={note ?? undefined}
          autoComplete="off"
          className={inputClass}
        />
        <span className="block text-xs text-muted">{t("noteHelp")}</span>
      </label>
    </>
  );
}

function Check({
  name,
  label,
  help,
  checked,
}: {
  name: string;
  label: string;
  help?: string;
  checked?: boolean;
}) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" name={name} defaultChecked={checked} className="mt-1" />
      <span>
        {label}
        {help ? <span className="block text-xs text-muted">{help}</span> : null}
      </span>
    </label>
  );
}

/** How long the money lasts, and what that is counted from. */
async function Standing({ costs, format }: { costs: OpenCosts; format: Formats }) {
  const t = await getTranslations("openCosts");
  const { marginMonths, monthCost, settings } = costs;
  const limit = settings.limitMonths;
  return (
    <section aria-labelledby="costs-standing" className="space-y-3" data-testid="costs-standing">
      <h2 id="costs-standing" className="text-lg font-semibold">
        {t("standing.title")}
      </h2>
      {marginMonths === null ? (
        <p className="max-w-prose">{t("standing.unknown")}</p>
      ) : (
        <div className="space-y-1">
          <p className="text-2xl font-semibold" data-testid="costs-margin">
            {marginMonths > 0 ? t("standing.months", { months: marginMonths }) : t("standing.out")}
          </p>
          {costs.limitReached || costs.limitMonth ? (
            <p>
              {costs.limitReached
                ? t("standing.limitReached", { limit })
                : t("standing.limitAhead", { limit, month: format.month(costs.limitMonth ?? "") })}
            </p>
          ) : null}
        </div>
      )}
      <dl className="grid max-w-prose gap-3 sm:grid-cols-2">
        <div>
          <dt className="text-sm text-muted">
            {t("standing.balance", { month: format.month(costs.month) })}
          </dt>
          <dd className="font-medium tabular-nums">{format.money(costs.balanceMinor)}</dd>
        </div>
        {monthCost ? (
          <div>
            <dt className="text-sm text-muted">{t("standing.monthCost")}</dt>
            <dd>
              <span className="font-medium tabular-nums">
                {format.money(monthCost.amountMinor)}
              </span>
              <span className="block text-xs text-muted">{t(`basis.${monthCost.basis}`)}</span>
            </dd>
          </div>
        ) : null}
      </dl>
      {monthCost && monthCost.withGivenMinor > monthCost.amountMinor ? (
        <p className="text-sm">
          {t("standing.withGiven", { amount: format.money(monthCost.withGivenMinor) })}
        </p>
      ) : null}
      {costs.otherCurrencies.length > 0 ? (
        <p className="text-sm">
          {t("standing.otherCurrencies", { currencies: costs.otherCurrencies.join(", ") })}
        </p>
      ) : null}
      <p className="max-w-prose text-sm text-muted">{t("standing.account")}</p>
    </section>
  );
}

/** What repeats, with its last month: from the newest month that has it. */
async function Monthly({ costs, format }: { costs: OpenCosts; format: Formats }) {
  const t = await getTranslations();
  const next = addCostMonths(costs.month, 1);
  const all = new Map<string, Item>();
  for (const m of costs.months) {
    if (m.month < costs.month) break;
    if (m.month > next) continue;
    for (const item of m.items) {
      if (item.repeats && !all.has(item.repeats.entryId)) all.set(item.repeats.entryId, item);
    }
  }
  if (all.size === 0) return null;
  const last = Array.from({ length: COST_LIMITS.aheadMonths + 2 }, (_, i) =>
    addCostMonths(costs.month, i - 1),
  );
  return (
    <section aria-labelledby="costs-monthly" className="space-y-3">
      <h2 id="costs-monthly" className="text-lg font-semibold">
        {t("openCosts.monthly.title")}
      </h2>
      <ul className="divide-y divide-border rounded-lg border border-border">
        {[...all].map(([entryId, { kind, note, repeats }]) => (
          <li key={entryId} className="space-y-2 p-3" data-testid="cost-monthly">
            <p>
              <span className="font-medium">{t(enumKey("openCosts.kinds", kind))}</span>
              {" · "}
              {t("openCosts.monthly.amount", { amount: format.money(repeats!.nextMinor) })}
              {repeats!.until
                ? `, ${t("openCosts.monthly.until", { month: format.month(repeats!.until) })}`
                : ""}
              {note ? <span className="block text-sm text-muted">{note}</span> : null}
            </p>
            <details>
              <summary className={openerClass}>{t("openCosts.monthly.change")}</summary>
              <ActionForm action="ops-cost-end" className="mt-2 max-w-sm space-y-3">
                <input type="hidden" name="entryId" value={entryId} />
                <label className="block space-y-1">
                  <span className="block text-sm font-medium">{t("openCosts.monthly.last")}</span>
                  <select
                    name="lastMonth"
                    defaultValue={repeats!.until ?? ""}
                    className={inputClass}
                  >
                    <option value="">{t("openCosts.monthly.noEnd")}</option>
                    {[...new Set([...last, ...(repeats!.until ? [repeats!.until] : [])])]
                      .sort()
                      .map((m) => (
                        <option key={m} value={m}>
                          {format.month(m)}
                        </option>
                      ))}
                  </select>
                </label>
                <button type="submit" className={secondaryButtonClass}>
                  {t("openCosts.item.save")}
                </button>
              </ActionForm>
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}

async function Line({
  item,
  month,
  currency,
  format,
  open,
  mayConfirm,
}: {
  item: Item;
  month: string;
  currency: string;
  format: Formats;
  open: boolean;
  mayConfirm: boolean;
}) {
  const t = await getTranslations();
  const what = t(enumKey("openCosts.kinds", item.kind));
  const cost = item.flow === "cost";
  // No bill comes for work that is given: nothing to wait for.
  const expected = item.state === "expected" && !item.given;
  const first = item.repeats !== null && item.entryId === item.repeats.entryId;
  const ids = (
    <>
      {item.repeats ? <input type="hidden" name="repeats" value={item.repeats.entryId} /> : null}
      {item.entryId ? <input type="hidden" name="entryId" value={item.entryId} /> : null}
      <input type="hidden" name="month" value={month} />
    </>
  );
  return (
    <li className="space-y-2 py-2" data-testid="cost-line">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <span>
          {what}
          {expected ? (
            <span className="text-sm text-muted"> · {t("openCosts.item.expected")}</span>
          ) : null}
        </span>
        <span className="ml-auto tabular-nums">
          {item.given
            ? t("openCosts.item.given", { amount: format.money(item.amountMinor) })
            : `${cost ? "−" : "+"}${format.money(item.amountMinor)}`}
        </span>
      </div>
      {item.note ? <p className="text-sm text-muted">{item.note}</p> : null}
      {open ? (
        <div className="flex flex-wrap items-start gap-2">
          {expected && mayConfirm ? (
            <ActionForm action="ops-cost-confirm">
              {ids}
              <input type="hidden" name="amountMinor" value={item.amountMinor} />
              <button
                type="submit"
                className={secondaryButtonClass}
                aria-label={t("openCosts.item.confirmOf", { what, month: format.month(month) })}
              >
                {t("openCosts.item.confirm")}
              </button>
            </ActionForm>
          ) : null}
          <details className="min-w-0 open:basis-full">
            <summary className={openerClass}>{t("openCosts.item.change")}</summary>
            <ActionForm action="ops-cost-save" className="mt-2 max-w-sm space-y-3" guard>
              {ids}
              <AmountAndNote
                currency={currency}
                amount={amountInput(item.amountMinor, format.locale) || "0"}
                note={item.note}
              />
              {cost && !item.given ? (
                <Check name="confirmed" label={t("openCosts.confirmed")} checked={!expected} />
              ) : (
                <input type="hidden" name="confirmed" value="on" />
              )}
              {item.repeats ? (
                <Check name="changesLater" label={t("openCosts.item.changesLater")} />
              ) : null}
              <button type="submit" className={secondaryButtonClass}>
                {t("openCosts.item.save")}
              </button>
            </ActionForm>
            {item.entryId ? (
              <ActionForm action="ops-cost-remove" className="mt-2">
                <input type="hidden" name="entryId" value={item.entryId} />
                <button type="submit" className={quietButtonClass}>
                  {first
                    ? t("openCosts.item.removeSeries")
                    : item.repeats
                      ? t("openCosts.item.reset")
                      : t("openCosts.item.remove")}
                </button>
              </ActionForm>
            ) : null}
          </details>
        </div>
      ) : null}
    </li>
  );
}

async function MonthSection({
  m,
  costs,
  format,
  open,
  changeHref,
}: {
  m: Month;
  costs: OpenCosts;
  format: Formats;
  open: boolean;
  changeHref: string;
}) {
  const t = await getTranslations("openCosts");
  const name = format.month(m.month);
  const ahead = m.month > costs.month;
  return (
    <li className="space-y-1 p-3" data-testid={`cost-month-${m.month}`} id={`m-${m.month}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h3 className="font-medium first-letter:uppercase">
          {name}
          {ahead ? ` (${t("months.ahead")})` : ""}
        </h3>
        {m.month < costs.month && m.confirmed !== null ? (
          <span className="text-sm text-muted">
            {m.confirmed ? t("months.complete") : t("months.waiting")}
          </span>
        ) : null}
      </div>
      {m.items.length === 0 && m.incomeMinor === 0 ? (
        <p className="text-sm text-muted">{t("months.none")}</p>
      ) : (
        <>
          <ul className="divide-y divide-border">
            {m.items.map((item) => (
              <Line
                key={item.entryId ?? item.repeats?.entryId}
                item={item}
                month={m.month}
                currency={costs.settings.currency}
                format={format}
                open={open}
                mayConfirm={!ahead}
              />
            ))}
            {m.incomeMinor !== 0 ? (
              <li className="flex flex-wrap items-baseline justify-between gap-x-4 py-2">
                <span>{t("months.income")}</span>
                <span className="tabular-nums">{format.money(m.incomeMinor)}</span>
              </li>
            ) : null}
          </ul>
          <p className="flex flex-wrap gap-x-4 border-t border-border pt-2 text-sm">
            <span>
              {t("months.cost")}{" "}
              <span className="font-medium tabular-nums">{format.money(m.costMinor)}</span>
            </span>
            <span>
              {t("months.left")}{" "}
              <span className="font-medium tabular-nums">{format.money(m.balanceMinor)}</span>
            </span>
          </p>
          {!open && m.items.length > 0 ? (
            <GoLink href={changeHref}>{t("months.changeMonth", { month: name })}</GoLink>
          ) : null}
        </>
      )}
    </li>
  );
}

export default async function OpsCostsPage({ searchParams }: OpsPageProps) {
  const query = await searchParams;
  const to = CostMonthSchema.safeParse(one(query.to)).data ?? null;
  const [t, costs] = await Promise.all([getTranslations(), getOpsCosts(to)]);
  if (!costs) forbidden();
  const { settings, month: current, months } = costs;
  const format = await costFormats(settings.currency);
  const done = DONE.find((k) => query[k]);
  // The months still worked on: from the last one on, and older ones that wait for an invoice.
  const open = (m: Month) =>
    m.month >= addCostMonths(current, -1) || m.confirmed === false || m.month === query.change;
  const oldest = addCostMonths(to ?? current, -11);
  const older = costs.firstMonth !== null && costs.firstMonth < oldest;
  const monthRange = { from: addCostMonths(current, -BACK_MONTHS), current, format };
  const addable = (
    <div className="space-y-3">
      <details>
        <summary className={openerClass}>{t("openCosts.add.cost")}</summary>
        <ActionForm
          action="ops-cost-add"
          className="mt-2 max-w-md space-y-3"
          testId="cost-add"
          guard
        >
          <label className="block space-y-1">
            <span className="block text-sm font-medium">{t("openCosts.kind")}</span>
            <select name="kind" className={inputClass}>
              {COST_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(enumKey("openCosts.kinds", k))}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="block text-sm font-medium">{t("openCosts.month")}</span>
            <MonthSelect {...monthRange} to={addCostMonths(current, COST_LIMITS.aheadMonths)} />
          </label>
          <AmountAndNote currency={settings.currency} />
          <Check name="repeats" label={t("openCosts.repeats")} help={t("openCosts.repeatsHelp")} />
          <Check name="confirmed" label={t("openCosts.confirmed")} />
          <Check name="given" label={t("openCosts.given")} help={t("openCosts.givenHelp")} />
          <button type="submit" className={buttonClass}>
            {t("openCosts.add.submit")}
          </button>
        </ActionForm>
      </details>
      <details>
        <summary className={openerClass}>{t("openCosts.add.paidIn")}</summary>
        <ActionForm
          action="ops-cost-paid-in"
          className="mt-2 max-w-md space-y-3"
          testId="cost-paid-in"
          guard
        >
          <label className="block space-y-1">
            <span className="block text-sm font-medium">{t("openCosts.from")}</span>
            <select name="kind" className={inputClass}>
              {CONTRIBUTION_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(enumKey("openCosts.kinds", k))}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="block text-sm font-medium">{t("openCosts.month")}</span>
            <MonthSelect {...monthRange} to={current} />
          </label>
          <AmountAndNote currency={settings.currency} />
          <button type="submit" className={buttonClass}>
            {t("openCosts.add.submit")}
          </button>
        </ActionForm>
      </details>
    </div>
  );
  return (
    <div className="space-y-8" data-testid="ops-costs">
      <div>
        <PageHeading helpTopic="ops.costs">{t("openCosts.title")}</PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("openCosts.intro")}</p>
      </div>
      <FormError code={query.error} />
      {done ? <Notice>{t(enumKey("openCosts.done", done))}</Notice> : null}
      <Standing costs={costs} format={format} />
      {addable}
      <Monthly costs={costs} format={format} />

      <section aria-labelledby="costs-months" className="space-y-3">
        <h2 id="costs-months" className="text-lg font-semibold">
          {t("openCosts.months.title")}
        </h2>
        {costs.firstMonth === null || months.length === 0 ? (
          <p className="text-sm text-muted">{t("openCosts.months.none")}</p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {months.map((m) => (
              <MonthSection
                key={m.month}
                m={m}
                costs={costs}
                format={format}
                open={open(m)}
                changeHref={`/ops/costs?${to ? `to=${to}&` : ""}change=${m.month}#m-${m.month}`}
              />
            ))}
          </ul>
        )}
        <p className="flex flex-wrap gap-x-6 gap-y-2">
          {older ? (
            <GoLink href={`/ops/costs?to=${addCostMonths(oldest, -1)}#costs-months`}>
              {t("openCosts.months.older")}
            </GoLink>
          ) : null}
          {to ? (
            <GoLink href="/ops/costs#costs-months">{t("openCosts.months.latest")}</GoLink>
          ) : null}
        </p>
      </section>

      <section aria-labelledby="costs-settings" className="space-y-3">
        <h2 id="costs-settings" className="text-lg font-semibold">
          {t("openCosts.settings.title")}
        </h2>
        <p className="max-w-prose text-sm text-muted">{t("openCosts.settings.intro")}</p>
        <ActionForm action="ops-cost-settings" className="max-w-sm space-y-3" guard>
          {(
            [
              ["warnFirstMonths", "first"],
              ["warnSecondMonths", "second"],
              ["limitMonths", "limit"],
            ] as const
          ).map(([name, label]) => (
            <label key={name} className="block space-y-1">
              <span className="block text-sm font-medium">{t(`openCosts.settings.${label}`)}</span>
              <input
                name={name}
                type="number"
                min={1}
                max={COST_LIMITS.marginMonths}
                required
                defaultValue={settings[name]}
                className={inputClass}
              />
            </label>
          ))}
          {costs.empty ? (
            <label className="block space-y-1">
              <span className="block text-sm font-medium">{t("openCosts.settings.currency")}</span>
              <input
                name="currency"
                required
                pattern="[A-Za-z]{3}"
                maxLength={3}
                defaultValue={settings.currency}
                autoComplete="off"
                className={inputClass}
              />
              <span className="block text-xs text-muted">
                {t("openCosts.settings.currencyHelp")}
              </span>
            </label>
          ) : (
            <input type="hidden" name="currency" value={settings.currency} />
          )}
          <button type="submit" className={secondaryButtonClass}>
            {t("openCosts.settings.save")}
          </button>
        </ActionForm>
      </section>
    </div>
  );
}
