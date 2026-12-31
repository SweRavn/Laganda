// SPDX-License-Identifier: AGPL-3.0-only
// A question or a wish (P3.42 part B), in two steps that need no JavaScript:
// first what it is about, then the help pages and the threads that are like
// it, and only below them the rest of the form.
import { BackLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { ForumStopped } from "../../../../components/forum.tsx";
import { NewThread, newTitle } from "../../../../components/forum-form.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { getForum } from "../../../../server/data.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await getTranslations())("forum.new.title") };
}

export default async function NewForumThreadPage({ searchParams }: Props) {
  const [t, query, forum] = await Promise.all([getTranslations(), searchParams, getForum()]);
  return (
    <div className="max-w-2xl space-y-6">
      <BackLink href="/forum">{t("forum.title")}</BackLink>
      <PageHeading helpTopic="forum.home">{t(newTitle(query))}</PageHeading>
      {forum.stop ? (
        <ForumStopped forum={forum} />
      ) : (
        <NewThread forum={forum} kinds={["question", "wish"]} query={query} base="/forum/new" />
      )}
    </div>
  );
}
