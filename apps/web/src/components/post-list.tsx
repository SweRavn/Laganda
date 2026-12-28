// SPDX-License-Identifier: AGPL-3.0-only
// The posts of a team or the club, for those who write and publish them.
import { enumKey } from "@laganda/i18n";
import type { Post } from "@laganda/shared";
import { formatDateTime, personLabel } from "@laganda/ui";
import { RowLink } from "@laganda/ui/links";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import { readByText } from "./post-reach.tsx";

export async function PostRows({
  posts,
  group,
  testId,
}: {
  posts: readonly Post[];
  /** Say which team each is from (the club's list). */
  group: boolean;
  testId: string;
}) {
  const [t, locale, timeZone] = await Promise.all([getTranslations(), getLocale(), getTimeZone()]);
  const when = (iso: string) => formatDateTime(iso, { locale, timeZone, dateStyle: "medium" });
  // Who reads it, where that is not everybody (P3.29).
  const readBy = new Map(
    await Promise.all(
      posts.map(
        async (p) =>
          [
            p.id,
            p.reach === "public"
              ? null
              : await readByText(p.reach, {
                  group: p.group?.name ?? null,
                  section: p.section?.name ?? null,
                }),
          ] as const,
      ),
    ),
  );
  return (
    <ul
      className="divide-y divide-border rounded-lg border border-border bg-raised px-4"
      data-testid={testId}
    >
      {posts.map((post) => {
        const status = post.pending?.status ?? post.status;
        return (
          <li key={post.id} className="space-y-1 py-3" data-status={post.status}>
            <RowLink href={`/public-posts/${post.id}`} className="break-words">
              {post.pending?.title ?? post.title}
            </RowLink>
            <p className="text-sm text-muted">
              {[
                ...(group && post.group ? [post.group.name] : []),
                t(enumKey("publicSite.kinds", post.kind)),
                t(enumKey("publicPosts.statuses", status)),
                readBy.get(post.id),
                ...(post.publishedAt ? [when(post.publishedAt)] : []),
                ...(post.author ? [personLabel(post.author)] : []),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            {post.reports.length > 0 ? (
              <p className="text-sm font-medium">
                {t("publicPosts.reportedCount", { count: post.reports.length })}
              </p>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
