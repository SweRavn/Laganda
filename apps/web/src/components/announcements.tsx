// SPDX-License-Identifier: AGPL-3.0-only
// Announcements on the web (P2.3, ADR 0053): a row of a board or archive,
// the board (pinned on top, then the newest), and the text with its pictures.
// The sender's name comes from the PersonPresenter (ADR 0022).
import { enumKey } from "@laganda/i18n";
import {
  type Announcement,
  type AnnouncementBoard,
  type AnnouncementDetail,
  markdownToPlain,
  shorten,
} from "@laganda/shared";
import { formatDateTime, personLabel } from "@laganda/ui";
import { LinkButton, RowLink } from "@laganda/ui/links";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import { Markdown } from "./markdown.tsx";
import { TextPicture } from "./text-picture.tsx";

export const announcementHref = (a: { clubId: string; id: string }) =>
  `/clubs/${a.clubId}/announcements/${a.id}`;

const preview = (body: string) => shorten(markdownToPlain(body, { pictures: true }), 158);

/** One announcement in a list: title, badges, from whom and when, a preview. */
export async function AnnouncementRow({
  announcement: a,
  showStatus = false,
}: {
  announcement: Announcement;
  showStatus?: boolean;
}) {
  const [t, locale, timeZone] = await Promise.all([getTranslations(), getLocale(), getTimeZone()]);
  const when = a.sentAt ?? a.scheduledAt;
  return (
    <li
      className="space-y-1 py-3"
      data-testid="announcement"
      data-unread={a.status === "sent" && !a.read ? "true" : "false"}
    >
      <div className="flex flex-wrap items-center gap-2">
        {a.status === "sent" && !a.read ? (
          <span
            className="inline-block size-2 rounded-full bg-accent"
            aria-label={t("announcements.unread")}
          />
        ) : null}
        <RowLink href={announcementHref(a)}>{a.title}</RowLink>
        {a.pinned ? (
          <span className="rounded bg-accent-soft px-1.5 py-0.5 text-xs">
            {t("announcements.pinned")}
          </span>
        ) : null}
        {a.important ? (
          <span className="rounded bg-warning-soft px-1.5 py-0.5 text-xs">
            {t("announcements.important")}
          </span>
        ) : null}
        {showStatus ? (
          <span className="rounded border border-border px-1.5 py-0.5 text-xs" data-testid="status">
            {t(enumKey("announcements.statuses", a.status))}
          </span>
        ) : null}
      </div>
      <p className="text-sm text-muted">
        {a.groupName ?? a.clubName}
        {a.sender ? ` · ${personLabel(a.sender)}` : ""}
        {when
          ? ` · ${formatDateTime(when, { locale, timeZone, dateStyle: "medium", timeStyle: "short" })}`
          : ""}
        {a.editedAt ? ` · ${t("announcements.edited")}` : ""}
      </p>
      <p className="text-sm">{preview(a.body)}</p>
    </li>
  );
}

/** A board: pinned announcements on top, then the newest, and a link to more. */
export async function AnnouncementBoardView({
  board,
  moreHref,
  emptyText,
}: {
  board: AnnouncementBoard;
  moreHref: string | null;
  emptyText: string;
}) {
  const t = await getTranslations();
  if (board.pinned.length === 0 && board.items.length === 0) {
    return (
      <p className="text-muted" data-testid="announcements-empty">
        {emptyText}
      </p>
    );
  }
  return (
    <div className="space-y-4">
      {board.pinned.length > 0 ? (
        <ul
          className="divide-y divide-border rounded-md border border-border px-3"
          data-testid="pinned"
        >
          {board.pinned.map((a) => (
            <AnnouncementRow key={a.id} announcement={a} />
          ))}
        </ul>
      ) : null}
      {board.items.length > 0 ? (
        <ul className="divide-y divide-border" data-testid="announcements">
          {board.items.map((a) => (
            <AnnouncementRow key={a.id} announcement={a} />
          ))}
        </ul>
      ) : null}
      {moreHref ? <LinkButton href={moreHref}>{t("announcements.more")}</LinkButton> : null}
    </div>
  );
}

/** The text with its pictures where it has them. */
export async function AnnouncementText({ detail }: { detail: AnnouncementDetail }) {
  const t = await getTranslations();
  return (
    <Markdown
      source={detail.announcement.body}
      testId="announcement-body"
      picture={(id, alt) => {
        const picture = detail.pictures.find((p) => p.id === id);
        return picture ? (
          <div data-testid="text-picture">
            <TextPicture picture={picture} alt={alt} t={t} />
          </div>
        ) : null;
      }}
    />
  );
}
