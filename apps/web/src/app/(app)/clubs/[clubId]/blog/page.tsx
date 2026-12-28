// SPDX-License-Identifier: AGPL-3.0-only
// The club's blog (P3.29 part B, ADR 0094): what is for the whole club, and
// from the sections and groups the viewer is in.
import { EmptyState } from "@laganda/ui";
import { LinkButton } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { BlogList } from "../../../../../components/blog.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getClubBlog, getClubPosts } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("posts.title") };
}

export default async function ClubBlogPage({ params, searchParams }: Props) {
  const [{ clubId }, query] = await Promise.all([params, searchParams]);
  const cursor = typeof query.cursor === "string" ? query.cursor : null;
  const [t, blog, publishes] = await Promise.all([
    getTranslations("posts"),
    getClubBlog(clubId, cursor),
    getClubPosts(clubId, "limit=1"),
  ]);
  return (
    <div className="max-w-3xl space-y-6">
      <div className="space-y-2">
        <PageHeading helpTopic="posts.write">{t("title")}</PageHeading>
        <p className="max-w-prose text-muted">{t("clubIntro")}</p>
      </div>
      {publishes ? (
        <LinkButton
          href={`/clubs/${clubId}/public-posts/new?reach=club`}
          look="primary"
          data-testid="blog-write"
        >
          {t("write")}
        </LinkButton>
      ) : null}
      {blog.items.length > 0 ? (
        <BlogList posts={blog.items} group={null} />
      ) : (
        <EmptyState title={t("none")} />
      )}
      {blog.nextCursor ? (
        <LinkButton href={`/clubs/${clubId}/blog?cursor=${blog.nextCursor}`}>
          {t("older")}
        </LinkButton>
      ) : null}
    </div>
  );
}
