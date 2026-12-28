// SPDX-License-Identifier: AGPL-3.0-only
// A group's blog (P3.29 part B, ADR 0094): the posts there that are for the
// viewer. Opening the page marks them as seen; whoever may write starts here,
// and whoever publishes says whether the members may write.
import { EmptyState } from "@laganda/ui";
import { LinkButton, TextLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { BlogList } from "../../../../../components/blog.tsx";
import { FormError } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getGroup, getGroupBlog, markPostsSeen } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("posts.title") };
}

export default async function GroupBlogPage({ params, searchParams }: Props) {
  const [{ groupId }, query] = await Promise.all([params, searchParams]);
  const cursor = typeof query.cursor === "string" ? query.cursor : null;
  const [t, group, blog] = await Promise.all([
    getTranslations("posts"),
    getGroup(groupId),
    getGroupBlog(groupId, cursor),
  ]);
  if (blog.items.length > 0) await markPostsSeen(group.id);
  return (
    <div className="max-w-3xl space-y-6">
      <div className="space-y-2">
        <PageHeading helpTopic="posts.write">{t("title")}</PageHeading>
        <p className="max-w-prose text-muted">{t("groupIntro")}</p>
      </div>
      <FormError code={query.error} />
      {blog.canWrite ? (
        <div className="flex flex-wrap items-center gap-4">
          <LinkButton
            href={`/groups/${group.id}/public-posts/new?kind=blog&reach=group`}
            look="primary"
            data-testid="blog-write"
          >
            {t("write")}
          </LinkButton>
          <TextLink href={`/groups/${group.id}/public-posts`}>{t("mine")}</TextLink>
        </div>
      ) : null}
      {blog.items.length > 0 ? (
        <BlogList posts={blog.items} group={group.id} seenAt={blog.lastSeenAt} />
      ) : (
        <EmptyState title={t("none")} />
      )}
      {blog.nextCursor ? (
        <LinkButton href={`/groups/${group.id}/blog?cursor=${blog.nextCursor}`}>
          {t("older")}
        </LinkButton>
      ) : null}
      {blog.notify !== null ? (
        <Switch
          action="post-notices"
          groupId={group.id}
          on={blog.notify}
          title={t("notices.title")}
          labels={{ on: t("notices.on"), off: t("notices.off") }}
        />
      ) : null}
      {blog.memberPosts !== null ? (
        <Switch
          action="post-members"
          groupId={group.id}
          on={blog.memberPosts}
          title={t("settings.title")}
          intro={t("settings.intro")}
          labels={{ on: t("settings.on"), off: t("settings.off") }}
        />
      ) : null}
    </div>
  );
}

/** One choice, saved with one tap (ADR 0055). */
function Switch({
  action,
  groupId,
  on,
  title,
  intro,
  labels,
}: {
  action: string;
  groupId: string;
  on: boolean;
  title: string;
  intro?: string;
  labels: { on: string; off: string };
}) {
  return (
    <section aria-labelledby={action} className="space-y-2">
      <h2 id={action} className="text-lg font-semibold">
        {title}
      </h2>
      {intro ? <p className="max-w-prose text-sm text-muted">{intro}</p> : null}
      <ActionForm action={action} className="flex flex-wrap gap-2">
        <input type="hidden" name="groupId" value={groupId} />
        {([true, false] as const).map((value) => (
          <button
            key={String(value)}
            type="submit"
            name="on"
            value={String(value)}
            aria-pressed={on === value}
            className={on === value ? buttonClass : secondaryButtonClass}
            data-testid={`${action}-${value ? "on" : "off"}`}
          >
            {value ? labels.on : labels.off}
          </button>
        ))}
      </ActionForm>
    </section>
  );
}
