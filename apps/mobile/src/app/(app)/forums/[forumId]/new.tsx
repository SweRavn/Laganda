// SPDX-License-Identifier: AGPL-3.0-only
// A question or a conversation in a forum on another subject (P3.42 part C1).
import { FORUM_SUBJECT_THREAD_KINDS } from "@laganda/shared";
import { useTranslations } from "use-intl";

import { useSubjectForum } from "../../../../api/forums.ts";
import { ErrorView } from "../../../../components/error-view.tsx";
import { ForumStopped } from "../../../../components/forum.tsx";
import { WriteThread } from "../../../../components/forum-write.tsx";
import { useIdParam } from "../../../../components/route-id.ts";
import { Loading, Screen } from "../../../../components/ui.tsx";
import NotFound from "../../../+not-found.tsx";

export default function NewSubjectThreadScreen() {
  const forumId = useIdParam("forumId");
  return forumId ? <New forumId={forumId} /> : <NotFound />;
}

function New({ forumId }: { forumId: string }) {
  const loading = useTranslations("common")("loading");
  const query = useSubjectForum(forumId);
  const forum = query.data;
  if (!forum) {
    if (query.isError) {
      return (
        <Screen>
          <ErrorView error={query.error} onRetry={() => void query.refetch()} />
        </Screen>
      );
    }
    return forum === null && !query.isFetching ? <NotFound /> : <Loading label={loading} />;
  }
  // Where one does not read there is nothing to write in either.
  if (!forum.reads) return <NotFound />;
  return forum.stop ? (
    <Screen>
      <ForumStopped forum={forum} />
    </Screen>
  ) : (
    <WriteThread forum={forum} kinds={FORUM_SUBJECT_THREAD_KINDS} draftKey={`new:${forumId}`} />
  );
}
