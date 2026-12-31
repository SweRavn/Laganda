// SPDX-License-Identifier: AGPL-3.0-only
// "Flytta matchen" (P3.42 part D, ADR 0104), for those who plan the match:
// ask other teams for a new time, or the request there is with each team's
// answers. Links for teams outside are shown once, from a short-lived cookie.
import type { InTheWay } from "@laganda/shared";
import { LinkButton } from "@laganda/ui/links";
import { cookies } from "next/headers";
import { getTranslations } from "next-intl/server";

import { FormError, Notice } from "../../../../../components/form-error.tsx";
import {
  askedTimes,
  MatchMoveAsk,
  MatchMoveRequest,
} from "../../../../../components/match-moves.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { MATCH_MOVE_LINKS_COOKIE } from "../../../../../server/cookies.ts";
import {
  checkMatchMoveTimes,
  formDraft,
  getActivity,
  getMatchMove,
  getMatchMoveTeams,
} from "../../../../../server/data.ts";
import { ASK_FORM, fieldsOfDraft, linksOf } from "../../../../../server/match-move-form.ts";

type Props = {
  params: Promise<{ activityId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("matchMoves.title") };
}

export default async function MatchMovePage({ params, searchParams }: Props) {
  const [{ activityId }, query, t, tAll, jar] = await Promise.all([
    params,
    searchParams,
    getTranslations("matchMoves"),
    getTranslations(),
    cookies(),
  ]);
  const [activity, status] = await Promise.all([getActivity(activityId), getMatchMove(activityId)]);
  const { move, canAsk, obstacle } = status;
  const fields = fieldsOfDraft(canAsk ? await formDraft(ASK_FORM, query) : null);
  const asked = canAsk ? askedTimes(fields, activity.timeZone) : [];
  const [hits, check] = await Promise.all([
    canAsk && query.draft && fields.get("do") === "search" && fields.get("q").length >= 2
      ? getMatchMoveTeams(activityId, fields.get("q"))
      : null,
    asked.length > 0
      ? checkMatchMoveTimes(
          activityId,
          asked.map(({ startsAt }) => ({ startsAt })),
        )
      : null,
  ]);
  const inTheWay = new Map<number, readonly InTheWay[]>(
    check?.ok ? asked.map(({ row }, i) => [row, check.value.items[i]?.inTheWay ?? []]) : [],
  );
  return (
    <div className="max-w-3xl space-y-6" data-testid="move-page">
      <div className="space-y-2">
        <PageHeading helpTopic="activities.move">{t("title")}</PageHeading>
        <p className="text-muted">{t("intro")}</p>
        <FormError code={query.error} />
        {query.updated ? <Notice>{tAll("forms.done")}</Notice> : null}
      </div>
      {move ? (
        <MatchMoveRequest
          activity={activity}
          move={move}
          applyIn={status.applyIn}
          links={query.created ? linksOf(jar.get(MATCH_MOVE_LINKS_COOKIE)?.value) : {}}
        />
      ) : null}
      {canAsk ? (
        <section aria-labelledby="move-ask" className="space-y-4">
          <h2 id="move-ask" className="text-xl font-semibold">
            {t(move ? "ask.again" : "ask.title")}
          </h2>
          <MatchMoveAsk activity={activity} fields={fields} hits={hits} inTheWay={inTheWay} />
        </section>
      ) : obstacle && obstacle !== "open_request" ? (
        <div className="space-y-2" data-testid="move-obstacle" data-obstacle={obstacle}>
          <p>{t(`obstacles.${obstacle}`)}</p>
          <LinkButton href={`/activities/${activityId}`}>{t("asked.openMatch")}</LinkButton>
        </div>
      ) : null}
    </div>
  );
}
