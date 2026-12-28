// SPDX-License-Identifier: AGPL-3.0-only
// The club's blog (P3.29 part D, ADR 0094): what is for the whole club or
// everyone, and from the sections and groups the reader is in.
import { useTranslations } from "use-intl";

import { useClubBlog } from "../../../../api/group-blog.ts";
import { BlogList } from "../../../../components/blog.tsx";
import { DataAge } from "../../../../components/data-age.tsx";
import { useIdParam } from "../../../../components/route-id.ts";
import { Muted, Screen } from "../../../../components/ui.tsx";
import NotFound from "../../../+not-found.tsx";

export default function ClubBlogScreen() {
  const clubId = useIdParam("clubId");
  return clubId ? <ClubBlog clubId={clubId} /> : <NotFound />;
}

function ClubBlog({ clubId }: { clubId: string }) {
  const t = useTranslations("posts");
  const blog = useClubBlog(clubId);
  return (
    <Screen
      testID="club-blog"
      refreshing={blog.isRefetching && !blog.isFetchingNextPage}
      onRefresh={() => void blog.refetch()}
    >
      <Muted>{t("clubIntro")}</Muted>
      <DataAge updatedAt={blog.dataUpdatedAt} />
      <BlogList blog={blog} group={null} />
    </Screen>
  );
}
