// SPDX-License-Identifier: AGPL-3.0-only
// Training programmes that a leader gives (P3.38 part B): the group's, and
// for whoever the club lets write them, one's own to one person in it. How
// many have added a group's is said from five, and never who has not.
import { isUuid } from "@laganda/shared";
import { personLabel } from "@laganda/ui";
import { Choices, LinkButton, RowLink } from "@laganda/ui/links";
import { notFound } from "next/navigation";

import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { givenLabels, givenListHref } from "../../../../../components/given-programmes.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { programmeLabels } from "../../../../../components/programme-labels.ts";
import { resolveTimeZone } from "../../../../../server/context.ts";
import { getGivenProgrammes } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await programmeLabels()).t("givenProgrammes.title") };
}

export default async function GivenProgrammesPage({ params, searchParams }: Props) {
  const [{ groupId }, query, timeZone] = await Promise.all([
    params,
    searchParams,
    resolveTimeZone(),
  ]);
  const asked = query.to === "one";
  const cursor = typeof query.cursor === "string" && isUuid(query.cursor) ? query.cursor : null;
  const [{ t, author, dates }, toGroup, toOne] = await Promise.all([
    givenLabels(timeZone),
    getGivenProgrammes(groupId, "group", asked ? null : cursor),
    getGivenProgrammes(groupId, "one", asked ? cursor : null),
  ]);
  const one = toOne !== null && (asked || toGroup === null);
  const page = one ? toOne : toGroup;
  if (!page) notFound();
  const list = givenListHref(groupId, one);
  const base = givenListHref(groupId, false);
  return (
    <div className="max-w-3xl space-y-6">
      <div className="space-y-3">
        <PageHeading helpTopic="my-training.give">{t("givenProgrammes.title")}</PageHeading>
        {toGroup && toOne ? (
          <Choices aria-label={t("givenProgrammes.title")} data-testid="given-kinds">
            <a href={base} aria-current={one ? undefined : "page"}>
              {t("givenProgrammes.leader.toGroup")}
            </a>
            <a href={givenListHref(groupId, true)} aria-current={one ? "page" : undefined}>
              {t("givenProgrammes.leader.toOne")}
            </a>
          </Choices>
        ) : null}
        <div className="max-w-prose space-y-2 text-sm text-muted" data-testid="given-intro">
          {one ? (
            <>
              <p>{t("givenProgrammes.leader.oneIntro")}</p>
              <p>
                {t("givenProgrammes.leader.unanswered")} {t("givenProgrammes.leader.howLong")}
              </p>
            </>
          ) : (
            <>
              <p>{t("givenProgrammes.leader.groupIntro")}</p>
              <p>{t("givenProgrammes.leader.groupCount")}</p>
            </>
          )}
        </div>
      </div>
      {query.removed ? <Notice>{t("givenProgrammes.leader.takenBack")}</Notice> : null}
      {query.told ? <Notice>{t("givenProgrammes.report.sent")}</Notice> : null}
      <FormError code={query.error} />
      {page.canGive ? (
        <LinkButton
          look="primary"
          href={`${base}/new${one ? "?to=one" : ""}`}
          data-testid="given-new"
        >
          {t(one ? "givenProgrammes.leader.newOne" : "givenProgrammes.leader.newGroup")}
        </LinkButton>
      ) : one ? (
        <p data-testid="given-club-off">{t("givenProgrammes.leader.clubOff")}</p>
      ) : null}
      {page.items.length === 0 ? (
        <p className="text-muted" data-testid="given-none">
          {t("givenProgrammes.leader.none")}
        </p>
      ) : (
        <ul className="space-y-3" data-testid="given-programmes">
          {page.items.map((g) => (
            <li key={g.id} className="break-words" data-testid="given-programme">
              <RowLink href={`${base}/${g.id}`}>{g.title}</RowLink>
              <span className="block text-sm text-muted">
                {[
                  ...(g.person
                    ? [t("givenProgrammes.leader.forName", { name: personLabel(g.person) })]
                    : []),
                  t("trainingProgrammes.sessionCount", { count: g.sessions }),
                  ...(one ? [] : [author({ author: g.author })]),
                  ...dates(g),
                  ...(g.added === null
                    ? []
                    : [t("givenProgrammes.leader.addedCount", { count: g.added })]),
                ].join(" · ")}
              </span>
            </li>
          ))}
        </ul>
      )}
      {page.nextCursor ? (
        <LinkButton href={`${list}${one ? "&" : "?"}cursor=${page.nextCursor}`}>
          {t("givenProgrammes.more")}
        </LinkButton>
      ) : null}
    </div>
  );
}
