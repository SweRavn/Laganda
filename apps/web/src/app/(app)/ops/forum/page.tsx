// SPDX-License-Identifier: AGPL-3.0-only
// What has been reported in the forum (P3.42 part B), a child at risk always
// first. Who reported is not in the answer; nothing about oneself is either.
import { Tabs } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { FormError, Notice } from "../../../../components/form-error.tsx";
import { ForumReports, MoreOf } from "../../../../components/forum-queue.tsx";
import { one, type OpsPageProps } from "../../../../components/ops.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { getOpsForumReports } from "../../../../server/data.ts";

const DONE = ["hidden", "kept"] as const;

export async function generateMetadata() {
  return { title: (await getTranslations())("ops.forum.title") };
}

export default async function OpsForumPage({ searchParams }: OpsPageProps) {
  const query = await searchParams;
  const closed = one(query.closed) === "1";
  const [t, page] = await Promise.all([
    getTranslations(),
    getOpsForumReports(closed, one(query.cursor) || null),
  ]);
  if (!page) forbidden();
  const done = DONE.find((d) => d === query.done);
  return (
    <div className="space-y-6" data-testid="ops-forum">
      <PageHeading helpTopic="ops.forum">{t("ops.forum.title")}</PageHeading>
      <p className="max-w-prose text-muted">{t("ops.forum.intro")}</p>
      <FormError code={query.error} />
      {done ? <Notice>{t(`ops.forum.done.${done}`)}</Notice> : null}
      <Tabs
        label={t("ops.forum.title")}
        items={[
          {
            key: "open",
            href: "/ops/forum",
            label: t("ops.forum.reports.open"),
            current: !closed,
          },
          {
            key: "closed",
            href: "/ops/forum?closed=1",
            label: t("ops.forum.reports.closed"),
            current: closed,
          },
        ]}
      />
      <ForumReports reports={page.items} closed={closed} by="operator" />
      <MoreOf base="/ops/forum" query={closed ? { closed: "1" } : {}} cursor={page.nextCursor} />
    </div>
  );
}
