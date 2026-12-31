// SPDX-License-Identifier: AGPL-3.0-only
// What has been reported in a forum and what has been decided there (P3.42),
// as the operators read it for all of them and the moderators for their own.
import {
  FORUM_REASON_MAX,
  type OpsForumDecision,
  type OpsForumReport,
  type OpsForumReportPage,
} from "@laganda/shared";
import { GoLink, LinkButton } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { ActionForm, inputClass, secondaryButtonClass } from "./action-form.tsx";
import { authorOf, ForumText, ModeratePost, type Moderates } from "./forum.tsx";
import { chatAt, InChat } from "./forum-chat.tsx";
import { opsFormats } from "./ops.tsx";
import { PlainText } from "./support.tsx";

type By = NonNullable<Moderates>;

/** The forum's ID, which every form of its own moderators sends. */
const InForum = ({ by }: { by: By }) =>
  by === "operator" ? null : <input type="hidden" name="forumId" value={by.forumId} />;

/** Which forum it is in, for whoever has several: the one about the product has no name. */
async function WhichForum({ forum }: { forum: OpsForumReport["forum"] }) {
  const t = await getTranslations("ops.forum.subjects");
  if (!forum?.name) return null;
  return (
    <p className="text-sm" data-testid="ops-forum-which">
      <GoLink href={`/ops/forum/subjects?${new URLSearchParams({ q: forum.name })}`}>
        {t("in", { forum: forum.name })}
      </GoLink>
    </p>
  );
}

export async function ForumReports({
  reports,
  closed,
  by,
  readsChat = false,
}: {
  reports: OpsForumReportPage["items"];
  closed: boolean;
  by: By;
  /** The moderator is in the forum's chat, and can open a message among the others. */
  readsChat?: boolean;
}) {
  const [t, format] = await Promise.all([getTranslations(), opsFormats()]);
  const which = by === "operator" ? "ops-forum" : "forums";
  if (reports.length === 0) {
    return (
      <p className="text-muted">
        {t(closed ? "ops.forum.reports.emptyClosed" : "ops.forum.reports.empty")}
      </p>
    );
  }
  return (
    <ul className="space-y-4">
      {reports.map((r) => (
        <li
          key={r.id}
          className="space-y-3 rounded-lg border border-border p-4"
          data-testid={`${which}-report`}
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
          {by === "operator" ? <WhichForum forum={r.forum} /> : null}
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
              {r.post.chat ? (
                <PlainText>{r.post.body ?? ""}</PlainText>
              ) : (
                <ForumText post={r.post} />
              )}
              {/* Operators read this post and no other in a forum on another subject. */}
              {r.post.chat ? (
                <InChat
                  href={by !== "operator" && readsChat ? chatAt(by.forumId, r.post.id) : null}
                />
              ) : by === "operator" && r.forum?.name ? (
                <p className="break-words text-sm text-muted">
                  {t("ops.forum.reports.in", { title: r.post.threadTitle ?? t("forum.noTitle") })}
                </p>
              ) : (
                <GoLink href={`/forum/${r.post.threadId}`}>
                  {t("ops.forum.reports.in", { title: r.post.threadTitle ?? t("forum.noTitle") })}
                </GoLink>
              )}
            </div>
          ) : (
            <p className="text-muted">{t("ops.forum.reports.gone")}</p>
          )}
          {closed ? null : (
            <div className="space-y-2">
              {r.post ? (
                <ModeratePost post={r.post} ground={r.ground} by={by} chat={r.post.chat === true} />
              ) : null}
              <ActionForm
                action={by === "operator" ? "ops-forum-close" : "forums-report-close"}
                testId={`${which}-close`}
              >
                <InForum by={by} />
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
  );
}

async function Objection({ decision: d, by }: { decision: OpsForumDecision; by: By }) {
  const t = await getTranslations("ops.forum.decisions");
  if (d.mine) return <p className="text-sm text-muted">{t("yours")}</p>;
  const action = by === "operator" ? "ops-forum-objection" : "forums-objection";
  return (
    <ActionForm action={action} className="max-w-prose space-y-3" testId={action}>
      <InForum by={by} />
      <input type="hidden" name="decisionId" value={d.id} />
      <label className="block space-y-1">
        <span className="block text-sm font-medium">{t("answer")}</span>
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
            {t(outcome)}
          </button>
        ))}
      </div>
    </ActionForm>
  );
}

/** Takes a decision back that nobody has said is wrong. */
async function TakeBack({ decision: d, by }: { decision: OpsForumDecision; by: By }) {
  const t = await getTranslations();
  const own = by !== "operator";
  if (d.kind !== "hidden") {
    return (
      <ActionForm action={own ? "forums-end" : "ops-forum-end"}>
        <InForum by={by} />
        <input type="hidden" name="decisionId" value={d.id} />
        <button type="submit" className={secondaryButtonClass}>
          {t(d.kind === "removed" ? "forums.moderate.letBack" : "ops.forum.decisions.end")}
        </button>
      </ActionForm>
    );
  }
  if (!d.postId) return null;
  return (
    <ActionForm action={own ? "forums-show" : "ops-forum-show"}>
      <InForum by={by} />
      <input type="hidden" name="postId" value={d.postId} />
      {d.chatForumId ? <input type="hidden" name="chat" value="1" /> : null}
      <button type="submit" className={secondaryButtonClass}>
        {t(d.chatForumId ? "forums.chat.show" : "ops.forum.show")}
      </button>
    </ActionForm>
  );
}

export async function ForumDecisions({
  decisions,
  all,
  by,
  readsChat = false,
}: {
  decisions: readonly OpsForumDecision[];
  /** All of them, or only those that somebody says are wrong. */
  all: boolean;
  by: By;
  /** As in ForumReports. */
  readsChat?: boolean;
}) {
  const [t, format] = await Promise.all([getTranslations(), opsFormats()]);
  if (decisions.length === 0) {
    return (
      <p className="text-muted">
        {t(all ? "ops.forum.decisions.empty" : "ops.forum.decisions.emptyObjections")}
      </p>
    );
  }
  return (
    <ul className="space-y-4">
      {decisions.map((d) => {
        const theirs = by !== "operator" && d.byOperator === true;
        return (
          <li
            key={d.id}
            className="space-y-3 rounded-lg border border-border p-4"
            data-testid={by === "operator" ? "ops-forum-decision" : "forums-decision"}
            data-kind={d.kind}
          >
            <p>
              <span className="font-semibold">
                {t(
                  d.kind === "hidden" && d.chatForumId
                    ? "forums.chat.hiddenOne"
                    : `ops.forum.decisions.${d.kind}`,
                )}
              </span>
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
            {by === "operator" ? <WhichForum forum={d.forum} /> : null}
            {d.reason ? (
              <div className="max-w-prose">
                <p className="text-sm font-medium">{t("ops.forum.decisions.reason")}</p>
                <PlainText>{d.reason}</PlainText>
              </div>
            ) : null}
            {d.post ? (
              <div className="space-y-2 rounded-md bg-raised p-3">
                {d.chatForumId ? (
                  <>
                    <PlainText>{d.post.body ?? ""}</PlainText>
                    <InChat
                      href={
                        by !== "operator" && readsChat ? chatAt(d.chatForumId, d.post.id) : null
                      }
                    />
                  </>
                ) : (
                  <ForumText post={d.post} />
                )}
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
            ) : null}
            {theirs ? (
              <p className="text-sm text-muted">{t("forums.moderate.byOperator")}</p>
            ) : d.ended ? null : d.objection && !d.answer ? (
              // While somebody objects, the answer decides.
              <Objection decision={d} by={by} />
            ) : (
              <TakeBack decision={d} by={by} />
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** On to the next page of a list, with what it was narrowed to. */
export async function MoreOf({
  base,
  query,
  cursor,
}: {
  base: string;
  query: Record<string, string>;
  cursor: string | null;
}) {
  const t = await getTranslations("ops");
  return cursor ? (
    <LinkButton href={`${base}?${new URLSearchParams({ ...query, cursor })}`}>
      {t("more")}
    </LinkButton>
  ) : null;
}
