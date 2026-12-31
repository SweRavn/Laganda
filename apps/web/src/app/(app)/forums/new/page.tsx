// SPDX-License-Identifier: AGPL-3.0-only
// Starting a forum (P3.42 part C1), in two steps that need no JavaScript:
// first the name, then the forums with a name like it, so that two small ones
// about the same thing are not started, and only below them the rest.
import { FORUM_NAME_MAX, FORUM_NAME_MIN } from "@laganda/shared";
import { personLabel } from "@laganda/ui";
import { BackLink, TextLink } from "@laganda/ui/links";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass, inputClass } from "../../../../components/action-form.tsx";
import { FormError } from "../../../../components/form-error.tsx";
import {
  AboutFields,
  EntryFields,
  ForumRows,
  ModeratorGuide,
} from "../../../../components/forums.tsx";
import { one } from "../../../../components/ops.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import {
  formDraft,
  getForumModeratorsToAsk,
  getForums,
  getForumsLike,
} from "../../../../server/data.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await getTranslations())("forums.start.title") };
}

/** Somebody to ask at once: a forum is not open until a second one has said yes. */
async function Colleagues({ clubId, chosen }: { clubId: string; chosen: string }) {
  const [t, people] = await Promise.all([
    getTranslations("forums.start"),
    getForumModeratorsToAsk(clubId, ""),
  ]);
  return (
    <label className="block space-y-1">
      <span className="block text-sm font-medium">{t("colleague")}</span>
      <select name="moderatorPersonId" defaultValue={chosen} className={inputClass}>
        <option value="">{t("colleagueLater")}</option>
        {people.items.map((p) => (
          <option key={p.id} value={p.id}>
            {personLabel(p)}
          </option>
        ))}
      </select>
      <span className="block text-xs text-muted">{t("colleagueHelp")}</span>
    </label>
  );
}

export default async function StartForumPage({ searchParams }: Props) {
  const query = await searchParams;
  const [t, { startFrom }, draft] = await Promise.all([
    getTranslations(),
    getForums("", null),
    formDraft("forums-start", query),
  ]);
  if (startFrom.length === 0) notFound();
  const name = one(query.name).trim().slice(0, FORUM_NAME_MAX);
  const club = startFrom.find((c) => c.id === one(query.club)) ?? startFrom[0]!;
  const heading = (
    <>
      <BackLink href="/forums">{t("forums.title")}</BackLink>
      <PageHeading helpTopic="forums.start">{t("forums.start.title")}</PageHeading>
    </>
  );
  if (name.length < FORUM_NAME_MIN) {
    return (
      <div className="max-w-2xl space-y-6">
        {heading}
        <ModeratorGuide />
        <form
          method="get"
          action="/forums/new"
          className="space-y-4"
          data-testid="forums-start-name"
        >
          <label className="block space-y-1">
            <span className="block text-sm font-medium">{t("forums.fields.name")}</span>
            <input
              name="name"
              required
              minLength={FORUM_NAME_MIN}
              maxLength={FORUM_NAME_MAX}
              defaultValue={name}
              autoComplete="off"
              className={inputClass}
            />
            <span className="block text-xs text-muted">{t("forums.start.nameHelp")}</span>
          </label>
          {startFrom.length > 1 ? (
            <label className="block space-y-1">
              <span className="block text-sm font-medium">{t("forums.start.club")}</span>
              <select name="club" required defaultValue={club.id} className={inputClass}>
                {startFrom.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <button type="submit" className={buttonClass}>
            {t("forum.new.next")}
          </button>
        </form>
      </div>
    );
  }
  const alike = await getForumsLike(name);
  const typed = (field: string) => draft?.get(field)?.[0] ?? "";
  return (
    <div className="max-w-2xl space-y-6" data-testid="forums-start-page">
      {heading}
      <section
        aria-labelledby="alike"
        className="space-y-2 rounded-lg border border-border bg-raised p-4"
        data-testid="forums-alike"
      >
        <h2 id="alike" className="text-lg font-semibold">
          {t("forums.start.alike")}
        </h2>
        {alike.items.length === 0 ? (
          <p className="text-muted">{t("forums.start.noneAlike")}</p>
        ) : (
          <ForumRows forums={alike.items} testId="forums-alike-list" />
        )}
      </section>
      <FormError code={query.error} />
      <ActionForm
        action="forums-start"
        className="space-y-4"
        testId="forums-start-form"
        draft="forums-start"
      >
        <input type="hidden" name="clubId" value={club.id} />
        <p className="max-w-prose text-sm">
          {t("forums.start.shown", { club: club.name })}{" "}
          {startFrom.length > 1 ? (
            <TextLink href="/forums/new">{t("forums.start.otherClub")}</TextLink>
          ) : null}
        </p>
        <AboutFields value={(field) => typed(field) || (field === "name" ? name : "")} />
        <EntryFields chosen={typed("entry")} />
        <Colleagues clubId={club.id} chosen={typed("moderatorPersonId")} />
        <button type="submit" className={buttonClass}>
          {t("forums.start.send")}
        </button>
      </ActionForm>
    </div>
  );
}
