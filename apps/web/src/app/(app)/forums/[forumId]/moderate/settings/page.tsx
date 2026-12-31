// SPDX-License-Identifier: AGPL-3.0-only
// What a forum is about and who gets in (P3.42 part C1). The way in is saved
// with one tap; it is never opened wider once somebody has written, since they
// wrote for the members. What an operator has closed stays as it is.
import { FORUM_ENTRIES } from "@laganda/shared";
import { openerClass } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  secondaryButtonClass,
} from "../../../../../../components/action-form.tsx";
import { ForumChatSwitch } from "../../../../../../components/forum-chat.tsx";
import {
  AboutFields,
  BackToForum,
  moderatedForum,
  ModeratedHead,
} from "../../../../../../components/forums.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { TapChoice } from "../../../../../../components/tap-choice.tsx";

type Props = {
  params: Promise<{ forumId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("forums.moderate.parts.settings") };
}

export default async function ForumSettingsPage({ params, searchParams }: Props) {
  const [{ forumId }, query, t] = await Promise.all([params, searchParams, getTranslations()]);
  const { forum, moderation } = await moderatedForum(forumId);
  const id = <input type="hidden" name="forumId" value={forum.id} />;
  const mayChange = forum.state !== "closed_by_operator";
  const closed = forum.state === "closed";
  return (
    <div className="max-w-2xl space-y-8" data-testid="forums-settings">
      <div className="space-y-6">
        <BackToForum forum={forum} />
        <PageHeading helpTopic="forums.settings">{t("forums.moderate.parts.settings")}</PageHeading>
        <ModeratedHead forum={forum} moderation={moderation} part="settings" query={query} />
      </div>
      {mayChange ? (
        <>
          <section aria-labelledby="entry" className="space-y-3">
            <h2 id="entry" className="text-lg font-semibold">
              {t("forums.fields.entry")}
            </h2>
            <ActionForm action="forums-entry" className="flex flex-wrap gap-2">
              {id}
              {FORUM_ENTRIES.map((entry) => (
                <TapChoice
                  key={entry}
                  name="entry"
                  value={entry}
                  chosen={entry === forum.entry}
                  testId={`forums-entry-${entry}`}
                >
                  {t(`forums.entries.${entry}`)}
                </TapChoice>
              ))}
            </ActionForm>
            <p className="max-w-prose text-sm">{t(`forums.entryHelp.${forum.entry}`)}</p>
            <p className="max-w-prose text-sm text-muted">{t("forums.moderate.entryText")}</p>
            {forum.entry === "open" ? null : (
              <p className="max-w-prose text-sm text-muted">{t("forums.chat.entryText")}</p>
            )}
          </section>

          <ForumChatSwitch forum={forum} />

          <section aria-labelledby="about" className="space-y-3">
            <h2 id="about" className="text-lg font-semibold">
              {t("forums.moderate.about")}
            </h2>
            <ActionForm
              action="forums-change"
              className="space-y-4"
              testId="forums-change-form"
              guard
            >
              {id}
              <AboutFields value={(field) => forum[field] ?? ""} />
              <button type="submit" className={buttonClass}>
                {t("forum.post.save")}
              </button>
            </ActionForm>
          </section>

          <section aria-labelledby="close" className="space-y-3">
            <h2 id="close" className="text-lg font-semibold">
              {t(closed ? "forums.moderate.openTitle" : "forums.moderate.closeTitle")}
            </h2>
            <ActionForm
              action={closed ? "forums-open" : "forums-close"}
              className="max-w-prose space-y-3"
              testId="forums-close"
            >
              {id}
              <p className="text-sm">
                {t(closed ? "forums.moderate.openText" : "forums.moderate.closeText")}
              </p>
              <button type="submit" className={secondaryButtonClass}>
                {t(closed ? "forums.moderate.openTitle" : "forums.moderate.closeTitle")}
              </button>
            </ActionForm>
          </section>
        </>
      ) : null}
      {moderation.canDelete ? (
        <details data-testid="forums-delete">
          <summary className={openerClass}>{t("forums.moderate.delete")}</summary>
          <ActionForm action="forums-delete" className="mt-2 max-w-prose space-y-3">
            {id}
            <p className="text-sm">{t("forums.moderate.deleteText")}</p>
            <button type="submit" className={secondaryButtonClass}>
              {t("forums.moderate.delete")}
            </button>
          </ActionForm>
        </details>
      ) : null}
    </div>
  );
}
