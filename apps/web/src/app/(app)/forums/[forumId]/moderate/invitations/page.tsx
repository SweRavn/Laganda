// SPDX-License-Identifier: AGPL-3.0-only
// The clubs invited to a forum one moderates (P3.42 part C1). An invitation
// reaches those in the club who may start forums; a club that has said no is
// not asked again.
import { FORUM_LIMITS } from "@laganda/shared";
import { LinkRows } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../components/action-form.tsx";
import { MoreOf } from "../../../../../../components/forum-queue.tsx";
import {
  BackToForum,
  moderatedForum,
  ModeratedHead,
} from "../../../../../../components/forums.tsx";
import { one, opsFormats } from "../../../../../../components/ops.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { findForumClubs, getForumInvitedClubs, getForums } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ forumId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("forums.moderate.parts.invitations") };
}

export default async function ForumInvitationsPage({ params, searchParams }: Props) {
  const [{ forumId }, query, t, format] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    opsFormats(),
  ]);
  const asked = one(query.q).trim();
  const { forum, moderation } = await moderatedForum(forumId);
  const [invited, found, { startFrom }] = await Promise.all([
    getForumInvitedClubs(forumId, one(query.cursor) || null),
    asked.length >= 2 ? findForumClubs(forumId, asked) : null,
    getForums("", null),
  ]);
  const here = `/forums/${forum.id}/moderate/invitations`;
  return (
    <div className="max-w-2xl space-y-8" data-testid="forums-invitations">
      <div className="space-y-6">
        <BackToForum forum={forum} />
        <PageHeading helpTopic="forums.invite">
          {t("forums.moderate.parts.invitations")}
        </PageHeading>
        <ModeratedHead forum={forum} moderation={moderation} part="invitations" query={query} />
      </div>

      <section aria-labelledby="invite" className="space-y-3">
        <h2 id="invite" className="text-lg font-semibold">
          {t("forums.moderate.invite")}
        </h2>
        <p className="max-w-prose text-sm text-muted">
          {t("forums.moderate.inviteText", { count: FORUM_LIMITS.invitationsPerDay })}
        </p>
        <form method="get" action={here} role="search" className="flex gap-2">
          <input
            type="search"
            name="q"
            required
            minLength={2}
            maxLength={80}
            defaultValue={asked}
            autoComplete="off"
            aria-label={t("forums.moderate.findClub")}
            placeholder={t("forums.moderate.findClub")}
            className={inputClass}
            data-testid="forums-club-query"
          />
          <button type="submit" className={secondaryButtonClass}>
            {t("forum.search.submit")}
          </button>
        </form>
        {found ? (
          found.items.length === 0 ? (
            <p role="status" className="text-muted">
              {t("forums.moderate.noClub")}
            </p>
          ) : (
            <ul className="divide-y divide-border" data-testid="forums-clubs-found">
              {found.items.map((club) => (
                <li
                  key={club.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2"
                >
                  <span className="min-w-0 break-words">
                    {club.name}
                    {club.town ? (
                      <span className="block text-sm text-muted">{club.town}</span>
                    ) : null}
                  </span>
                  {club.state ? (
                    <span className="text-sm text-muted">
                      {t(`forums.moderate.invited.${club.state}`)}
                    </span>
                  ) : (
                    <ActionForm action="forums-invite">
                      <input type="hidden" name="forumId" value={forum.id} />
                      <input type="hidden" name="clubId" value={club.id} />
                      <button
                        type="submit"
                        className={secondaryButtonClass}
                        aria-label={t("forums.moderate.inviteClub", { club: club.name })}
                      >
                        {t("forums.moderate.inviteButton")}
                      </button>
                    </ActionForm>
                  )}
                </li>
              ))}
            </ul>
          )
        ) : null}
        <LinkRows
          items={startFrom.map((club) => ({
            key: club.id,
            href: `/clubs/${club.id}/nearby`,
            label:
              startFrom.length === 1
                ? t("nearbyClubs.title")
                : t("helpSupport.nearbyFor", { club: club.name }),
          }))}
        />
      </section>

      <section aria-labelledby="invited" className="space-y-2">
        <h2 id="invited" className="text-lg font-semibold">
          {t("forums.moderate.invitedTitle")}
        </h2>
        {invited.items.length === 0 ? (
          <p className="text-muted">{t("forums.moderate.noneInvited")}</p>
        ) : (
          <ul className="divide-y divide-border" data-testid="forums-invited">
            {invited.items.map((club) => (
              <li key={club.id} className="py-2">
                <span className="break-words">{club.name}</span>
                <span className="block text-sm text-muted">
                  {[
                    format.day(club.at),
                    t(`forums.moderate.invited.${club.declined ? "declined" : "invited"}`),
                  ].join(" · ")}
                </span>
              </li>
            ))}
          </ul>
        )}
        <MoreOf base={here} query={{}} cursor={invited.nextCursor} />
      </section>
    </div>
  );
}
