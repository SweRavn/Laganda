// SPDX-License-Identifier: AGPL-3.0-only
// Who is in a forum one moderates (P3.42 part C1): names and clubs, for the
// moderators only. Taking somebody away has a reason that they read. More
// people are asked to moderate here, among the members or in one's own club.
import { personLabel } from "@laganda/ui";
import { openerClass } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../components/action-form.tsx";
import { GroundField, ReasonToAuthor } from "../../../../../../components/forum.tsx";
import { MoreOf } from "../../../../../../components/forum-queue.tsx";
import {
  BackToForum,
  memberName,
  moderatedForum,
  ModeratedHead,
} from "../../../../../../components/forums.tsx";
import { one, opsFormats } from "../../../../../../components/ops.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import {
  getForumMembers,
  getForumModeratorsToAsk,
  getForums,
} from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ forumId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("forums.moderate.parts.members") };
}

/** Somebody in one of my clubs: looked for first, then asked with one tap. */
async function AskColleague({
  forumId,
  q,
  clubId,
}: {
  forumId: string;
  q: string;
  clubId: string;
}) {
  const [t, { startFrom }] = await Promise.all([getTranslations(), getForums("", null)]);
  const club = startFrom.find((c) => c.id === clubId) ?? startFrom[0];
  if (!club) return null;
  const found = clubId || q.length >= 2 ? await getForumModeratorsToAsk(club.id, q) : null;
  return (
    <section aria-labelledby="ask" className="space-y-3">
      <h2 id="ask" className="text-lg font-semibold">
        {t("forums.moderate.askTitle")}
      </h2>
      <p className="max-w-prose text-sm text-muted">{t("forums.moderate.askText")}</p>
      <form method="get" role="search" className="space-y-2" data-testid="forums-ask-search">
        {startFrom.length > 1 ? (
          <label className="block space-y-1">
            <span className="block text-sm font-medium">{t("forums.start.club")}</span>
            <select name="club" defaultValue={club.id} className={inputClass}>
              {startFrom.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <input type="hidden" name="club" value={club.id} />
        )}
        <div className="flex gap-2">
          <input
            type="search"
            name="q"
            maxLength={80}
            defaultValue={q}
            autoComplete="off"
            aria-label={t("forums.moderate.askSearch", { club: club.name })}
            placeholder={t("forums.moderate.askName")}
            className={inputClass}
          />
          <button type="submit" className={secondaryButtonClass}>
            {t("forum.search.submit")}
          </button>
        </div>
      </form>
      {found ? (
        found.items.length === 0 ? (
          <p role="status" className="text-muted">
            {t("forums.moderate.askNone")}
          </p>
        ) : (
          <ul className="divide-y divide-border" data-testid="forums-ask-found">
            {found.items.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0 break-words">{personLabel(p)}</span>
                <ActionForm action="forums-ask-moderator">
                  <input type="hidden" name="forumId" value={forumId} />
                  <input type="hidden" name="clubId" value={club.id} />
                  <input type="hidden" name="personId" value={p.id} />
                  <button type="submit" className={secondaryButtonClass}>
                    {t("forums.moderate.ask")}
                  </button>
                </ActionForm>
              </li>
            ))}
          </ul>
        )
      ) : null}
    </section>
  );
}

export default async function ForumMembersPage({ params, searchParams }: Props) {
  const [{ forumId }, query, t, format] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    opsFormats(),
  ]);
  const { forum, moderation } = await moderatedForum(forumId);
  const members = await getForumMembers(forumId, one(query.cursor) || null);
  const here = `/forums/${forum.id}/moderate/members`;
  const id = <input type="hidden" name="forumId" value={forum.id} />;
  return (
    <div className="max-w-2xl space-y-8" data-testid="forums-members">
      <div className="space-y-6">
        <BackToForum forum={forum} />
        <PageHeading helpTopic="forums.members">{t("forums.moderate.parts.members")}</PageHeading>
        <ModeratedHead forum={forum} moderation={moderation} part="members" query={query} />
      </div>

      <section aria-labelledby="members" className="space-y-2">
        <h2 id="members" className="text-lg font-semibold">
          {t("forums.members", { count: moderation.members })}
        </h2>
        <p className="max-w-prose text-sm text-muted">{t("forums.moderate.membersText")}</p>
        <ul className="divide-y divide-border" data-testid="forums-member-list">
          {members.items.map((m) => (
            <li key={m.id} className="space-y-2 py-3" data-testid="forums-member">
              <p className="break-words">
                {memberName(t, m.person)}
                <span className="block text-sm text-muted">
                  {[
                    ...(m.moderator ? [t("forums.moderate.moderator")] : []),
                    t("forums.moderate.since", { date: format.day(m.since) }),
                  ].join(" · ")}
                </span>
              </p>
              {/* One moderator does not take away another (ADR 0104). */}
              {m.moderator ? null : (
                <details>
                  <summary className={openerClass}>{t("forum.post.actions")}</summary>
                  <div className="mt-2 max-w-prose space-y-4">
                    {m.person ? (
                      <ActionForm action="forums-ask-moderator">
                        {id}
                        <input type="hidden" name="memberId" value={m.id} />
                        <button type="submit" className={secondaryButtonClass}>
                          {t("forums.moderate.askMember")}
                        </button>
                      </ActionForm>
                    ) : null}
                    <ActionForm
                      action="forums-take-away"
                      className="space-y-3"
                      testId="forums-take-away"
                    >
                      {id}
                      <input type="hidden" name="memberId" value={m.id} />
                      <p className="font-medium">{t("forums.moderate.takeAway")}</p>
                      <p className="text-sm">{t("forums.moderate.takeAwayText")}</p>
                      <GroundField />
                      <ReasonToAuthor label={t("forums.moderate.toPerson")} />
                      <button type="submit" className={buttonClass}>
                        {t("forums.moderate.takeAway")}
                      </button>
                    </ActionForm>
                  </div>
                </details>
              )}
            </li>
          ))}
        </ul>
        <MoreOf base={here} query={{}} cursor={members.nextCursor} />
      </section>

      {moderation.asked.length > 0 ? (
        <section aria-labelledby="asked" className="space-y-2">
          <h2 id="asked" className="text-lg font-semibold">
            {t("forums.moderate.asked")}
          </h2>
          <ul className="divide-y divide-border" data-testid="forums-asked-list">
            {moderation.asked.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="min-w-0 break-words">
                  {memberName(t, a.person)}
                  <span className="block text-sm text-muted">{format.day(a.at)}</span>
                </span>
                <ActionForm action="forums-question-back">
                  {id}
                  <input type="hidden" name="namingId" value={a.id} />
                  <button type="submit" className={secondaryButtonClass}>
                    {t("forums.moderate.questionBack")}
                  </button>
                </ActionForm>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <AskColleague forumId={forum.id} q={one(query.q).trim()} clubId={one(query.club)} />

      <details data-testid="forums-step-down">
        <summary className={openerClass}>{t("forums.moderate.stepDown")}</summary>
        <ActionForm action="forums-step-down" className="mt-2 max-w-prose space-y-3">
          {id}
          <p className="text-sm">
            {t(
              moderation.moderators > 1
                ? "forums.moderate.stepDownText"
                : "forums.moderate.stepDownLast",
            )}
          </p>
          <button type="submit" className={secondaryButtonClass}>
            {t("forums.moderate.stepDown")}
          </button>
        </ActionForm>
      </details>
    </div>
  );
}
