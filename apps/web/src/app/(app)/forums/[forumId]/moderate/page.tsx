// SPDX-License-Identifier: AGPL-3.0-only
// What waits in a forum one moderates (P3.42 part C1): those who ask to be
// let in, and what has been reported, a child at risk always first. Who
// reported is not in the answer; nothing about oneself is either.
import { LinkButton } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { readsChat } from "../../../../../components/forum-chat.tsx";
import { ForumReports, MoreOf } from "../../../../../components/forum-queue.tsx";
import {
  BackToForum,
  memberName,
  moderatedForum,
  ModeratedHead,
} from "../../../../../components/forums.tsx";
import { one, opsFormats } from "../../../../../components/ops.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getForumReports, getForumRequests } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ forumId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("forums.moderate.title") };
}

async function Requests({ forumId, cursor }: { forumId: string; cursor: string | null }) {
  const [t, format, page] = await Promise.all([
    getTranslations(),
    opsFormats(),
    getForumRequests(forumId, cursor),
  ]);
  if (page.items.length === 0) return null;
  return (
    <section aria-labelledby="requests" className="space-y-2">
      <h2 id="requests" className="text-lg font-semibold">
        {t("forums.moderate.requests")}
      </h2>
      <ul className="divide-y divide-border" data-testid="forums-requests">
        {page.items.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
            <span className="min-w-0 break-words">
              {memberName(t, r.person)}
              <span className="block text-sm text-muted">{format.day(r.at)}</span>
            </span>
            <ActionForm action="forums-answer-request" className="flex flex-wrap gap-2">
              <input type="hidden" name="forumId" value={forumId} />
              <input type="hidden" name="requestId" value={r.id} />
              <button type="submit" name="letIn" value="1" className={buttonClass}>
                {t("forums.moderate.letIn")}
              </button>
              <button type="submit" name="letIn" value="0" className={secondaryButtonClass}>
                {t("forums.moderate.refuse")}
              </button>
            </ActionForm>
          </li>
        ))}
      </ul>
      {page.nextCursor ? (
        <LinkButton href={`/forums/${forumId}/moderate?requests=${page.nextCursor}`}>
          {t("ops.more")}
        </LinkButton>
      ) : null}
    </section>
  );
}

export default async function ModerateForumPage({ params, searchParams }: Props) {
  const [{ forumId }, query, t] = await Promise.all([params, searchParams, getTranslations()]);
  const closed = one(query.closed) === "1";
  const { forum, moderation } = await moderatedForum(forumId);
  const reports = await getForumReports(forumId, closed, one(query.cursor) || null);
  const here = `/forums/${forum.id}/moderate`;
  return (
    <div className="max-w-2xl space-y-6" data-testid="forums-moderate-page">
      <BackToForum forum={forum} />
      <PageHeading helpTopic="forums.moderate">{t("forums.moderate.title")}</PageHeading>
      <ModeratedHead forum={forum} moderation={moderation} part="waiting" query={query} />
      {closed ? null : <Requests forumId={forum.id} cursor={one(query.requests) || null} />}
      <section aria-labelledby="reports" className="space-y-3">
        <h2 id="reports" className="text-lg font-semibold">
          {t(closed ? "forums.moderate.closedReports" : "forums.moderate.reports")}
        </h2>
        {closed ? null : (
          <p className="max-w-prose text-sm text-muted">{t("forums.moderate.reportsText")}</p>
        )}
        <ForumReports
          reports={reports.items}
          closed={closed}
          by={{ forumId: forum.id }}
          readsChat={readsChat(forum)}
        />
        <div className="flex flex-wrap gap-2">
          <MoreOf base={here} query={closed ? { closed: "1" } : {}} cursor={reports.nextCursor} />
          <LinkButton href={closed ? here : `${here}?closed=1`}>
            {t(closed ? "forums.moderate.reports" : "forums.moderate.closedReports")}
          </LinkButton>
        </div>
      </section>
    </div>
  );
}
