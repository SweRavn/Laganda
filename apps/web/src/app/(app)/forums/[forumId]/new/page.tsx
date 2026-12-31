// SPDX-License-Identifier: AGPL-3.0-only
// A question or a conversation in one forum (P3.42 part C1), in the same two
// steps as in the forum about the product.
import { getTranslations } from "next-intl/server";

import { ForumStopped } from "../../../../../components/forum.tsx";
import { NewThread, newTitle } from "../../../../../components/forum-form.tsx";
import { BackToForum } from "../../../../../components/forums.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getSubjectForum } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ forumId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("forum.new.title") };
}

export default async function NewSubjectThreadPage({ params, searchParams }: Props) {
  const [{ forumId }, query, t] = await Promise.all([params, searchParams, getTranslations()]);
  const forum = await getSubjectForum(forumId);
  return (
    <div className="max-w-2xl space-y-6">
      <BackToForum forum={forum} />
      <PageHeading helpTopic="forums.one">{t(newTitle(query))}</PageHeading>
      {forum.stop ? (
        <ForumStopped forum={forum} />
      ) : (
        <NewThread
          forum={forum}
          kinds={["question", "conversation"]}
          query={query}
          base={`/forums/${forum.id}/new`}
        />
      )}
    </div>
  );
}
