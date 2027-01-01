// SPDX-License-Identifier: AGPL-3.0-only
// Friends in "Min träning" (P3.25 part E): the consent first, then the
// questions, the friends, how to become friends, what they get to see, what
// one has written to them, and how to stop. A guardian of somebody aged 13–17
// reads. Nobody is asked to have friends, and nothing is counted.
import {
  FRIEND_CODE_HOURS,
  FRIEND_QUESTION_DAYS,
  FRIEND_REFUSAL_DAYS,
  TRAINING_FRIENDS_TEXT_VERSION,
  type TrainingFriends,
} from "@laganda/shared";
import { formatDateTime, personLabel } from "@laganda/ui";
import { BackLink, foldClass, LinkButton, LinkRows } from "@laganda/ui/links";

import {
  ActionForm,
  buttonClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { FriendCode } from "../../../../../components/friend-code.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { TapChoice } from "../../../../../components/tap-choice.tsx";
import {
  BeforeFriends,
  ConsentAgain,
  FRIENDS,
  friendsHref,
  FriendsOf,
  FriendsTabs,
  RemoveFriendComment,
} from "../../../../../components/training-friends.tsx";
import { trainingLabels } from "../../../../../components/training-labels.ts";
import { cardClass } from "../../../../../components/workout-sharing.tsx";
import { resolveTimeZone } from "../../../../../server/context.ts";
import { getMyFriendComments, requireSession } from "../../../../../server/data.ts";
import { siteOrigin } from "../../../../../server/http.ts";
import { friendsPage } from "../../../../../server/training-friends-page.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await trainingLabels()).t("trainingFriends.title") };
}

export default async function FriendsPage({ searchParams }: Props) {
  const [query, { t }] = await Promise.all([searchParams, trainingLabels()]);
  const { person, people, home, other, friends } = await friendsPage(query.person);
  const name = personLabel(person.person);
  const { canChange, sharing } = friends;
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-2">
        <BackLink href={home}>{t("myTraining.title")}</BackLink>
        <PageHeading helpTopic="my-training.friends">{t("trainingFriends.title")}</PageHeading>
        <p className="text-sm text-muted" data-testid="friends-intro">
          {canChange ? t("trainingFriends.intro") : t("trainingFriends.readOnly", { name })}
        </p>
        {canChange && sharing && friends.guardiansRead ? (
          <p className="text-sm" data-testid="friends-guardians-read">
            {t("trainingFriends.guardiansRead")}
          </p>
        ) : null}
      </div>
      {query.saved ? (
        <Notice>
          {t(`trainingFriends.consent.${query.saved === "again" ? "agreed" : "given"}`)}
        </Notice>
      ) : null}
      {query.accepted ? <Notice>{t("trainingFriends.questions.accepted")}</Notice> : null}
      {query.answered ? <Notice>{t("trainingFriends.questions.declined")}</Notice> : null}
      {query.ended ? <Notice>{t("trainingFriends.end.done")}</Notice> : null}
      {query.removed ? <Notice>{t("workoutSharing.comments.removed")}</Notice> : null}
      {query.withdrawn ? <Notice>{t("trainingFriends.withdraw.done")}</Notice> : null}
      <FormError code={query.error} />
      <FriendsOf people={people} person={person} />
      {sharing ? <FriendsTabs other={other} open="friends" /> : null}
      <BeforeFriends friends={friends} person={person} home={home} />
      {sharing ? (
        <>
          {canChange ? <ConsentAgain sharing={sharing} /> : null}
          <Questions friends={friends} name={name} />
          <Friends
            friends={friends}
            name={name}
            other={other}
            from={typeof query.from === "string" ? query.from : null}
          />
          {canChange ? <Become friends={friends} /> : null}
          <Sharing friends={friends} sharing={sharing} name={name} />
          {canChange ? (
            <>
              <Written cursor={typeof query.cursor === "string" ? query.cursor : null} />
              <Withdraw />
            </>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/** At a time: each has a form of its own, and the page has a budget. */
const SHOWN = 10;

type Part = { friends: TrainingFriends; name: string };

const dates = async () => {
  const [{ t, locale }, timeZone] = await Promise.all([trainingLabels(), resolveTimeZone()]);
  const day = (value: string) => formatDateTime(value, { locale, timeZone, dateStyle: "medium" });
  return { t, locale, timeZone, day };
};

/** The questions to answer: a yes and a no each, and what a no means. */
async function Questions({ friends, name }: Part) {
  if (friends.received.length === 0) return null;
  const { t, day } = await dates();
  return (
    <section className="space-y-3" aria-labelledby="friends-received">
      <h2 id="friends-received" className="text-xl font-semibold">
        {friends.canChange
          ? t("trainingFriends.questions.received")
          : t("trainingFriends.questions.receivedWard", { name })}
      </h2>
      <ul className="space-y-3">
        {friends.received.map((q) => (
          <li key={q.id} className={cardClass} data-testid="friend-question">
            <div>
              <p className="font-semibold">{q.person.name}</p>
              <p className="text-sm text-muted">
                {t("trainingFriends.questions.at", { date: day(q.askedAt) })}
              </p>
            </div>
            {friends.canChange ? (
              <ActionForm action="friend-answer" className="flex flex-wrap gap-3">
                <input type="hidden" name="questionId" value={q.id} />
                {(["yes", "no"] as const).map((answer) => (
                  <button
                    key={answer}
                    type="submit"
                    name="answer"
                    value={answer}
                    data-now=""
                    aria-label={t(`trainingFriends.questions.${answer}To`, {
                      name: q.person.name,
                    })}
                    className={answer === "yes" ? buttonClass : secondaryButtonClass}
                    data-testid={`friend-answer-${answer}`}
                  >
                    {t(`trainingFriends.questions.${answer}`)}
                  </button>
                ))}
              </ActionForm>
            ) : null}
          </li>
        ))}
      </ul>
      {friends.canChange ? (
        <p className="text-sm text-muted">{t("trainingFriends.questions.notTold")}</p>
      ) : null}
    </section>
  );
}

/** The friends, and below them those one has asked: when, and nothing about an answer. */
async function Friends({
  friends,
  name,
  other,
  from,
}: Part & {
  other: string | null;
  /** The friend the list goes on from. */
  from: string | null;
}) {
  const { t, day } = await dates();
  const mine = friends.canChange;
  const first = Math.max(
    friends.friends.findIndex((f) => f.personId === from),
    0,
  );
  const next = friends.friends[first + SHOWN];
  return (
    <section className="space-y-4" aria-labelledby="friends-list">
      <h2 id="friends-list" className="text-xl font-semibold">
        {t(mine ? "trainingFriends.friends.title" : "trainingFriends.friends.titleWard")}
      </h2>
      {friends.friends.length === 0 ? (
        <p className="text-muted" data-testid="friends-none">
          {mine
            ? t("trainingFriends.friends.none")
            : t("trainingFriends.friends.noneWard", { name })}
        </p>
      ) : (
        <ul className="space-y-3">
          {friends.friends.slice(first, first + SHOWN).map((f) => (
            <li key={f.personId} className={cardClass} data-testid="friend">
              <div>
                <h3 className="font-semibold">{f.name}</h3>
                <p className="text-sm text-muted">
                  {t("trainingFriends.friends.since", { date: day(f.since) })}
                </p>
              </div>
              <div className="flex flex-wrap items-start gap-3">
                <LinkButton
                  href={friendsHref(other, "/workouts", { friend: f.personId })}
                  data-testid="friend-workouts"
                >
                  {t("trainingFriends.friends.workouts", { name: f.name })}
                </LinkButton>
                {mine ? (
                  <details>
                    <summary className={foldClass} data-testid="friend-end-open">
                      {t("trainingFriends.end.open")}
                    </summary>
                    <ActionForm action="friend-end" className="mt-3 max-w-prose space-y-3">
                      <input type="hidden" name="personId" value={f.personId} />
                      <p className="text-sm">{t("trainingFriends.end.text", { name: f.name })}</p>
                      <p className="text-sm">
                        {t("trainingFriends.end.again", { days: FRIEND_REFUSAL_DAYS })}
                      </p>
                      <button
                        type="submit"
                        className={secondaryButtonClass}
                        data-testid="friend-end"
                      >
                        {t("trainingFriends.end.confirm", { name: f.name })}
                      </button>
                    </ActionForm>
                  </details>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {next ? (
        <LinkButton href={friendsHref(other, "", { from: next.personId })}>
          {t("workoutSharing.leader.more")}
        </LinkButton>
      ) : null}
      {friends.sent.length > 0 ? (
        <div className="space-y-2" data-testid="friends-sent">
          <h3 className="font-semibold">
            {mine
              ? t("trainingFriends.questions.sent")
              : t("trainingFriends.questions.sentWard", { name })}
          </h3>
          <ul className="divide-y divide-border">
            {friends.sent.map((q) => (
              <li key={q.id} className="space-y-2 py-3" data-testid="friend-sent">
                <p>
                  {q.person.name}
                  <span className="block text-sm text-muted">
                    {t("trainingFriends.questions.asked", { date: day(q.askedAt) })}
                  </span>
                </p>
                {mine ? (
                  <details>
                    <summary className={foldClass} data-testid="friend-take-back-open">
                      {t("trainingFriends.questions.takeBack")}
                    </summary>
                    <ActionForm action="friend-end" className="mt-3 max-w-prose space-y-3">
                      <input type="hidden" name="personId" value={q.person.personId} />
                      <input type="hidden" name="asked" value="1" />
                      <p className="text-sm">
                        {t("trainingFriends.questions.takeBackText", { name: q.person.name })}
                      </p>
                      <button
                        type="submit"
                        className={secondaryButtonClass}
                        data-testid="friend-take-back"
                      >
                        {t("trainingFriends.questions.takeBackConfirm")}
                      </button>
                    </ActionForm>
                  </details>
                ) : null}
              </li>
            ))}
          </ul>
          {mine ? (
            <p className="text-sm text-muted">
              {t("trainingFriends.questions.sentAbout", { days: FRIEND_QUESTION_DAYS })}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/** Asking in a team, using a code and showing one's own. */
async function Become({ friends }: { friends: TrainingFriends }) {
  const [{ t, locale, timeZone }, session] = await Promise.all([dates(), requireSession()]);
  // The time is filled in by the browser that has just been given the code.
  const time = "%time%";
  return (
    <section className="space-y-4" aria-labelledby="friends-become">
      <h2 id="friends-become" className="text-xl font-semibold">
        {t("trainingFriends.become")}
      </h2>
      <LinkRows
        items={[
          {
            key: "ask",
            href: `${FRIENDS}/ask`,
            label: t("trainingFriends.ask.title"),
            hint: t("trainingFriends.ask.hint"),
            testId: "friends-ask",
          },
          {
            key: "use",
            href: `${FRIENDS}/code`,
            label: t("trainingFriends.use.title"),
            hint: t("trainingFriends.use.hint"),
            testId: "friends-use-code",
          },
        ]}
      />
      <div className="space-y-3">
        <h3 className="font-semibold">{t("trainingFriends.code.title")}</h3>
        <p className="max-w-prose text-sm">
          {t("trainingFriends.code.about", { hours: FRIEND_CODE_HOURS })}
        </p>
        <p className="max-w-prose text-sm font-medium" data-testid="friend-code-name">
          {t("trainingFriends.code.name")}
        </p>
        <FriendCode
          csrf={session.record.csrf}
          page={`${siteOrigin()}${FRIENDS}/code`}
          until={friends.codeUntil}
          locale={locale}
          timeZone={timeZone}
          labels={{
            show: t("trainingFriends.code.show"),
            until: t("trainingFriends.code.until", { time }),
            once: t("trainingFriends.code.once", { time }),
            scan: t("trainingFriends.code.scan"),
            qr: t("trainingFriends.code.qr"),
            link: t("trainingFriends.code.link"),
            hide: t("trainingFriends.code.hide"),
            failed: t("trainingFriends.code.failed"),
            copy: t("forms.copyWhat", { what: t("trainingFriends.code.link") }),
            copied: t("forms.copied"),
          }}
        />
        <noscript>
          <p className="text-sm">{t("trainingFriends.code.noScript")}</p>
        </noscript>
      </div>
    </section>
  );
}

const SCOPES = ["none", "chosen", "all"] as const;

/** None, one at a time or all from today: one tap, and what a friend then sees. */
async function Sharing({
  friends,
  sharing,
  name,
}: Part & { sharing: NonNullable<TrainingFriends["sharing"]> }) {
  const { t, timeZone, day } = await dates();
  const scope = SCOPES.find((s) => s === sharing.scope) ?? "none";
  const since = sharing.since ? day(sharing.since) : "";
  const outdated = sharing.textVersion !== TRAINING_FRIENDS_TEXT_VERSION;
  return (
    <section className="space-y-4" aria-labelledby="friends-share">
      <h2 id="friends-share" className="text-xl font-semibold">
        {t(friends.canChange ? "trainingFriends.share.title" : "trainingFriends.share.titleWard")}
      </h2>
      {!friends.canChange ? (
        <p data-testid="friends-scope">
          {t(`trainingFriends.share.ward.${scope}`, { name, date: since })}
        </p>
      ) : (
        <>
          {/* With an earlier text the new one, at the top of the page, comes first. */}
          {outdated ? null : (
            <ActionForm action="friends-share" className="space-y-3">
              <input type="hidden" name="timeZone" value={timeZone} />
              <div className="flex flex-wrap gap-3">
                {SCOPES.map((s) => (
                  <TapChoice
                    key={s}
                    name="scope"
                    value={s}
                    chosen={s === scope}
                    testId={`friends-scope-${s}`}
                  >
                    {s === "all" && s === scope && since
                      ? t("trainingFriends.share.scopes.allSince", { date: since })
                      : t(`trainingFriends.share.scopes.${s}`)}
                  </TapChoice>
                ))}
              </div>
            </ActionForm>
          )}
          <p data-testid="friends-scope">{t(`trainingFriends.share.hints.${scope}`)}</p>
          <p className="text-sm text-muted">{t("trainingFriends.share.about")}</p>
        </>
      )}
      <div
        className="space-y-2 rounded-lg border border-dashed border-border p-4 text-sm"
        data-testid="friends-look"
      >
        <h3 className="font-semibold">{t("trainingFriends.look.title")}</h3>
        <p>{t("trainingFriends.look.sees")}</p>
        <p>{t("trainingFriends.look.never")}</p>
      </div>
    </section>
  );
}

/** What one has written to friends, wherever it stands: to delete at any time. */
async function Written({ cursor }: { cursor: string | null }) {
  const [{ t, locale, timeZone }, page] = await Promise.all([dates(), getMyFriendComments(cursor)]);
  return (
    <section className="space-y-3" aria-labelledby="friends-written">
      <h2 id="friends-written" className="text-xl font-semibold">
        {t("trainingFriends.mine.title")}
      </h2>
      {page.items.length === 0 ? (
        <p className="text-sm text-muted">{t("trainingFriends.mine.none")}</p>
      ) : (
        <>
          <p className="text-sm text-muted">{t("trainingFriends.mine.about")}</p>
          <ul className="divide-y divide-border" data-testid="friends-written">
            {page.items.map((c) => (
              <li key={c.id} className="space-y-2 py-3" data-testid="friend-written">
                <p className="max-w-prose whitespace-pre-wrap break-words">{c.text}</p>
                <p className="text-sm text-muted">
                  {[
                    t(`trainingFriends.mine.${c.onOwnWorkout ? "onOwn" : "onFriends"}`),
                    formatDateTime(c.createdAt, {
                      locale,
                      timeZone,
                      dateStyle: "medium",
                      timeStyle: "short",
                    }),
                  ].join(" · ")}
                </p>
                <RemoveFriendComment commentId={c.id} />
              </li>
            ))}
          </ul>
          {page.nextCursor ? (
            <LinkButton href={friendsHref(null, "", { cursor: page.nextCursor })}>
              {t("workoutSharing.leader.more")}
            </LinkButton>
          ) : null}
        </>
      )}
    </section>
  );
}

async function Withdraw() {
  const { t } = await trainingLabels();
  return (
    <details className="max-w-prose">
      <summary className={foldClass} data-testid="friends-withdraw-open">
        {t("trainingFriends.withdraw.title")}
      </summary>
      <ActionForm action="friends-withdraw" className="mt-3 space-y-3">
        <p className="text-sm">{t("trainingFriends.withdraw.text")}</p>
        <button type="submit" className={secondaryButtonClass} data-testid="friends-withdraw">
          {t("trainingFriends.withdraw.confirm")}
        </button>
      </ActionForm>
    </details>
  );
}
