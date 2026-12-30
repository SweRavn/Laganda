// SPDX-License-Identifier: AGPL-3.0-only
// What has been reported in the forum (P3.42 part B), a child at risk always
// first. Who reported is not in the answer; nothing about oneself is either.
import { GoLink, LinkButton, Tabs } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ActionForm, secondaryButtonClass } from "../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { authorOf, ForumText, ModeratePost } from "../../../../components/forum.tsx";
import { one, opsFormats, type OpsPageProps } from "../../../../components/ops.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { PlainText } from "../../../../components/support.tsx";
import { getOpsForumReports } from "../../../../server/data.ts";

const DONE = ["hidden", "kept"] as const;

export async function generateMetadata() {
  return { title: (await getTranslations())("ops.forum.title") };
}

export default async function OpsForumPage({ searchParams }: OpsPageProps) {
  const query = await searchParams;
  const closed = one(query.closed) === "1";
  const [t, format, page] = await Promise.all([
    getTranslations(),
    opsFormats(),
    getOpsForumReports(closed, one(query.cursor) || null),
  ]);
  if (!page) forbidden();
  const done = DONE.find((d) => d === query.done);
  return (
    <div className="space-y-6" data-testid="ops-forum">
      <PageHeading helpTopic="ops.forum">{t("ops.forum.title")}</PageHeading>
      <p className="max-w-prose text-muted">{t("ops.forum.intro")}</p>
      <FormError code={query.error} />
      {done ? <Notice>{t(`ops.forum.done.${done}`)}</Notice> : null}
      <Tabs
        label={t("ops.forum.title")}
        items={[
          {
            key: "open",
            href: "/ops/forum",
            label: t("ops.forum.reports.open"),
            current: !closed,
          },
          {
            key: "closed",
            href: "/ops/forum?closed=1",
            label: t("ops.forum.reports.closed"),
            current: closed,
          },
        ]}
      />
      {page.items.length === 0 ? (
        <p className="text-muted">
          {t(closed ? "ops.forum.reports.emptyClosed" : "ops.forum.reports.empty")}
        </p>
      ) : (
        <ul className="space-y-4">
          {page.items.map((r) => (
            <li
              key={r.id}
              className="space-y-3 rounded-lg border border-border p-4"
              data-testid="ops-forum-report"
              data-ground={r.ground}
            >
              <p>
                <span className="font-semibold">{t(`forum.grounds.${r.ground}`)}</span>
                <span className="text-sm text-muted">
                  {[
                    "",
                    ...(r.urgent && !closed ? [t("ops.forum.reports.urgent")] : []),
                    format.time(r.at),
                    ...(r.outcome ? [t(`ops.forum.outcomes.${r.outcome}`)] : []),
                  ].join(" · ")}
                </span>
              </p>
              {r.body ? (
                <div className="max-w-prose">
                  <p className="text-sm font-medium">{t("ops.forum.reports.said")}</p>
                  <PlainText>{r.body}</PlainText>
                </div>
              ) : null}
              {r.post ? (
                <div className="space-y-2 rounded-md bg-raised p-3">
                  <p className="break-words text-sm text-muted">
                    {authorOf(t, r.post)} · {format.time(r.post.at)}
                  </p>
                  <ForumText post={r.post} />
                  <GoLink href={`/forum/${r.post.threadId}`}>
                    {t("ops.forum.reports.in", {
                      title: r.post.threadTitle ?? t("forum.noTitle"),
                    })}
                  </GoLink>
                </div>
              ) : (
                <p className="text-muted">{t("ops.forum.reports.gone")}</p>
              )}
              {closed ? null : (
                <div className="space-y-2">
                  {r.post ? <ModeratePost post={r.post} ground={r.ground} /> : null}
                  <ActionForm action="ops-forum-close" testId="ops-forum-close">
                    <input type="hidden" name="reportId" value={r.id} />
                    <button type="submit" className={secondaryButtonClass}>
                      {t("ops.forum.reports.keep")}
                    </button>
                  </ActionForm>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {page.nextCursor ? (
        <LinkButton
          href={`/ops/forum?${new URLSearchParams({
            ...(closed ? { closed: "1" } : {}),
            cursor: page.nextCursor,
          })}`}
        >
          {t("ops.more")}
        </LinkButton>
      ) : null}
    </div>
  );
}
