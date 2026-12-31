// SPDX-License-Identifier: AGPL-3.0-only
// Writing in the forum (P3.42 part B). A file of its own: only pages for
// writing load the editor. The rules are read and accepted the first time.
import { randomUUID } from "node:crypto";

import { helpAddress, helpLike } from "@laganda/help";
import {
  FORUM_BODY_MAX,
  FORUM_PICTURES_MAX,
  FORUM_TITLE_MAX,
  forumAlikeWords,
  type ForumPicture,
} from "@laganda/shared";
import { LinkRows, TextLink } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";

import { formDraft, searchForum } from "../server/data.ts";
import type { FormDraft } from "../server/form-drafts.ts";
import { helpIndex } from "../server/help.ts";
import { ActionForm, buttonClass, inputClass } from "./action-form.tsx";
import { EditorTexts } from "./editor/editor-texts.tsx";
import { TextEditor } from "./editor/text-editor.tsx";
import { FormError } from "./form-error.tsx";
import { type AnyForum, ForumElsewhere, ForumRules, isSubject, ThreadRows } from "./forum.tsx";
import { one } from "./ops.tsx";

/** What one begins, and what its button says. */
const NEW_KINDS = {
  question: { title: "forum.new.question", send: "forum.write.sendQuestion" },
  wish: { title: "forum.new.wish", send: "forum.write.sendWish" },
  conversation: { title: "forums.write.conversation", send: "forums.write.send" },
} as const;
type NewKind = keyof typeof NEW_KINDS;

export async function ForumBody({
  upload,
  label,
  text = "",
  pictures = [],
  load = "page",
}: {
  /** The forum's ID, or `ops` for whoever runs the service. */
  upload: string;
  label: string;
  text?: string;
  /** Those the text has already. */
  pictures?: readonly ForumPicture[];
  load?: "page" | "focus";
}) {
  const t = await getTranslations("forum.write");
  return (
    <EditorTexts
      pictures={{
        upload: `/forum/pictures/${upload}`,
        max: FORUM_PICTURES_MAX,
        rule: t("pictureRule"),
        known: pictures.map((p) => ({ id: p.id, alt: p.alt, src: p.urls?.small ?? null })),
      }}
    >
      <TextEditor
        name="body"
        label={label}
        rows={6}
        maxLength={FORUM_BODY_MAX}
        defaultValue={text}
        required
        pictures
        load={load}
        className={inputClass}
      />
    </EditorTexts>
  );
}

/** The text, the club one writes from, and what is said before the first post. */
export async function ForumFields({
  forum,
  label,
  draft,
  load = "page",
}: {
  forum: AnyForum;
  label: string;
  draft: FormDraft | null;
  load?: "page" | "focus";
}) {
  const t = await getTranslations("forum");
  const typed = (name: string) => draft?.get(name)?.[0];
  const only = forum.clubs.length === 1 ? forum.clubs[0]! : null;
  return (
    <>
      {/* Made here: the same post sent twice is one. */}
      <input type="hidden" name="clientId" value={typed("clientId") ?? randomUUID()} />
      <ForumElsewhere />
      <p className="max-w-prose text-sm">{t("write.careful")}</p>
      <ForumBody upload={forum.id} label={label} text={typed("body") ?? ""} load={load} />
      {only ? (
        <input type="hidden" name="clubId" value={only.id} />
      ) : (
        <label className="block space-y-1">
          <span className="block text-sm font-medium">{t("write.club")}</span>
          <select name="clubId" required defaultValue={typed("clubId")} className={inputClass}>
            {forum.clubs.map((club) => (
              <option key={club.id} value={club.id}>
                {club.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <p className="max-w-prose text-sm text-muted">
        {only ? t("write.shown", { club: only.name }) : t("write.shownChosen")}
      </p>
      {forum.rulesAccepted ? null : (
        <fieldset className="space-y-2 rounded-lg border border-border p-4">
          <legend className="px-1 font-semibold">{t("rules.title")}</legend>
          <ForumRules forum={forum} />
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              name="acceptRules"
              value="1"
              required
              defaultChecked={typed("acceptRules") === "1"}
              data-testid="forum-accept-rules"
            />
            {t("rules.accept")}
          </label>
        </fieldset>
      )}
    </>
  );
}

/** The heading of the page that has NewThread: what is written, once that is chosen. */
export const newTitle = (query: Record<string, string | string[] | undefined>) => {
  const kind = one(query.kind);
  return one(query.title).trim() && kind in NEW_KINDS
    ? NEW_KINDS[kind as NewKind].title
    : "forum.new.title";
};

/** Writing one's own thread needs its kind and heading first, then what it is like. */
export async function NewThread({
  forum,
  kinds,
  query,
  base,
}: {
  forum: AnyForum;
  kinds: readonly NewKind[];
  query: Record<string, string | string[] | undefined>;
  /** The page's own address. */
  base: string;
}) {
  const kind = kinds.find((k) => k === one(query.kind)) ?? kinds[0]!;
  const title = one(query.title).trim().slice(0, FORUM_TITLE_MAX);
  const [t, locale, draft] = await Promise.all([
    getTranslations(),
    getLocale(),
    formDraft("forum-ask", query),
  ]);
  if (!title) {
    return (
      <>
        <ForumElsewhere />
        <form method="get" action={base} className="space-y-4" data-testid="forum-new-heading">
          <fieldset>
            <legend className="text-sm font-medium">{t("forum.new.kind")}</legend>
            <div className="flex flex-wrap gap-x-6">
              {kinds.map((k) => (
                <label key={k} className="inline-flex min-h-11 items-center gap-2">
                  <input type="radio" name="kind" value={k} defaultChecked={k === kind} required />
                  {t(NEW_KINDS[k].title)}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="block space-y-1">
            <span className="block text-sm font-medium">{t("forum.new.heading")}</span>
            <input name="title" required maxLength={FORUM_TITLE_MAX} className={inputClass} />
            <span className="block text-xs text-muted">{t("forum.new.headingHelp")}</span>
          </label>
          <button type="submit" className={buttonClass}>
            {t("forum.new.next")}
          </button>
        </form>
      </>
    );
  }
  // The help is about the product: a forum on another subject shows its own threads only.
  const help = isSubject(forum)
    ? []
    : helpLike(helpIndex(locale), forumAlikeWords(title)).slice(0, 4);
  const alike = await searchForum(forum.id, title, true);
  return (
    <div className="space-y-6" data-testid="forum-new-text">
      <p className="break-words text-lg">
        {title}{" "}
        <TextLink href={`${base}?kind=${kind}`} className="text-sm">
          {t("forum.new.change")}
        </TextLink>
      </p>
      <section
        aria-labelledby="alike"
        className="space-y-3 rounded-lg border border-border bg-raised p-4"
        data-testid="forum-alike"
      >
        <h2 id="alike" className="text-lg font-semibold">
          {t("forum.alike.title")}
        </h2>
        {help.length + alike.items.length === 0 ? (
          <p className="text-muted">{t("forum.alike.none")}</p>
        ) : null}
        {help.length > 0 ? (
          <div>
            <h3 className="text-sm font-medium">{t("forum.alike.help")}</h3>
            <LinkRows
              testId="forum-alike-help"
              items={help.map((page) => ({
                key: page.id,
                href: helpAddress(locale, page.id),
                label: page.title,
                hint: page.summary,
              }))}
            />
          </div>
        ) : null}
        {alike.items.length > 0 ? (
          <div>
            <h3 className="text-sm font-medium">{t("forum.alike.threads")}</h3>
            <ThreadRows threads={alike.items} />
          </div>
        ) : null}
      </section>
      <FormError code={query.error} />
      <ActionForm
        action="forum-ask"
        className="space-y-4"
        testId="forum-ask-form"
        draft={isSubject(forum) ? `forum-ask.${forum.id}` : "forum-ask"}
      >
        <input type="hidden" name="forumId" value={forum.id} />
        <input type="hidden" name="kind" value={kind} />
        <input type="hidden" name="title" value={title} />
        <ForumFields
          forum={forum}
          label={t("forum.write.body")}
          draft={draft?.get("forumId")?.[0] === forum.id ? draft : null}
        />
        <button type="submit" className={buttonClass}>
          {t(NEW_KINDS[kind].send)}
        </button>
      </ActionForm>
    </div>
  );
}
