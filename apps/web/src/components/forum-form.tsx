// SPDX-License-Identifier: AGPL-3.0-only
// Writing in the forum (P3.42 part B). A file of its own: only pages for
// writing load the editor. The rules are read and accepted the first time.
import { randomUUID } from "node:crypto";

import { type Forum, FORUM_BODY_MAX, FORUM_PICTURES_MAX, type ForumPicture } from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import type { FormDraft } from "../server/form-drafts.ts";
import { inputClass } from "./action-form.tsx";
import { EditorTexts } from "./editor/editor-texts.tsx";
import { TextEditor } from "./editor/text-editor.tsx";
import { ForumElsewhere, ForumRules } from "./forum.tsx";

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
  forum: Forum;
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
          <ForumRules />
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
