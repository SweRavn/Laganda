// SPDX-License-Identifier: AGPL-3.0-only
// "Matchreferat" beside the score and on the match's page (P3.11 part C):
// from the match's start until seven days after it, for those who may write
// one where the team shows them. It opens the report that is there, on the
// phone or on the server, rather than a second one.
import { router } from "expo-router";
import { useTranslations } from "use-intl";

import { messageId } from "../api/chat-ids.ts";
import { useGroupPosts, useLocalPosts, usePublicPages } from "../api/public-posts.ts";
import { useActivity } from "../api/queries.ts";
import { reportOffered } from "./post-logic.ts";
import { editHref, postHref } from "./post-status.tsx";
import { Button } from "./ui.tsx";

export function MatchReportButton({ activityId }: { activityId: string }) {
  const activity = useActivity(activityId).data;
  const offered = activity ? reportOffered(activity, Date.now()) : false;
  const on = usePublicPages(offered ? activity?.clubId : undefined);
  if (!offered || !on) return null;
  // A match is one team's; a friendly between two of the club's has two.
  return (
    <OfTeam
      activityId={activityId}
      groupIds={(activity?.groups ?? []).slice(0, 2).map((g) => g.id)}
    />
  );
}

function OfTeam({ activityId, groupIds }: { activityId: string; groupIds: readonly string[] }) {
  const t = useTranslations("publicPosts.app");
  const [groupId, ...others] = groupIds;
  const posts = useGroupPosts(groupId);
  const local = useLocalPosts(groupId);
  if (!groupId) return null;
  const pages = posts.data?.pages ?? [];
  const about = (p: { kind: string; activityId: string | null }) =>
    p.kind === "match_report" && p.activityId === activityId;
  const unsent = local.posts.find(about);
  const sent = pages.flatMap((p) => p.items).find((p) => about(p) && p.status !== "withdrawn");
  if (!unsent && !sent && !pages[0]?.kinds.includes("match_report")) {
    return posts.data || posts.isError ? (
      <OfTeam activityId={activityId} groupIds={others} />
    ) : null;
  }
  const open = () =>
    router.push(
      unsent
        ? editHref(groupId, unsent)
        : sent
          ? postHref(sent.id)
          : editHref(groupId, { id: messageId(), kind: "match_report", activityId }),
    );
  return <Button kind="secondary" label={t("report")} onPress={open} testID="match-report" />;
}
