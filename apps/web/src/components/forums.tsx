// SPDX-License-Identifier: AGPL-3.0-only
// The forums on any subject (P3.42 part C1, docs/dpia-forum.md): what their
// pages share. The threads and the queues are those of forum.tsx and
// forum-queue.tsx.
import { profileName } from "@laganda/i18n";
import {
  FORUM_DESCRIPTION_MAX,
  FORUM_DISTRICT_MAX,
  FORUM_ENTRIES,
  FORUM_NAME_MAX,
  FORUM_NAME_MIN,
  type ForumAuthor,
  type ForumSummary,
  GENERAL_PROFILE,
  SHIPPED_PROFILES,
  type SubjectForum,
} from "@laganda/shared";
import { BackLink, LinkRows, Tabs } from "@laganda/ui/links";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { getForumModeration, getSubjectForum } from "../server/data.ts";
import { inputClass } from "./action-form.tsx";
import { FormError, Notice } from "./form-error.tsx";

type T = Awaited<ReturnType<typeof getTranslations<never>>>;
type Shown = Pick<ForumSummary, "activity" | "district" | "entry">;

/** What the forms of these pages say when they are done (forums-actions.ts). */
const DONE = [
  "started",
  "joined",
  "requested",
  "requestBack",
  "left",
  "moderating",
  "saidNo",
  "declined",
  "written",
  "saved",
  "closedNow",
  "openedNow",
  "forumDeleted",
  "askedToModerate",
  "questionBack",
  "steppedDown",
  "takenAway",
  "letIn",
  "refused",
  "clubInvited",
  "postHidden",
  "postShown",
  "shutOut",
  "kept",
  "ended",
  "objectionAnswered",
  "chatJoined",
  "chatLeft",
  "chatOn",
  "chatOff",
  "messageChanged",
  "messageDeleted",
  "messageHidden",
  "messageShown",
] as const;
export async function ForumsNotice({ done }: { done: string | string[] | undefined }) {
  const t = await getTranslations("forums.done");
  const code = DONE.find((d) => d === done);
  return code ? <Notice>{t(code)}</Notice> : null;
}

const activityOf = (t: T, key: string) => profileName(t, { key, name: key });

/** What it is for, where, and how one gets in. */
export const forumFacts = (t: T, forum: Shown): string[] => [
  ...(forum.activity ? [activityOf(t, forum.activity)] : []),
  ...(forum.district ? [forum.district] : []),
  t(`forums.entries.${forum.entry}`),
];

/** Somebody in a forum: a name and a club, and no way to them (F5). */
export const memberName = (t: T, person: ForumAuthor | null): string => {
  if (!person) return t("forums.nobody");
  const { name, club } = person;
  return club ? t("forum.byline", { name, club }) : name;
};

export async function ForumRows({
  forums,
  testId,
}: {
  forums: readonly ForumSummary[];
  testId: string;
}) {
  const t = await getTranslations();
  const mine = (f: ForumSummary) =>
    f.askedToModerate
      ? ["asked" as const]
      : f.moderates
        ? ["moderates" as const]
        : f.member
          ? ["member" as const]
          : f.requested
            ? ["requested" as const]
            : [];
  return (
    <LinkRows
      testId={testId}
      items={forums.map((f) => ({
        key: f.id,
        href: `/forums/${f.id}`,
        label: <span className="break-words">{f.name}</span>,
        hint: [
          ...mine(f).map((what) => t(`forums.mine.${what}`)),
          ...(f.closed ? [t("forums.mine.closed")] : f.waiting ? [t("forums.mine.waiting")] : []),
          ...forumFacts(t, f),
        ].join(" · "),
      }))}
    />
  );
}

/** What somebody takes on who starts or moderates a forum. */
export async function ModeratorGuide() {
  const t = await getTranslations("forums.guide");
  return (
    <section
      aria-labelledby="guide"
      className="max-w-prose space-y-2 rounded-lg border border-border bg-raised p-4"
      data-testid="forums-guide"
    >
      <h2 id="guide" className="font-semibold">
        {t("title")}
      </h2>
      <ul className="list-disc space-y-1 pl-6 text-sm">
        {(["two", "look", "why", "names", "stop"] as const).map((line) => (
          <li key={line}>{t(line)}</li>
        ))}
      </ul>
    </section>
  );
}

/** What a forum is about: the same fields when it is started and when it is changed. */
export async function AboutFields({ value }: { value: (name: keyof Fields) => string }) {
  const t = await getTranslations();
  const activity = value("activity");
  return (
    <>
      <label className="block space-y-1">
        <span className="block text-sm font-medium">{t("forums.fields.name")}</span>
        <input
          name="name"
          required
          minLength={FORUM_NAME_MIN}
          maxLength={FORUM_NAME_MAX}
          defaultValue={value("name")}
          autoComplete="off"
          className={inputClass}
        />
      </label>
      <label className="block space-y-1">
        <span className="block text-sm font-medium">{t("forums.fields.description")}</span>
        <textarea
          name="description"
          required
          rows={4}
          maxLength={FORUM_DESCRIPTION_MAX}
          defaultValue={value("description")}
          className={inputClass}
        />
        <span className="block text-xs text-muted">{t("forums.fields.descriptionHelp")}</span>
      </label>
      <label className="block space-y-1">
        <span className="block text-sm font-medium">{t("forums.fields.activity")}</span>
        <select name="activity" defaultValue={activity} className={inputClass}>
          <option value="">{t("forums.fields.noActivity")}</option>
          {SHIPPED_PROFILES.filter((p) => p.key !== GENERAL_PROFILE).map((p) => (
            <option key={p.key} value={p.key}>
              {activityOf(t, p.key)}
            </option>
          ))}
        </select>
        <span className="block text-xs text-muted">{t("forums.fields.activityHelp")}</span>
      </label>
      <label className="block space-y-1">
        <span className="block text-sm font-medium">{t("forums.fields.district")}</span>
        <input
          name="district"
          maxLength={FORUM_DISTRICT_MAX}
          defaultValue={value("district")}
          autoComplete="off"
          className={inputClass}
        />
        <span className="block text-xs text-muted">{t("forums.fields.districtHelp")}</span>
      </label>
    </>
  );
}
type Fields = Pick<SubjectForum, "name" | "description" | "activity" | "district">;

/** Who gets in, chosen with the rest of a new forum. */
export async function EntryFields({ chosen }: { chosen: string }) {
  const t = await getTranslations("forums");
  return (
    <fieldset>
      <legend className="text-sm font-medium">{t("fields.entry")}</legend>
      {FORUM_ENTRIES.map((entry) => (
        <label key={entry} className="flex min-h-11 items-center gap-2 py-1">
          <input
            type="radio"
            name="entry"
            value={entry}
            required
            defaultChecked={entry === (chosen || "open")}
          />
          <span>
            {t(`entries.${entry}`)}
            <span className="block text-xs text-muted">{t(`entryHelp.${entry}`)}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

const PARTS = ["waiting", "decisions", "members", "invitations", "settings"] as const;
type Part = (typeof PARTS)[number];
const address = (forumId: string, part: Part) =>
  `/forums/${forumId}/moderate${part === "waiting" ? "" : `/${part}`}`;

/** The forum one moderates, and what waits in it; not there for anybody else. */
export async function moderatedForum(forumId: string) {
  const [forum, moderation] = await Promise.all([
    getSubjectForum(forumId),
    getForumModeration(forumId),
  ]);
  if (!forum.moderates) notFound();
  return { forum, moderation };
}

/** Above each of the pages for whoever moderates; the heading is the page's own. */
export async function ModeratedHead({
  forum,
  moderation,
  part,
  query,
}: {
  forum: SubjectForum;
  moderation: Awaited<ReturnType<typeof getForumModeration>>;
  part: Part;
  query: Record<string, string | string[] | undefined>;
}) {
  const t = await getTranslations("forums");
  const waits: Partial<Record<Part, number>> = {
    waiting: moderation.reports + moderation.requests,
    decisions: moderation.objections,
  };
  return (
    <>
      <Tabs
        label={t("moderate.title")}
        items={PARTS.map((p) => ({
          key: p,
          href: address(forum.id, p),
          label: waits[p]
            ? t("moderate.count", { part: t(`moderate.parts.${p}`), count: waits[p] })
            : t(`moderate.parts.${p}`),
          current: p === part,
          testId: `forums-part-${p}`,
        }))}
      />
      <FormError code={query.error} />
      <ForumsNotice done={query.done} />
      {forum.state === "open" ? null : (
        <p className="max-w-prose rounded-md bg-raised px-3 py-2" data-testid="forums-state">
          {t(`states.${forum.state}`)}
          {forum.closedReason ? (
            <span className="block whitespace-pre-wrap break-words pt-1">
              {t("moderate.closedReason", { reason: forum.closedReason })}
            </span>
          ) : null}
        </p>
      )}
    </>
  );
}

export function BackToForum({ forum }: { forum: Pick<SubjectForum, "id" | "name"> }) {
  return <BackLink href={`/forums/${forum.id}`}>{forum.name}</BackLink>;
}
