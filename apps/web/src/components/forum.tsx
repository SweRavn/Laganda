// SPDX-License-Identifier: AGPL-3.0-only
// The forum (P3.42 part B, docs/dpia-forum.md) as its pages show it: posts,
// who wrote them, and what one can do with each. An author is a name and a
// club, and leads nowhere (F5).
import {
  type Forum,
  FORUM_GROUNDS,
  FORUM_REASON_MAX,
  FORUM_REPORT_TEXT_MAX,
  FORUM_SHUT_OUT_DAYS,
  type ForumPicture,
  type ForumPost,
  type ForumThreadSummary,
  pictureReferences,
  type SubjectForum,
} from "@laganda/shared";
import { foldClass, LinkButton, LinkRows, openerClass, TextLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass, inputClass, secondaryButtonClass } from "./action-form.tsx";
import { Markdown } from "./markdown.tsx";
import { opsFormats } from "./ops.tsx";

type T = Awaited<ReturnType<typeof getTranslations<never>>>;

/** The forum about the product, or one on any other subject (part C1). */
export type AnyForum = Forum | SubjectForum;
export const isSubject = (forum: AnyForum): forum is SubjectForum => "state" in forum;
/** Who moderates what is on the page: the operators, or those of the forum with this ID. */
export type Moderates = "operator" | { forumId: string } | null;

/** Whoever wrote it, as everybody sees them. */
export const authorOf = (t: T, post: Pick<ForumPost, "author" | "official" | "mine">): string => {
  if (post.official) return t("forum.official");
  if (!post.author) return post.mine ? t("forum.you") : t("forum.noName");
  const { name, club } = post.author;
  return club ? t("forum.byline", { name, club }) : name;
};

function Picture({ picture: p, alt, t }: { picture: ForumPicture; alt?: string; t: T }) {
  if (!p.urls) {
    return (
      <p className="text-sm text-muted">
        {t(p.status === "failed" ? "forum.pictures.failed" : "forum.pictures.processing")}
      </p>
    );
  }
  return (
    <a
      href={p.urls.large}
      target="_blank"
      rel="noopener noreferrer"
      title={t("forum.pictures.open")}
      className="inline-block"
      data-testid="forum-picture"
    >
      <img
        src={p.urls.large}
        srcSet={`${p.urls.small} 480w, ${p.urls.large} 1600w`}
        sizes="(min-width: 640px) 28rem, 100vw"
        width={p.width ?? undefined}
        height={p.height ?? undefined}
        alt={alt || p.alt || t("forum.pictures.none")}
        loading="lazy"
        className="h-auto max-h-96 w-auto max-w-full rounded-lg border border-border bg-raised"
      />
    </a>
  );
}

/** The text with its pictures where it has them; those from the app come after it. */
export async function ForumText({ post }: { post: Pick<ForumPost, "body" | "pictures"> }) {
  const t = await getTranslations();
  const body = post.body ?? "";
  const inText = new Set(pictureReferences(body).map((p) => p.id));
  const after = post.pictures.filter((p) => !inText.has(p.id));
  return (
    <div className="max-w-prose space-y-3">
      <Markdown
        source={body}
        ugc
        picture={(id, alt) => {
          const picture = post.pictures.find((p) => p.id === id);
          return picture ? <Picture picture={picture} alt={alt} t={t} /> : null;
        }}
      />
      {after.map((p) => (
        <Picture key={p.id} picture={p} t={t} />
      ))}
    </div>
  );
}

/** The text as it is changed: with a mark for each picture that has none. */
export function editableText(post: Pick<ForumPost, "body" | "pictures">): string {
  const body = post.body ?? "";
  const inText = new Set(pictureReferences(body).map((p) => p.id));
  const missing = post.pictures.filter((p) => !inText.has(p.id));
  return [body, ...missing.map((p) => `![${p.alt ?? ""}](picture:${p.id})`)].join("\n\n");
}

/** A list of questions, wishes and news. */
export async function ThreadRows({ threads }: { threads: readonly ForumThreadSummary[] }) {
  const [t, format] = await Promise.all([getTranslations(), opsFormats()]);
  return (
    <LinkRows
      testId="forum-threads"
      items={threads.map((thread) => ({
        key: thread.id,
        href: `/forum/${thread.id}`,
        label: <span className="break-words">{thread.title ?? t("forum.noTitle")}</span>,
        hint: [
          t(`forum.kinds.${thread.kind}`),
          ...(thread.kind === "wish" ? [t("forum.votes", { count: thread.votes })] : []),
          t("forum.answers", { count: thread.replies }),
          ...(thread.helped ? [t("forum.hasHelped")] : []),
          format.day(thread.lastPostAt),
        ].join(" · "),
        testId: "forum-thread",
      }))}
    />
  );
}

/** What the reader does with somebody else's post, or with their own. */
export async function PostActions({
  post,
  threadId,
  page = "",
  moderates,
  chat = false,
}: {
  post: Pick<ForumPost, "id" | "mine" | "state" | "hiddenGround"> & { official?: boolean };
  /** In the chat: the forum's ID. */
  threadId: string;
  /** The cursor of the page of answers it is on. */
  page?: string;
  moderates: Moderates;
  /** It is a message in the chat for the forum's members (part C2), which was asked for: open. */
  chat?: boolean;
}) {
  const t = await getTranslations();
  const ids = (
    <>
      <input type="hidden" name="threadId" value={threadId} />
      <input type="hidden" name="postId" value={post.id} />
    </>
  );
  const official = post.official && moderates === "operator";
  return (
    <details open={chat} data-testid="forum-post-actions">
      <summary className={`${foldClass} text-sm`}>{t("forum.post.actions")}</summary>
      <div className="mt-2 max-w-prose space-y-4">
        {post.mine && !post.official ? (
          <LinkButton
            href={`/forum/mine/${post.id}${chat ? "?from=chat" : ""}`}
            data-testid="forum-edit"
          >
            {t("forum.post.edit")}
          </LinkButton>
        ) : null}
        {post.mine && chat ? (
          <ActionForm action="forum-post-delete" className="space-y-2" testId="forum-delete">
            <input type="hidden" name="chat" value="1" />
            {ids}
            <p className="text-sm">{t("forums.chat.remove.text")}</p>
            <button type="submit" className={secondaryButtonClass}>
              {t("forums.chat.delete")}
            </button>
          </ActionForm>
        ) : null}
        {official ? (
          <LinkButton
            href={`/ops/forum/write?${new URLSearchParams({
              thread: threadId,
              post: post.id,
              ...(page ? { cursor: page } : {}),
            })}`}
          >
            {t("forum.post.edit")}
          </LinkButton>
        ) : null}
        {!post.mine && !post.official && post.state === "shown" ? (
          <>
            <ActionForm action="forum-report" className="space-y-2" testId="forum-report">
              {ids}
              <p className="font-medium">{t("forum.report.title")}</p>
              <p className="text-sm">{t("forum.report.text")}</p>
              <label className="block space-y-1 text-sm">
                <span className="block">{t("forum.report.more")}</span>
                <input name="body" maxLength={FORUM_REPORT_TEXT_MAX} className={inputClass} />
              </label>
              <div className="flex flex-wrap gap-2">
                {FORUM_GROUNDS.map((ground) => (
                  <button
                    key={ground}
                    type="submit"
                    name="ground"
                    value={ground}
                    className={secondaryButtonClass}
                  >
                    {t(`forum.grounds.${ground}`)}
                  </button>
                ))}
              </div>
            </ActionForm>
            <ActionForm action="forum-hide-author" className="space-y-2" testId="forum-hide-author">
              {ids}
              <p className="text-sm">{t("forum.post.hideAuthorText")}</p>
              <button type="submit" className={secondaryButtonClass}>
                {t("forum.post.hideAuthor")}
              </button>
            </ActionForm>
          </>
        ) : null}
        {moderates && !post.mine && !post.official ? (
          <ModeratePost post={post} by={moderates} chat={chat} />
        ) : null}
      </div>
    </details>
  );
}

/** One post, with what the reader can do with it below. */
export async function PostView({
  post,
  threadId,
  page = "",
  moderates = null,
  mayMark = false,
  helped = false,
}: {
  post: ForumPost;
  threadId: string;
  page?: string;
  /** The reader moderates the forum. */
  moderates?: Moderates;
  /** The reader asked, and can say that this answer helped. */
  mayMark?: boolean;
  /** This is the answer that helped. */
  helped?: boolean;
}) {
  const [t, format] = await Promise.all([getTranslations(), opsFormats()]);
  return (
    <article className="space-y-2" id={post.id} data-testid="forum-post" data-state={post.state}>
      {post.state === "deleted" ? null : (
        <p className="break-words text-sm text-muted">
          {post.state === "shown" || post.body !== null ? `${authorOf(t, post)} · ` : null}
          {format.time(post.at)}
          {post.editedAt ? ` · ${t("forum.edited")}` : null}
        </p>
      )}
      {post.state === "shown" ? null : (
        <p className="text-muted">
          {post.state === "hidden"
            ? post.mine
              ? t("forum.state.hiddenMine")
              : t("forum.state.hidden", { ground: t(`forum.grounds.${post.hiddenGround!}`) })
            : t(`forum.state.${post.state}`)}
        </p>
      )}
      {post.body === null ? null : <ForumText post={post} />}
      {mayMark && post.state === "shown" ? (
        <ActionForm action={helped ? "forum-helped-not" : "forum-helped"}>
          <input type="hidden" name="threadId" value={threadId} />
          <input type="hidden" name="postId" value={post.id} />
          <button type="submit" className={secondaryButtonClass} data-testid="forum-helped">
            {t(helped ? "forum.helped.unmark" : "forum.helped.mark")}
          </button>
        </ActionForm>
      ) : null}
      {(post.state === "shown" && !post.official) ||
      (post.official && moderates === "operator" && post.state !== "deleted") ||
      (post.state === "hidden" && post.mine) ? (
        <PostActions post={post} threadId={threadId} page={page} moderates={moderates} />
      ) : null}
    </article>
  );
}

/** What stops somebody from writing, said where they would have written. */
export async function ForumStopped({ forum }: { forum: AnyForum }) {
  const t = await getTranslations();
  if (!forum.stop) return null;
  if (isSubject(forum) && (forum.stop === "closed" || forum.stop === "not_member")) {
    return (
      <p className="max-w-prose rounded-md bg-raised px-3 py-2" data-testid="forum-stopped">
        {t(forum.stop === "closed" ? `forums.states.${forum.state}` : "forum.stops.not_member")}{" "}
        {forum.stop === "not_member" ? (
          <TextLink href={`/forums/${forum.id}`}>{forum.name}</TextLink>
        ) : null}
      </p>
    );
  }
  return (
    <p className="max-w-prose rounded-md bg-raised px-3 py-2" data-testid="forum-stopped">
      {t(`forum.stops.${forum.stop}`)}{" "}
      {forum.stop === "shut_out" ? (
        <TextLink href="/forum/mine">{t("forum.stops.why")}</TextLink>
      ) : null}
    </p>
  );
}

/** What belongs elsewhere (R2), beside every place where one writes. */
export async function ForumElsewhere() {
  const t = await getTranslations();
  return (
    <p className="max-w-prose text-sm" data-testid="forum-elsewhere">
      {t("forum.support")} <TextLink href="/support">{t("forum.supportLink")}</TextLink>
    </p>
  );
}

const RULES = [
  "about",
  "children",
  "kind",
  "sensitive",
  "pictures",
  "legal",
  "moderators",
  "name",
] as const;
/** What the rules say otherwise in a forum on another subject, and what they add. */
const SUBJECT_RULES = {
  about: "forums.rules.about",
  moderators: "forums.rules.moderators",
} as const;
async function ForumRules({ forum }: { forum: AnyForum }) {
  const t = await getTranslations();
  const subject = isSubject(forum);
  return (
    <ul className="max-w-prose list-disc space-y-1 pl-6 text-sm">
      {RULES.map((rule) => (
        <li key={rule}>
          {t(
            subject && (rule === "about" || rule === "moderators")
              ? SUBJECT_RULES[rule]
              : `forum.rules.${rule}`,
          )}
        </li>
      ))}
      {subject ? <li>{t("forums.rules.members")}</li> : null}
    </ul>
  );
}

/** The rules, read and accepted with the first thing one writes. */
export async function AcceptForumRules({
  forum,
  accepted,
}: {
  forum: AnyForum;
  /** Ticked before, when the form comes back. */
  accepted: boolean;
}) {
  const t = await getTranslations("forum.rules");
  return (
    <fieldset className="space-y-2 rounded-lg border border-border p-4">
      <legend className="px-1 font-semibold">{t("title")}</legend>
      <ForumRules forum={forum} />
      <label className="flex min-h-11 items-center gap-2">
        <input
          type="checkbox"
          name="acceptRules"
          value="1"
          required
          defaultChecked={accepted}
          data-testid="forum-accept-rules"
        />
        {t("accept")}
      </label>
    </fieldset>
  );
}

// --- Whoever moderates ------------------------------------------------------------------------

/** Why, as one of the few grounds. */
export async function GroundField({ ground }: { ground?: ForumPost["hiddenGround"] | undefined }) {
  const t = await getTranslations();
  return (
    <label className="block space-y-1">
      <span className="block text-sm font-medium">{t("ops.forum.hide.ground")}</span>
      <select name="ground" required defaultValue={ground ?? ""} className={inputClass}>
        <option value="" disabled />
        {FORUM_GROUNDS.map((g) => (
          <option key={g} value={g}>
            {t(`forum.grounds.${g}`)}
          </option>
        ))}
      </select>
    </label>
  );
}
export async function ReasonToAuthor({ label }: { label?: string }) {
  const t = await getTranslations("ops.forum.hide");
  return (
    <label className="block space-y-1">
      <span className="block text-sm font-medium">{label ?? t("reason")}</span>
      <textarea
        name="reason"
        required
        rows={2}
        maxLength={FORUM_REASON_MAX}
        className={inputClass}
      />
      <span className="block text-xs text-muted">{t("reasonHelp")}</span>
    </label>
  );
}

/** Hides a post at once, and shuts its author out: each with a reason that they read. */
export async function ModeratePost({
  post,
  by,
  ground,
  chat = false,
}: {
  post: Pick<ForumPost, "id" | "state" | "hiddenGround">;
  by: NonNullable<Moderates>;
  ground?: ForumPost["hiddenGround"];
  /** It is a message in the chat. */
  chat?: boolean;
}) {
  const all = await getTranslations();
  const t = await getTranslations("ops.forum");
  const about = ground ?? post.hiddenGround;
  const own = by !== "operator";
  const which = own ? "forums" : "ops-forum";
  const ids = (
    <>
      {own ? <input type="hidden" name="forumId" value={by.forumId} /> : null}
      <input type="hidden" name="postId" value={post.id} />
      {chat ? <input type="hidden" name="chat" value="1" /> : null}
    </>
  );
  return (
    <div className="max-w-prose space-y-2">
      {post.state === "hidden" ? null : (
        <details data-testid={`${which}-hide`}>
          <summary className={openerClass}>
            {chat ? all("forums.chat.hide") : t("hide.title")}
          </summary>
          <ActionForm action={`${which}-hide`} className="mt-2 space-y-3">
            {ids}
            <GroundField ground={about} />
            <ReasonToAuthor />
            <button type="submit" className={buttonClass}>
              {t("hide.button")}
            </button>
          </ActionForm>
        </details>
      )}
      <details data-testid={`${which}-shut-out`}>
        <summary className={openerClass}>{t("shutOut.title")}</summary>
        <ActionForm action={`${which}-shut-out`} className="mt-2 space-y-3">
          {ids}
          <p className="text-sm">{own ? all("forums.moderate.shutOut") : t("shutOut.text")}</p>
          <GroundField ground={about} />
          <fieldset>
            <legend className="text-sm font-medium">{t("shutOut.length")}</legend>
            <div className="flex flex-wrap gap-x-6">
              {[...FORUM_SHUT_OUT_DAYS, 0].map((days, i) => (
                <label key={days} className="inline-flex min-h-11 items-center gap-2">
                  <input type="radio" name="days" value={days} defaultChecked={i === 0} required />
                  {days ? t("shutOut.days", { count: days }) : t("shutOut.noEnd")}
                </label>
              ))}
            </div>
          </fieldset>
          <ReasonToAuthor />
          <button type="submit" className={buttonClass}>
            {t("shutOut.button")}
          </button>
        </ActionForm>
      </details>
    </div>
  );
}
