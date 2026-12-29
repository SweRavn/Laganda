// SPDX-License-Identifier: AGPL-3.0-only
// Where the money goes (D.2, ADR 0083): the picture of a year, for the page
// and for the settings, which show it before anything is saved. Two bars for
// each part with its amounts beside them, the difference in words, and the
// same figures as a table. The colours are the text's own greys: neither the
// club's colours nor red and green say what is good. The parts come in the
// club's order of groups, never by amount.
import { type MoneyFlow, type MoneyFlowPart, moneyFlowSmallest } from "@laganda/shared";
import { openerClass } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

/** Whole kronor (or euros) with the currency. */
const formatter = (locale: string, currency: string) => {
  const format = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  });
  return (minor: number) => format.format(Math.round(minor / 100) + 0);
};

/**
 * What a bar leaves free at its end for each level that others stand farther
 * in: 17 px, the list's padding and its line. Classes, since production's
 * security policy drops styles in the markup.
 */
const ROOM = ["", "pe-[17px]", "pe-[34px]", "pe-[51px]", "pe-[68px]", "pe-[85px]"] as const;

type Amounts = Pick<MoneyFlowPart, "incomeMinor" | "costMinor">;

/** Its amount stands beside it and in the table: nothing to read out. */
function Bar({ value, of, className }: { value: number; of: number; className: string }) {
  const width = of > 0 ? Math.max(0, (value / of) * 100) : 0;
  return (
    <svg aria-hidden="true" width="100%" height="10" className="block">
      <rect width={`${width.toFixed(2)}%`} height="10" rx="3" className={className} />
    </svg>
  );
}

export async function MoneyPicture({ flow }: { flow: MoneyFlow }) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  if (!flow.year) return <p className="text-muted">{t("moneyFlow.noYear")}</p>;
  if (flow.tooSmall) {
    return (
      <p className="max-w-prose text-muted" data-testid="money-too-small">
        {t("moneyFlow.tooSmall")}
      </p>
    );
  }
  if (flow.parts.length === 0) {
    return (
      <p className="text-muted" data-testid="money-nothing">
        {t("moneyFlow.nothing")}
      </p>
    );
  }
  const amount = formatter(locale, flow.currency!);
  // The difference in neutral words.
  const words = ({ incomeMinor, costMinor }: Amounts) => {
    const more = incomeMinor - costMinor;
    if (more === 0) return t("moneyFlow.even");
    return t(more > 0 ? "moneyFlow.more" : "moneyFlow.less", { amount: amount(Math.abs(more)) });
  };
  const name = (p: MoneyFlowPart) =>
    p.groupId === null
      ? t("moneyFlow.club")
      : p.rest
        ? t("moneyFlow.rest", { name: p.name })
        : p.name;
  const longest = Math.max(...flow.parts.flatMap((p) => [p.incomeMinor, p.costMinor]));
  const under = (id: string | null) => flow.parts.filter((p) => p.parentId === id);
  // One scale for the whole picture: every bar has the same room, so a part
  // farther in has less beside it, and the amounts take as much on every row.
  const above = (p: MoneyFlowPart): number => {
    const parent = p.parentId && flow.parts.find((q) => q.groupId === p.parentId && !q.rest);
    return parent ? above(parent) + 1 : 0;
  };
  const deepest = Math.max(...flow.parts.map(above));
  const longestAmount = flow.parts
    .flatMap((p) => [amount(p.incomeMinor), amount(p.costMinor)])
    .reduce((a, b) => (b.length > a.length ? b : a), "");
  const smallest = moneyFlowSmallest(flow.parts);
  const list = new Intl.ListFormat(locale);
  const named = (parts: readonly MoneyFlowPart[]) => list.format(parts.map(name));
  const more = smallest.filter((p) => p.incomeMinor > p.costMinor);
  const less = smallest.filter((p) => p.incomeMinor < p.costMinor);

  const row = (p: MoneyFlowPart): ReactNode => {
    const below = p.groupId && !p.rest ? under(p.groupId) : [];
    return (
      <li
        key={`${p.groupId ?? "club"}${p.rest ? ":rest" : ""}`}
        className="space-y-2"
        data-testid="money-part"
      >
        <p className="font-semibold break-words">{name(p)}</p>
        <dl className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-0.5 text-sm">
          {(
            [
              ["income", p.incomeMinor, "fill-fg"],
              ["cost", p.costMinor, "fill-muted opacity-60"],
            ] as const
          ).map(([kind, value, className]) => (
            <div key={kind} className="contents">
              <dt className="text-muted">{t(`moneyFlow.${kind}`)}</dt>
              <dd className="contents">
                <span className={ROOM[Math.min(deepest - above(p), ROOM.length - 1)]}>
                  <Bar value={value} of={longest} className={className} />
                </span>
                <span className="grid text-right tabular-nums">
                  {/* As wide as the longest amount, on every row. */}
                  <span className="invisible col-start-1 row-start-1" aria-hidden="true">
                    {longestAmount}
                  </span>
                  <span className="col-start-1 row-start-1">{amount(value)}</span>
                </span>
              </dd>
            </div>
          ))}
        </dl>
        <p className="text-sm" data-testid="money-words">
          {words(p)}
          {p.combined ? <span className="text-muted"> · {t("moneyFlow.combined")}</span> : null}
        </p>
        {below.length > 0 ? (
          <ul className="space-y-5 border-l border-border pl-4 pt-2">{below.map(row)}</ul>
        ) : null}
      </li>
    );
  };
  return (
    <div className="space-y-5" data-testid="money-picture">
      {more.length > 0 || less.length > 0 ? (
        <div className="max-w-prose space-y-1" data-testid="money-summary">
          {more.length > 0 ? <p>{t("moneyFlow.summaryMore", { names: named(more) })}</p> : null}
          {less.length > 0 ? <p>{t("moneyFlow.summaryLess", { names: named(less) })}</p> : null}
        </div>
      ) : null}
      <ul className="max-w-3xl space-y-6">{under(null).map(row)}</ul>
      <details data-testid="money-table">
        <summary className={openerClass}>{t("moneyFlow.table")}</summary>
        <div className="sidescroll mt-3 overflow-x-auto">
          <table className="w-full max-w-3xl text-sm">
            <thead>
              <tr className="border-b border-border text-left">
                <th scope="col" className="py-2 pr-3 font-medium">
                  {t("moneyFlow.part")}
                </th>
                {(["income", "cost", "difference"] as const).map((column) => (
                  <th key={column} scope="col" className="px-2 py-2 text-right font-medium">
                    {t(`moneyFlow.${column}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...flow.parts, null].map((p) => {
                const of = p ?? flow.totals;
                return (
                  <tr
                    key={p ? `${p.groupId ?? "club"}${p.rest ? ":rest" : ""}` : "all"}
                    className={p ? "border-b border-border" : "font-semibold"}
                  >
                    <th
                      scope="row"
                      className={`py-2 pr-3 text-left ${p ? "font-normal" : ""} ${p?.parentId ? "pl-4" : ""}`}
                    >
                      {p ? name(p) : t("moneyFlow.whole")}
                    </th>
                    {[of.incomeMinor, of.costMinor, of.incomeMinor - of.costMinor].map((n, i) => (
                      <td key={i} className="px-2 py-2 text-right whitespace-nowrap tabular-nums">
                        {amount(n)}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

/** How shared costs are divided in the figures shown, and what they cover. */
export async function AboutFigures({ flow, link }: { flow: MoneyFlow; link?: ReactNode }) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  if (!flow.year || flow.parts.length === 0) return null;
  const undivided = flow.sharing !== "none" && !flow.divided;
  const sources = new Intl.ListFormat(locale).format(
    flow.sources.map((s) => t(`moneyFlow.sources.${s}`)),
  );
  return (
    <section className="space-y-2" aria-labelledby="money-about" data-testid="money-about">
      <h2 id="money-about" className="text-lg font-semibold">
        {t("moneyFlow.aboutTitle")}
      </h2>
      <div className="max-w-prose space-y-2 text-sm">
        <p data-testid="money-sharing">
          {undivided
            ? t(link ? "moneyFlow.undividedNow" : "moneyFlow.notDivided")
            : t(`moneyFlow.shared.${flow.sharing}`)}{" "}
          {link}
        </p>
        <p data-testid="money-sources">
          {flow.from === "books"
            ? t("moneyFlow.fromBooks")
            : t("moneyFlow.fromModules", { sources })}
          {flow.method ? ` ${t(`moneyFlow.${flow.method}`)}` : null}
        </p>
        {flow.parts.some((p) => p.combined) ? <p>{t("moneyFlow.whyCombined")}</p> : null}
      </div>
    </section>
  );
}
