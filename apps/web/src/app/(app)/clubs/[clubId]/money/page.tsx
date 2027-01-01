// SPDX-License-Identifier: AGPL-3.0-only
// "Vart pengarna går" (D.2, ADR 0083): what each part of the club brought in
// and cost in a finished year, for every member. The API leaves the figures
// out when the club shows them to its board only, or before the day the
// members first see them; the page then says so in one sentence.
import { Choices, LinkButton, TextLink } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";

import { formatDay } from "../../../../../components/accounting.tsx";
import { AboutFigures, MoneyPicture } from "../../../../../components/money-flow.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { clubToday } from "../../../../../server/club-today.ts";
import { getMoneyFlow } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("moneyFlow.title") };
}

export default async function MoneyPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations("moneyFlow"),
    getLocale(),
  ]);
  const year = typeof query.year === "string" ? query.year : null;
  const undivided = query.undivided === "1";
  const [flow, today] = await Promise.all([
    getMoneyFlow(clubId, { year, undivided }),
    clubToday(clubId),
  ]);
  const path = `/clubs/${clubId}/money`;
  const to = (startsOn: string, whole: boolean) =>
    `${path}?year=${startsOn}${whole ? "&undivided=1" : ""}`;
  const quiet = !flow
    ? t("unavailable")
    : flow.limited
      ? t("limited")
      : flow.notYet
        ? t("notYet")
        : null;
  const board = flow?.board;
  return (
    <div className="space-y-6" data-testid="money-page">
      <div className="space-y-1">
        <PageHeading helpTopic="money.club">{t("title")}</PageHeading>
        {quiet ? null : <p className="max-w-prose text-sm text-muted">{t("intro")}</p>}
      </div>
      {quiet || !flow ? (
        <p className="max-w-prose" data-testid="money-quiet">
          {quiet}
        </p>
      ) : (
        <>
          {board ? (
            <div className="space-y-2 text-sm" data-testid="money-board">
              <p className="max-w-prose">
                {board.audience === "board"
                  ? t("board.board")
                  : board.visibleFrom === null
                    ? t("board.waiting")
                    : board.visibleFrom > today
                      ? t("board.from", { date: formatDay(board.visibleFrom, locale) })
                      : t("board.members")}
              </p>
              <p>
                <LinkButton href={`${path}/settings`} data-testid="money-settings-link">
                  {t("board.settings")}
                </LinkButton>
              </p>
            </div>
          ) : null}
          {flow.years.length > 1 ? (
            <Choices aria-label={t("years")} data-testid="money-years">
              {flow.years.map((y) => (
                <a
                  key={y.startsOn}
                  href={to(y.startsOn, undivided)}
                  aria-current={y.startsOn === flow.year?.startsOn ? "page" : undefined}
                >
                  {y.name}
                </a>
              ))}
            </Choices>
          ) : null}
          <section className="space-y-4" aria-labelledby="money-year">
            <h2 id="money-year" className="text-lg font-semibold">
              {flow.year?.name ?? t("years")}
            </h2>
            <MoneyPicture flow={flow} />
          </section>
          {flow.comment && flow.parts.length > 0 ? (
            <section
              className="max-w-prose space-y-1 rounded-lg border border-border p-4"
              aria-labelledby="money-comment"
            >
              <h2 id="money-comment" className="font-semibold">
                {t("comment")}
              </h2>
              <p className="break-words whitespace-pre-line" data-testid="money-comment">
                {flow.comment}
              </p>
            </section>
          ) : null}
          <AboutFigures
            flow={flow}
            {...(flow.year && flow.sharing !== "none" && (flow.divided || undivided)
              ? {
                  link: (
                    <TextLink
                      href={to(flow.year.startsOn, flow.divided)}
                      data-testid="money-undivided"
                    >
                      {t(flow.divided ? "showUndivided" : "showDivided")}
                    </TextLink>
                  ),
                }
              : {})}
          />
        </>
      )}
    </div>
  );
}
