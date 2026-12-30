// SPDX-License-Identifier: AGPL-3.0-only
// What those who moderate the forum have decided (P3.42 part B), and the
// objections: somebody else than the one who decided answers them.
import { FORUM_REASON_MAX } from "@laganda/shared";
import { LinkButton, Tabs } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  inputClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { authorOf, ForumText } from "../../../../../components/forum.tsx";
import { one, opsFormats, type OpsPageProps } from "../../../../../components/ops.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { PlainText } from "../../../../../components/support.tsx";
import { getOpsForumDecisions } from "../../../../../server/data.ts";

const DONE = ["shown", "shutOut", "ended", "answered"] as const;

export async function generateMetadata() {
  return { title: (await getTranslations())("ops.forum.decisions.title") };
}

export default async function OpsForumDecisionsPage({ searchParams }: OpsPageProps) {
  const query = await searchParams;
  const all = one(query.all) === "1";
  const [t, format, page] = await Promise.all([
    getTranslations(),
    opsFormats(),
    getOpsForumDecisions(!all, one(query.cursor) || null),
  ]);
  if (!page) forbidden();
  const done = DONE.find((d) => d === query.done);
  return (
    <div className="space-y-6" data-testid="ops-forum-decisions">
      <PageHeading helpTopic="ops.forum">{t("ops.forum.decisions.title")}</PageHeading>
      <FormError code={query.error} />
      {done ? <Notice>{t(`ops.forum.done.${done}`)}</Notice> : null}
      <Tabs
        label={t("ops.forum.decisions.title")}
        items={[
          {
            key: "objections",
            href: "/ops/forum/decisions",
            label: t("ops.forum.decisions.objections"),
            current: !all,
          },
          {
            key: "all",
            href: "/ops/forum/decisions?all=1",
            label: t("ops.forum.decisions.all"),
            current: all,
          },
        ]}
      />
      {page.items.length === 0 ? (
        <p className="text-muted">
          {t(all ? "ops.forum.decisions.empty" : "ops.forum.decisions.emptyObjections")}
        </p>
      ) : (
        <ul className="space-y-4">
          {page.items.map((d) => (
            <li
              key={d.id}
              className="space-y-3 rounded-lg border border-border p-4"
              data-testid="ops-forum-decision"
              data-kind={d.kind}
            >
              <p>
                <span className="font-semibold">{t(`ops.forum.decisions.${d.kind}`)}</span>
                <span className="text-sm text-muted">
                  {[
                    "",
                    ...(d.author
                      ? [authorOf(t, { author: d.author, official: false, mine: false })]
                      : []),
                    t(`forum.grounds.${d.ground}`),
                    format.time(d.at),
                    ...(d.ended
                      ? [t("forum.decision.ended")]
                      : d.until
                        ? [t("forum.decision.until", { date: format.day(d.until) })]
                        : []),
                  ].join(" · ")}
                </span>
              </p>
              {d.reason ? (
                <div className="max-w-prose">
                  <p className="text-sm font-medium">{t("ops.forum.decisions.reason")}</p>
                  <PlainText>{d.reason}</PlainText>
                </div>
              ) : null}
              {d.post ? (
                <div className="rounded-md bg-raised p-3">
                  <ForumText post={d.post} />
                </div>
              ) : null}
              {d.objection ? (
                <div className="max-w-prose">
                  <p className="text-sm font-medium">{t("ops.forum.decisions.objection")}</p>
                  <PlainText>{d.objection}</PlainText>
                </div>
              ) : null}
              {d.answer ? (
                <div className="max-w-prose">
                  <p className="text-sm font-medium">{t("ops.forum.decisions.answer")}</p>
                  <PlainText>{d.answer}</PlainText>
                </div>
              ) : d.objection && !d.ended ? (
                d.mine ? (
                  <p className="text-sm text-muted">{t("ops.forum.decisions.yours")}</p>
                ) : (
                  <ActionForm
                    action="ops-forum-objection"
                    className="max-w-prose space-y-3"
                    testId="ops-forum-objection"
                  >
                    <input type="hidden" name="decisionId" value={d.id} />
                    <label className="block space-y-1">
                      <span className="block text-sm font-medium">
                        {t("ops.forum.decisions.answer")}
                      </span>
                      <textarea
                        name="answer"
                        required
                        rows={3}
                        maxLength={FORUM_REASON_MAX}
                        className={inputClass}
                      />
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {(["stands", "undone"] as const).map((outcome) => (
                        <button
                          key={outcome}
                          type="submit"
                          name="outcome"
                          value={outcome}
                          className={secondaryButtonClass}
                        >
                          {t(`ops.forum.decisions.${outcome}`)}
                        </button>
                      ))}
                    </div>
                  </ActionForm>
                )
              ) : null}
              {/* While somebody objects, the answer decides. */}
              {d.ended || (d.objection && !d.answer) ? null : d.kind === "shut_out" ? (
                <ActionForm action="ops-forum-end">
                  <input type="hidden" name="decisionId" value={d.id} />
                  <button type="submit" className={secondaryButtonClass}>
                    {t("ops.forum.decisions.end")}
                  </button>
                </ActionForm>
              ) : d.postId ? (
                <ActionForm action="ops-forum-show">
                  <input type="hidden" name="postId" value={d.postId} />
                  <button type="submit" className={secondaryButtonClass}>
                    {t("ops.forum.show")}
                  </button>
                </ActionForm>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {page.nextCursor ? (
        <LinkButton
          href={`/ops/forum/decisions?${new URLSearchParams({
            ...(all ? { all: "1" } : {}),
            cursor: page.nextCursor,
          })}`}
        >
          {t("ops.more")}
        </LinkButton>
      ) : null}
    </div>
  );
}
