// SPDX-License-Identifier: AGPL-3.0-only
// Who the forum is open to (P3.42 part B, F7): a few clubs that have agreed
// to try it, and all of them only when at least two people moderate.
import { FORUM_MODERATORS_MIN, FORUM_REACHES } from "@laganda/shared";
import { openerClass } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import {
  ClubNoteFields,
  one,
  type OpsPageProps,
  ReasonField,
} from "../../../../../components/ops.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { findOpsForumClubs, getOpsForum } from "../../../../../server/data.ts";

export async function generateMetadata() {
  return { title: (await getTranslations())("ops.forum.settings.title") };
}

/** Lets a club try the forum, or not any more: with what its managers read in their log. */
async function ClubForm({ clubId, tries }: { clubId: string; tries: boolean }) {
  const t = await getTranslations("ops.forum.settings");
  const button = t(tries ? "add" : "remove");
  return (
    <details>
      <summary className={openerClass}>{button}</summary>
      <ActionForm action="ops-forum-club" className="mt-2 max-w-prose space-y-3">
        <input type="hidden" name="clubId" value={clubId} />
        <input type="hidden" name="tries" value={tries ? "1" : "0"} />
        <ClubNoteFields
          defaults={{
            reason: t(tries ? "addReason" : "removeReason"),
            explanation: t(tries ? "addTold" : "removeTold"),
          }}
        />
        <button type="submit" className={buttonClass}>
          {button}
        </button>
      </ActionForm>
    </details>
  );
}

export default async function OpsForumSettingsPage({ searchParams }: OpsPageProps) {
  const query = await searchParams;
  const asked = one(query.q).trim();
  const [t, forum, found] = await Promise.all([
    getTranslations(),
    getOpsForum(),
    asked.length >= 2 ? findOpsForumClubs(asked) : null,
  ]);
  if (!forum) forbidden();
  const few = forum.moderators < FORUM_MODERATORS_MIN;
  return (
    <div className="max-w-2xl space-y-8" data-testid="ops-forum-settings">
      <div className="space-y-2">
        <PageHeading helpTopic="ops.forum">{t("ops.forum.settings.title")}</PageHeading>
        <p className="text-muted">{t("ops.forum.moderators", { count: forum.moderators })}</p>
      </div>
      <FormError code={query.error} />
      {query.done === "saved" ? <Notice>{t("ops.forum.done.saved")}</Notice> : null}
      <ActionForm action="ops-forum-reach" className="space-y-3" testId="ops-forum-reach">
        <fieldset>
          <legend className="text-sm font-medium">{t("ops.forum.settings.reach")}</legend>
          {FORUM_REACHES.map((reach) => (
            <label key={reach} className="flex min-h-11 items-center gap-2">
              <input
                type="radio"
                name="reach"
                value={reach}
                defaultChecked={reach === forum.reach}
                disabled={reach === "everyone" && few && forum.reach !== "everyone"}
              />
              {t(`ops.forum.reach.${reach}`)}
            </label>
          ))}
        </fieldset>
        <ReasonField />
        <button type="submit" className={buttonClass}>
          {t("ops.forum.settings.save")}
        </button>
      </ActionForm>

      <section aria-labelledby="clubs" className="space-y-3">
        <h2 id="clubs" className="text-lg font-semibold">
          {t("ops.forum.settings.clubs")}
        </h2>
        {forum.clubs.length === 0 ? (
          <p className="text-muted">{t("ops.forum.settings.noClubs")}</p>
        ) : (
          <ul className="divide-y divide-border" data-testid="ops-forum-clubs">
            {forum.clubs.map((club) => (
              <li key={club.id} className="space-y-2 py-3">
                <p className="break-words font-medium">{club.name}</p>
                <ClubForm clubId={club.id} tries={false} />
              </li>
            ))}
          </ul>
        )}
        <form method="get" role="search" className="flex gap-2">
          <input
            type="search"
            name="q"
            required
            minLength={2}
            maxLength={80}
            defaultValue={asked}
            aria-label={t("ops.forum.settings.find")}
            placeholder={t("ops.forum.settings.find")}
            className={inputClass}
          />
          <button type="submit" className={secondaryButtonClass}>
            {t("ops.forum.settings.findButton")}
          </button>
        </form>
        {found ? (
          found.items.length === 0 ? (
            <p className="text-muted">{t("ops.forum.settings.none")}</p>
          ) : (
            <ul className="divide-y divide-border" data-testid="ops-forum-found">
              {found.items
                .filter((c) => !c.chosen)
                .map((club) => (
                  <li key={club.id} className="space-y-2 py-3">
                    <p className="break-words font-medium">{club.name}</p>
                    <ClubForm clubId={club.id} tries />
                  </li>
                ))}
            </ul>
          )
        ) : null}
      </section>
    </div>
  );
}
