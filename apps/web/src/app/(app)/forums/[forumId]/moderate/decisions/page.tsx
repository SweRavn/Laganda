// SPDX-License-Identifier: AGPL-3.0-only
// What has been decided in a forum one moderates (P3.42 part C1), and the
// objections: another moderator than the one who decided answers them.
import { Tabs } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { readsChat } from "../../../../../../components/forum-chat.tsx";
import { ForumDecisions, MoreOf } from "../../../../../../components/forum-queue.tsx";
import {
  BackToForum,
  moderatedForum,
  ModeratedHead,
} from "../../../../../../components/forums.tsx";
import { one } from "../../../../../../components/ops.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { getForumDecisions } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ forumId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("ops.forum.decisions.title") };
}

export default async function ForumDecisionsPage({ params, searchParams }: Props) {
  const [{ forumId }, query, t] = await Promise.all([params, searchParams, getTranslations()]);
  const all = one(query.all) === "1";
  const { forum, moderation } = await moderatedForum(forumId);
  const page = await getForumDecisions(forumId, !all, one(query.cursor) || null);
  const here = `/forums/${forum.id}/moderate/decisions`;
  return (
    <div className="max-w-2xl space-y-6" data-testid="forums-decisions">
      <BackToForum forum={forum} />
      <PageHeading helpTopic="forums.moderate">{t("ops.forum.decisions.title")}</PageHeading>
      <ModeratedHead forum={forum} moderation={moderation} part="decisions" query={query} />
      <Tabs
        label={t("ops.forum.decisions.title")}
        items={[
          {
            key: "objections",
            href: here,
            label: t("ops.forum.decisions.objections"),
            current: !all,
          },
          {
            key: "all",
            href: `${here}?all=1`,
            label: t("ops.forum.decisions.all"),
            current: all,
          },
        ]}
      />
      <ForumDecisions
        decisions={page.items}
        all={all}
        by={{ forumId: forum.id }}
        readsChat={readsChat(forum)}
      />
      <MoreOf base={here} query={all ? { all: "1" } : {}} cursor={page.nextCursor} />
    </div>
  );
}
