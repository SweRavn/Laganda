// SPDX-License-Identifier: AGPL-3.0-only
// Answers that helped and that nobody has looked through for a year (P3.42
// part B): they are kept for as long as they are right.
import { LinkButton, TextLink } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ActionForm, secondaryButtonClass } from "../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { ForumText } from "../../../../../components/forum.tsx";
import { one, opsFormats, type OpsPageProps } from "../../../../../components/ops.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getOpsForumAnswers } from "../../../../../server/data.ts";

export async function generateMetadata() {
  return { title: (await getTranslations())("ops.forum.answers.title") };
}

export default async function OpsForumAnswersPage({ searchParams }: OpsPageProps) {
  const query = await searchParams;
  const [t, format, page] = await Promise.all([
    getTranslations(),
    opsFormats(),
    getOpsForumAnswers(one(query.cursor) || null),
  ]);
  if (!page) forbidden();
  return (
    <div className="space-y-6" data-testid="ops-forum-answers">
      <PageHeading helpTopic="ops.forum">{t("ops.forum.answers.title")}</PageHeading>
      <p className="max-w-prose text-muted">{t("ops.forum.answers.intro")}</p>
      <FormError code={query.error} />
      {query.done === "looked" ? <Notice>{t("ops.forum.done.looked")}</Notice> : null}
      {page.items.length === 0 ? (
        <p className="text-muted">{t("ops.forum.answers.empty")}</p>
      ) : (
        <ul className="space-y-4">
          {page.items.map((a) => (
            <li key={a.threadId} className="space-y-3 rounded-lg border border-border p-4">
              <p className="break-words">
                <TextLink href={`/forum/${a.threadId}`}>{a.title ?? t("forum.noTitle")}</TextLink>
                <span className="text-sm text-muted">
                  {" "}
                  · {format.day(a.lookedAt ?? a.helpedAt)}
                </span>
              </p>
              <ForumText post={a.post} />
              <ActionForm action="ops-forum-look" className="flex flex-wrap gap-2">
                <input type="hidden" name="threadId" value={a.threadId} />
                {(["right", "outdated"] as const).map((outcome) => (
                  <button
                    key={outcome}
                    type="submit"
                    name="outcome"
                    value={outcome}
                    className={secondaryButtonClass}
                  >
                    {t(`ops.forum.answers.${outcome}`)}
                  </button>
                ))}
              </ActionForm>
            </li>
          ))}
        </ul>
      )}
      {page.nextCursor ? (
        <LinkButton href={`/ops/forum/answers?cursor=${page.nextCursor}`}>
          {t("ops.more")}
        </LinkButton>
      ) : null}
    </div>
  );
}
