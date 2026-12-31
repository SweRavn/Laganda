// SPDX-License-Identifier: AGPL-3.0-only
// A question or a wish in the forum about the product (P3.42 part B).
import { useTranslations } from "use-intl";

import { useForum } from "../../../api/forum.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import { ForumStopped } from "../../../components/forum.tsx";
import { WriteThread } from "../../../components/forum-write.tsx";
import { Loading, Screen } from "../../../components/ui.tsx";
import NotFound from "../../+not-found.tsx";

export default function NewForumThreadScreen() {
  const loading = useTranslations("common")("loading");
  const own = useForum();
  if (own.data === null) return <NotFound />;
  if (!own.data) {
    return own.isError ? (
      <Screen>
        <ErrorView error={own.error} onRetry={() => void own.refetch()} />
      </Screen>
    ) : (
      <Loading label={loading} />
    );
  }
  return own.data.stop ? (
    <Screen>
      <ForumStopped forum={own.data} />
    </Screen>
  ) : (
    <WriteThread forum={own.data} kinds={["question", "wish"]} draftKey="new" />
  );
}
