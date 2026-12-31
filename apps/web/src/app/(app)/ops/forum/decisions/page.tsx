// SPDX-License-Identifier: AGPL-3.0-only
// What those who moderate the forum have decided (P3.42 part B), and the
// objections: somebody else than the one who decided answers them.
import { Tabs } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { ForumDecisions, MoreOf } from "../../../../../components/forum-queue.tsx";
import { one, type OpsPageProps } from "../../../../../components/ops.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getOpsForumDecisions } from "../../../../../server/data.ts";

const DONE = ["shown", "shutOut", "ended", "answered"] as const;

export async function generateMetadata() {
  return { title: (await getTranslations())("ops.forum.decisions.title") };
}

export default async function OpsForumDecisionsPage({ searchParams }: OpsPageProps) {
  const query = await searchParams;
  const all = one(query.all) === "1";
  const [t, page] = await Promise.all([
    getTranslations(),
    getOpsForumDecisions(!all, one(query.cursor) || null),
  ]);
  if (!page) forbidden();
  const done = DONE.find((d) => d === query.done);
  return (
    <div className="space-y-6" data-testid="ops-forum-decisions">
      <PageHeading helpTopic="ops.forum">{t("ops.forum.decisions.title")}</PageHeading>
      <FormError code={query.error} />
      {done ? <Notice>{t(`ops.forum.done.${done}`)}</Notice> : null}
      <Tabs
        label={t("ops.forum.decisions.title")}
        items={[
          {
            key: "objections",
            href: "/ops/forum/decisions",
            label: t("ops.forum.decisions.objections"),
            current: !all,
          },
          {
            key: "all",
            href: "/ops/forum/decisions?all=1",
            label: t("ops.forum.decisions.all"),
            current: all,
          },
        ]}
      />
      <ForumDecisions decisions={page.items} all={all} by="operator" />
      <MoreOf
        base="/ops/forum/decisions"
        query={all ? { all: "1" } : {}}
        cursor={page.nextCursor}
      />
    </div>
  );
}
