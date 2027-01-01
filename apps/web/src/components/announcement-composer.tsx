// SPDX-License-Identifier: AGPL-3.0-only
// Writing an announcement (P2.3, ADR 0053): title, the text in the editor
// (P3.28), audience, channels, important, pin, expiry and sending time. A file
// of its own: only pages where one writes have the editor.
import {
  type Announcement,
  ANNOUNCEMENT_BODY_MAX,
  ANNOUNCEMENT_PICTURES_MAX,
  ANNOUNCEMENT_TITLE_MAX,
  type AudienceEntry,
  localDate,
  localTime,
  pictureReferences,
  type Role,
  type TextPicture,
} from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass, inputClass, secondaryButtonClass } from "./action-form.tsx";
import { AudienceFields } from "./documents.tsx";
import { EditorTexts } from "./editor/editor-texts.tsx";
import { TextEditor } from "./editor/text-editor.tsx";
import { EmojiField } from "./emoji-field.tsx";

/** A date input's value (YYYY-MM-DD) for an instant, in the club's time zone. */
function dayValue(iso: string | null, timeZone: string): string {
  if (!iso) return "";
  return localDate(new Date(iso), timeZone);
}

/** A datetime-local input's value for an instant, in the club's time zone. */
function minuteValue(iso: string | null, timeZone: string): string {
  if (!iso) return "";
  const at = new Date(iso);
  return `${localDate(at, timeZone)}T${localTime(at, timeZone)}`;
}

/**
 * The composer: a new announcement (of the club, or of `groupId`) or a
 * draft's or scheduled one's changes. Saving keeps a draft; "send" sends now
 * (or at the time given, with "schedule").
 */
export async function AnnouncementComposer({
  clubId,
  groupId,
  timeZone,
  existing,
  audience,
  groups,
  roles,
  reach = null,
  pictures = [],
}: {
  clubId: string;
  groupId: string | null;
  timeZone: string;
  existing: Announcement | null;
  audience: readonly AudienceEntry[];
  groups: readonly { id: string; name: string }[];
  roles: readonly Role[] | null;
  /** A section's or collection's own audience (P3.20). */
  reach?: { kind: "group_tree" | "collection"; groupId: string } | null;
  /** Those the text has. */
  pictures?: readonly TextPicture[];
}) {
  const t = await getTranslations();
  const channels = new Set(existing?.channels ?? ["board", "push"]);
  const sent = existing?.status === "sent";
  const described = new Map(pictureReferences(existing?.body ?? "").map((p) => [p.id, p.alt]));
  return (
    <ActionForm
      action={existing ? "announcements-update" : "announcements-create"}
      guard
      className="space-y-4"
      testId="announcement-composer"
    >
      <input type="hidden" name="clubId" value={clubId} />
      {groupId ? <input type="hidden" name="groupId" value={groupId} /> : null}
      {existing ? <input type="hidden" name="announcementId" value={existing.id} /> : null}
      <input type="hidden" name="timeZone" value={timeZone} />
      <EmojiField field="title">
        <label className="block text-sm">
          {t("announcements.form.title")}
          <input
            name="title"
            required
            maxLength={ANNOUNCEMENT_TITLE_MAX}
            defaultValue={existing?.title ?? ""}
            className={inputClass}
          />
        </label>
      </EmojiField>
      <div>
        <EditorTexts
          pictures={{
            upload: `/clubs/${clubId}/announcements/pictures${
              existing ? `?announcementId=${existing.id}` : groupId ? `?groupId=${groupId}` : ""
            }`,
            max: ANNOUNCEMENT_PICTURES_MAX,
            rule: t("announcements.form.pictureRule"),
            known: pictures.map((p) => ({
              id: p.id,
              alt: described.get(p.id) ?? "",
              src: p.images?.small ?? null,
            })),
          }}
        >
          <TextEditor
            name="body"
            label={t("announcements.form.body")}
            rows={8}
            maxLength={ANNOUNCEMENT_BODY_MAX}
            defaultValue={existing?.body ?? ""}
            required
            pictures
            describedBy="announcement-body-help"
            // One that is changed stands folded on the page where it is read.
            load={existing ? "focus" : "page"}
            className={inputClass}
          />
        </EditorTexts>
        <p id="announcement-body-help" className="mt-1 text-xs text-muted">
          {t("announcements.form.careful")}
        </p>
      </div>
      {sent ? null : (
        <>
          <AudienceFields
            current={audience}
            inherit={false}
            groups={groups}
            roles={roles}
            groupId={groupId}
            allowPublic={false}
            groupOnly={groupId !== null}
            reach={reach}
          />
          <fieldset className="space-y-1">
            <legend className="text-sm font-medium">{t("announcements.form.channels")}</legend>
            <input type="hidden" name="channelsShown" value="1" />
            {(["board", "push", "email"] as const).map((c) => (
              <label key={c} className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="channel" value={c} defaultChecked={channels.has(c)} />
                {t(`announcements.channels.${c}`)}
              </label>
            ))}
            <p className="text-xs text-muted">{t("announcements.form.pushHelp")}</p>
            <label className="mt-2 flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="important"
                value="true"
                defaultChecked={existing?.important ?? false}
              />
              {t("announcements.form.important")}
            </label>
            <p className="text-xs text-muted">{t("announcements.form.importantHelp")}</p>
          </fieldset>
        </>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm">
          {t("announcements.form.pinnedUntil")}
          <input
            type="date"
            name="pinnedUntil"
            defaultValue={dayValue(existing?.pinnedUntil ?? null, timeZone)}
            className={inputClass}
          />
        </label>
        <label className="block text-sm">
          {t("announcements.form.expiresAt")}
          <input
            type="date"
            name="expiresAt"
            defaultValue={dayValue(existing?.expiresAt ?? null, timeZone)}
            className={inputClass}
          />
        </label>
      </div>
      {sent ? null : (
        <label className="block text-sm">
          {t("announcements.form.scheduledAt")}
          <input
            type="datetime-local"
            name="scheduledAt"
            defaultValue={minuteValue(existing?.scheduledAt ?? null, timeZone)}
            className={inputClass}
          />
          <span className="mt-1 block text-xs text-muted">
            {t("announcements.form.scheduledHelp", { zone: timeZone })}
          </span>
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        {sent ? (
          <button type="submit" className={buttonClass} data-testid="save-announcement">
            {t("announcements.form.saveSent")}
          </button>
        ) : (
          <>
            <button
              type="submit"
              name="send"
              value="send"
              className={buttonClass}
              data-testid="send-announcement"
            >
              {t("announcements.form.sendNow")}
            </button>
            <button
              type="submit"
              name="send"
              value="schedule"
              className={secondaryButtonClass}
              data-testid="schedule-announcement"
            >
              {t("announcements.form.schedule")}
            </button>
            <button
              type="submit"
              name="send"
              value="draft"
              className={secondaryButtonClass}
              data-testid="draft-announcement"
            >
              {t("announcements.form.saveDraft")}
            </button>
          </>
        )}
      </div>
    </ActionForm>
  );
}
