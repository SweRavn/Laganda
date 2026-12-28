// SPDX-License-Identifier: AGPL-3.0-only
// The blog inside the club (P3.29, ADR 0094): the list of a group or the
// club, and a post's text with the names the viewer may see.
import { mentionedIds, type ReadPost, type ReadPostSummary, withNames } from "@laganda/shared";
import { formatDateTime, personLabel } from "@laganda/ui";
import { RowLink } from "@laganda/ui/links";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import { readByText } from "./post-reach.tsx";

/** "Matchreferat · Skrivet av Erik · 3 maj · För alla, på webbplatsen". */
export async function postFacts(post: ReadPostSummary | ReadPost): Promise<string> {
  const [t, tKinds, locale, timeZone] = await Promise.all([
    getTranslations("posts"),
    getTranslations("publicSite.kinds"),
    getLocale(),
    getTimeZone(),
  ]);
  return [
    ...(post.kind === "match_report" ? [tKinds("match_report")] : []),
    ...(post.author ? [t("by", { name: personLabel(post.author) })] : []),
    formatDateTime(post.publishedAt, { locale, timeZone, dateStyle: "medium" }),
    await readByText(post.reach, {
      group: post.group?.name ?? null,
      section: post.section?.name ?? null,
    }),
  ].join(" · ");
}

/** The text with names; whoever the viewer may not see is "någon". */
export async function readableBody(post: ReadPost): Promise<string> {
  const t = await getTranslations("posts");
  const ids = mentionedIds(post.body);
  const names = ids.map((id) => {
    const person = post.mentions.find((p) => p.id === id);
    return person ? personLabel(person) : null;
  });
  const body = post.body.replace(
    /@\{([0-9a-f-]{36})\}/gi,
    (_token, id: string) => `@{${ids.indexOf(id.toLowerCase())}}`,
  );
  return withNames(body, names, t("someone"));
}

export async function BlogList({
  posts,
  group,
  seenAt,
}: {
  posts: readonly ReadPostSummary[];
  /** The page is this group's: only posts from others say from whom. */
  group: string | null;
  /** When the viewer last looked; undefined: nothing is marked as new here. */
  seenAt?: string | null;
}) {
  const t = await getTranslations("posts");
  const rows = await Promise.all(posts.map(async (p) => ({ post: p, facts: await postFacts(p) })));
  return (
    <ul className="divide-y divide-border rounded-lg border border-border bg-raised px-4">
      {rows.map(({ post, facts }) => {
        const isNew = seenAt !== undefined && (seenAt === null || seenAt < post.publishedAt);
        return (
          <li key={post.id} className="flex gap-4 py-4" data-testid="blog-post">
            <div className="min-w-0 flex-1 space-y-1">
              <h2 className="text-lg font-semibold break-words">
                <RowLink href={`/posts/${post.id}`}>{post.title}</RowLink>
              </h2>
              <p className="text-sm break-words text-muted">
                {isNew ? (
                  <span className="font-semibold text-fg" data-testid="blog-new">
                    {t("new")}
                    {" · "}
                  </span>
                ) : null}
                {post.group && post.group.id !== group ? `${post.group.name} · ` : ""}
                {facts}
              </p>
            </div>
            {post.picture ? (
              // The post itself has the picture with its description.
              <img
                src={post.picture.url}
                alt=""
                width={post.picture.width}
                height={post.picture.height}
                loading="lazy"
                className="h-20 w-28 shrink-0 rounded-md object-cover"
              />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
