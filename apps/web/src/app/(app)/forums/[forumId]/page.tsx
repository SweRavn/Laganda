// SPDX-License-Identifier: AGPL-3.0-only
// One forum (P3.42 part C1): what it is about and who moderates it, the way
// in for whoever is not in it, and what is written there for whoever reads it.
// How many are in it is for its members; who they are only for its moderators.
import { FORUM_SUBJECT_THREAD_KINDS, FORUM_TITLE_MAX, type SubjectForum } from "@laganda/shared";
import { BackLink, LinkButton, openerClass, Tabs } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../components/action-form.tsx";
import { FormError } from "../../../../components/form-error.tsx";
import { ForumStopped, ThreadRows } from "../../../../components/forum.tsx";
import { ForumChatRow } from "../../../../components/forum-chat.tsx";
import {
  forumFacts,
  ForumsNotice,
  memberName,
  ModeratorGuide,
} from "../../../../components/forums.tsx";
import { one } from "../../../../components/ops.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { PlainText } from "../../../../components/support.tsx";
import {
  getForumModeration,
  getForumThreads,
  getSubjectForum,
  searchForum,
} from "../../../../server/data.ts";

type Props = {
  params: Promise<{ forumId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Pick<Props, "params">) {
  return { title: (await getSubjectForum((await params).forumId)).name };
}

const box = "space-y-3 rounded-lg border border-border p-4";
const ForumId = ({ forum }: { forum: SubjectForum }) => (
  <input type="hidden" name="forumId" value={forum.id} />
);

/** Asked to moderate it: what that means, and yes or no with one tap. */
async function Asked({ forum }: { forum: SubjectForum }) {
  const t = await getTranslations("forums.asked");
  return (
    <section aria-labelledby="asked" className={box} data-testid="forums-asked">
      <h2 id="asked" className="text-lg font-semibold">
        {t("title")}
      </h2>
      <ModeratorGuide />
      <ActionForm action="forums-answer-naming" className="flex flex-wrap gap-2">
        <ForumId forum={forum} />
        <button type="submit" name="accept" value="1" className={buttonClass}>
          {t("yes")}
        </button>
        <button type="submit" name="accept" value="0" className={secondaryButtonClass}>
          {t("no")}
        </button>
      </ActionForm>
    </section>
  );
}

/** The way in: at once, by asking, or for a club that is invited. */
async function WayIn({ forum }: { forum: SubjectForum }) {
  const t = await getTranslations("forums.join");
  if (forum.request) {
    return (
      <section aria-label={t("title")} className={box} data-testid="forums-request">
        <p>{t(forum.request === "waiting" ? "waiting" : "refused")}</p>
        {forum.request === "waiting" ? (
          <ActionForm action="forums-request-back">
            <ForumId forum={forum} />
            <button type="submit" className={secondaryButtonClass}>
              {t("takeBack")}
            </button>
          </ActionForm>
        ) : null}
      </section>
    );
  }
  const open = forum.state === "open" || forum.state === "unmoderated";
  // Nobody with a protected identity is a member; whoever is asked to moderate becomes one so.
  const may = open && forum.stop !== "protected" && !forum.askedToModerate;
  if (!may || forum.joinFrom.length === 0) return null;
  const invited = forum.invitations.map((i) => i.club.id);
  const asks = (clubId: string) => forum.entry !== "open" && !invited.includes(clubId);
  const several = forum.joinFrom.length > 1;
  const only = forum.joinFrom[0]!;
  return (
    <section aria-labelledby="join" className={box} data-testid="forums-join">
      <h2 id="join" className="text-lg font-semibold">
        {t("title")}
      </h2>
      <ul className="max-w-prose list-disc space-y-1 pl-6 text-sm">
        <li>{several ? t("shownChosen") : t("shown", { club: only.name })}</li>
        <li>{t("others")}</li>
        <li>{t("leave")}</li>
      </ul>
      <ActionForm action="forums-join" className="flex flex-wrap gap-2">
        <ForumId forum={forum} />
        {forum.joinFrom.map((club, i) => (
          <button
            key={club.id}
            type="submit"
            name="clubId"
            value={club.id}
            className={i === 0 ? buttonClass : secondaryButtonClass}
          >
            {several
              ? t(asks(club.id) ? "askFrom" : "nowFrom", { club: club.name })
              : t(asks(club.id) ? "ask" : "now")}
          </button>
        ))}
      </ActionForm>
    </section>
  );
}

/** Invitations to clubs that the reader answers for. */
async function Invited({ forum }: { forum: SubjectForum }) {
  const t = await getTranslations("forums.invited");
  return forum.invitations.map(({ id, club }) => (
    <section key={id} aria-label={t("title", { club: club.name })} className={box}>
      <p>{t("title", { club: club.name })}</p>
      <ActionForm action="forums-decline-invitation" testId="forums-decline">
        <input type="hidden" name="clubId" value={club.id} />
        <input type="hidden" name="invitationId" value={id} />
        <button type="submit" className={secondaryButtonClass}>
          {t("decline")}
        </button>
      </ActionForm>
    </section>
  ));
}

async function Threads({
  forum,
  query,
}: {
  forum: SubjectForum;
  query: Record<string, string | string[] | undefined>;
}) {
  const kind = FORUM_SUBJECT_THREAD_KINDS.find((k) => k === one(query.kind)) ?? null;
  const asked = one(query.q).trim().slice(0, FORUM_TITLE_MAX);
  const [t, threads] = await Promise.all([
    getTranslations(),
    asked
      ? searchForum(forum.id, asked, false)
      : getForumThreads(forum.id, kind ?? "", "latest", one(query.cursor) || null),
  ]);
  const here = `/forums/${forum.id}`;
  return (
    <>
      <form method="get" action={here} role="search" className="flex gap-2">
        <input
          type="search"
          name="q"
          required
          defaultValue={asked}
          maxLength={FORUM_TITLE_MAX}
          autoComplete="off"
          aria-label={t("forum.search.label")}
          placeholder={t("forum.search.label")}
          className={inputClass}
          data-testid="forum-query"
        />
        <button type="submit" className={secondaryButtonClass}>
          {t("forum.search.submit")}
        </button>
      </form>
      <Tabs
        label={forum.name}
        items={([null, ...FORUM_SUBJECT_THREAD_KINDS] as const).map((k) => ({
          key: k ?? "all",
          href: k ? `${here}?kind=${k}` : here,
          label: t(k === "conversation" ? "forums.list.conversation" : `forum.list.${k ?? "all"}`),
          current: !asked && k === kind,
        }))}
      />
      {asked ? (
        <p role="status" className="text-muted">
          {threads.items.length > 0
            ? t("forum.search.found", { count: threads.items.length, words: asked })
            : t("forums.search.noThreads")}
        </p>
      ) : threads.items.length === 0 ? (
        <p className="text-muted">{t("forum.list.empty")}</p>
      ) : null}
      <ThreadRows threads={threads.items} />
      {threads.nextCursor && !asked ? (
        <LinkButton
          href={`${here}?${new URLSearchParams({
            ...(kind ? { kind } : {}),
            cursor: threads.nextCursor,
          })}`}
        >
          {t("forum.list.more")}
        </LinkButton>
      ) : null}
    </>
  );
}

export default async function SubjectForumPage({ params, searchParams }: Props) {
  const [{ forumId }, query, t] = await Promise.all([params, searchParams, getTranslations()]);
  const forum = await getSubjectForum(forumId);
  const waits = forum.moderates ? await getForumModeration(forumId) : null;
  const waiting = waits ? waits.reports + waits.objections + waits.requests : 0;
  // Whoever is not in it has the way in instead.
  const stopped = forum.stop !== null && forum.stop !== "not_member";
  return (
    <div className="max-w-2xl space-y-6" data-testid="forums-forum">
      <BackLink href="/forums">{t("forums.title")}</BackLink>
      <div className="space-y-2">
        <PageHeading helpTopic="forums.one" className="break-words text-2xl font-semibold">
          {forum.name}
        </PageHeading>
        <p className="break-words text-sm text-muted">
          {[
            ...forumFacts(t, forum),
            ...(forum.members === null ? [] : [t("forums.members", { count: forum.members })]),
          ].join(" · ")}
        </p>
        <PlainText>{forum.description}</PlainText>
        {forum.moderators.length > 0 ? (
          <p className="break-words text-sm text-muted" data-testid="forums-moderators">
            {t("forums.moderatedBy")} {forum.moderators.map((m) => memberName(t, m)).join(" · ")}
          </p>
        ) : null}
      </div>
      <FormError code={query.error} />
      <ForumsNotice done={query.done} />
      {forum.askedToModerate ? <Asked forum={forum} /> : null}
      {stopped ? (
        <ForumStopped forum={forum} />
      ) : forum.state === "open" ? null : (
        <p className="max-w-prose rounded-md bg-raised px-3 py-2">
          {t(`forums.states.${forum.state}`)}
        </p>
      )}
      {forum.member ? null : (
        <>
          <WayIn forum={forum} />
          <Invited forum={forum} />
        </>
      )}
      {forum.moderates || (forum.reads && !forum.stop) ? (
        <div className="flex flex-wrap gap-2">
          {forum.reads && !forum.stop ? (
            <LinkButton href={`/forums/${forum.id}/new`} look="primary" data-testid="forum-new">
              {t("forum.new.title")}
            </LinkButton>
          ) : null}
          {forum.moderates ? (
            <LinkButton href={`/forums/${forum.id}/moderate`} data-testid="forums-moderate">
              {waiting > 0
                ? t("forums.moderate.count", { part: t("forums.moderate.title"), count: waiting })
                : t("forums.moderate.title")}
            </LinkButton>
          ) : null}
        </div>
      ) : null}
      <ForumChatRow forum={forum} />
      {forum.reads ? <Threads forum={forum} query={query} /> : null}
      {forum.member ? (
        <details data-testid="forums-leave">
          <summary className={openerClass}>{t("forums.leave.title")}</summary>
          <ActionForm action="forums-leave" className="mt-2 max-w-prose space-y-3">
            <ForumId forum={forum} />
            <p className="text-sm">
              {t(forum.moderates ? "forums.leave.moderator" : "forums.leave.text")}
            </p>
            <button type="submit" className={secondaryButtonClass}>
              {t("forums.leave.title")}
            </button>
          </ActionForm>
        </details>
      ) : null}
    </div>
  );
}
