// SPDX-License-Identifier: AGPL-3.0-only
// Friends in "Min träning" (P3.25 part E): what its pages share. Nothing here
// says that something is held back, that somebody has said no, or how many.
// The words are the app's too.
import { enumKey } from "@laganda/i18n";
import {
  CHAT_REPORT_REASONS,
  type FriendComment,
  TRAINING_FRIENDS_TEXT_VERSION,
  type TrainingFriends,
  type TrainingPerson,
  WORKOUT_COMMENT_MAX,
} from "@laganda/shared";
import { formatDateTime, personLabel } from "@laganda/ui";
import { Choices, foldClass, LinkButton, openerClass, Tabs } from "@laganda/ui/links";
import type { ReactNode } from "react";

import { ActionForm, buttonClass, inputClass, secondaryButtonClass } from "./action-form.tsx";
import { trainingLabels } from "./training-labels.ts";

export const FRIENDS = "/me/training/friends";

/** An address below the friends, for oneself or a child. */
export const friendsHref = (
  other: string | null,
  path = "",
  query: Readonly<Record<string, string>> = {},
) => {
  const params = new URLSearchParams({ ...(other ? { person: other } : {}), ...query });
  return `${FRIENDS}${path}${params.size > 0 ? `?${params}` : ""}`;
};

/** Oneself, or a child who is old enough: each their own friends. */
export async function FriendsOf({
  people,
  person,
  path = "",
}: {
  people: readonly TrainingPerson[];
  person: TrainingPerson;
  path?: string;
}) {
  if (people.length < 2) return null;
  const { t } = await trainingLabels();
  return (
    <Choices aria-label={t("myTraining.people")} data-testid="training-people">
      {people.map((p) => (
        <a
          key={p.person.id}
          href={friendsHref(p.self ? null : p.person.id, path)}
          aria-current={p === person ? "page" : undefined}
        >
          {personLabel(p.person)}
        </a>
      ))}
    </Choices>
  );
}

export async function FriendsTabs({
  other,
  open,
}: {
  other: string | null;
  open: "friends" | "workouts" | "programmes";
}) {
  const { t } = await trainingLabels();
  return (
    <Tabs
      label={t("trainingFriends.title")}
      testId="friends-tabs"
      items={(["friends", "workouts", "programmes"] as const).map((key) => ({
        key,
        href: friendsHref(other, key === "friends" ? "" : `/${key}`),
        label: t(`trainingFriends.tabs.${key}`),
        current: key === open,
      }))}
    />
  );
}

/**
 * What must be in place before one has friends here, or null when it is: old
 * enough, a birth date, "Min träning" itself and the consent.
 */
export async function BeforeFriends({
  friends,
  person,
  home,
  waiting,
}: {
  friends: TrainingFriends;
  person: TrainingPerson;
  home: string;
  /** With a code: what happens to it meanwhile. */
  waiting?: ReactNode;
}) {
  if (friends.sharing) return null;
  const { t } = await trainingLabels();
  if (friends.allowed === "too_young") {
    return <p data-testid="friends-too-young">{t("trainingFriends.tooYoung", { age: 13 })}</p>;
  }
  if (!friends.canChange) {
    return (
      <p className="text-muted" data-testid="friends-ward-none">
        {t("trainingFriends.wardNone", { name: personLabel(person.person) })}
      </p>
    );
  }
  if (friends.allowed !== "yes") {
    return (
      <div className="space-y-3" data-testid="friends-birth-date">
        <p>{t("trainingFriends.birthDate")}</p>
        <LinkButton href="/me/profile">{t("userMenu.profile")}</LinkButton>
      </div>
    );
  }
  if (!person.consentedAt) {
    return (
      <div className="space-y-3" data-testid="friends-needs-training">
        <p>{t("trainingFriends.needConsent")}</p>
        {waiting ? <p>{t("trainingFriends.use.openAgain")}</p> : null}
        <LinkButton href={home}>{t("myTraining.title")}</LinkButton>
      </div>
    );
  }
  return (
    <section
      className="max-w-prose space-y-3 rounded-lg border border-border bg-raised p-4"
      aria-labelledby="friends-consent"
      data-testid="friends-consent"
    >
      <h2 id="friends-consent" className="text-lg font-semibold">
        {t("trainingFriends.consent.title")}
      </h2>
      <p>{t("trainingFriends.consent.what")}</p>
      <p>{t(`trainingFriends.consent.${friends.guardiansRead ? "young" : "adult"}`)}</p>
      {friends.guardiansRead ? <p>{t("trainingFriends.guardiansRead")}</p> : null}
      {waiting}
      <ConsentForm scope="none" />
    </section>
  );
}

/** Whoever has agreed to an earlier text reads the new one; what they show stays as it is. */
export async function ConsentAgain({ sharing }: { sharing: TrainingFriends["sharing"] }) {
  if (!sharing || sharing.textVersion === TRAINING_FRIENDS_TEXT_VERSION) return null;
  const { t } = await trainingLabels();
  return (
    <section
      className="max-w-prose space-y-3 rounded-lg border border-border bg-raised p-4"
      aria-labelledby="friends-consent-again"
      data-testid="friends-consent-again"
    >
      <h2 id="friends-consent-again" className="text-lg font-semibold">
        {t("trainingFriends.consent.changedTitle")}
      </h2>
      <p>{t("trainingFriends.consent.changed")}</p>
      <ConsentForm scope={sharing.scope} again />
    </section>
  );
}

/** The text and the yes: before the first friend, and when the text is another. */
async function ConsentForm({ scope, again }: { scope: string; again?: boolean }) {
  const { t } = await trainingLabels();
  return (
    <ActionForm action="friends-consent" className="space-y-3">
      <input type="hidden" name="textVersion" value={TRAINING_FRIENDS_TEXT_VERSION} />
      <input type="hidden" name="scope" value={scope} />
      {again ? <input type="hidden" name="again" value="1" /> : null}
      <p className="rounded-md border border-border bg-bg p-3 text-sm">
        {t(`consentTexts.training_friends.v${TRAINING_FRIENDS_TEXT_VERSION}`)}
      </p>
      <button type="submit" className={buttonClass} data-testid="friends-consent-give">
        {t("trainingFriends.consent.give")}
      </button>
    </ActionForm>
  );
}

// --- Comments ----------------------------------------------------------------------------------

/**
 * What two friends have written to each other about one workout. `own`: about
 * the reader's own workout, where one may remove what the friend wrote too.
 */
export async function FriendComments({
  comments,
  workoutId,
  own,
  other,
  canWrite,
  young,
  timeZone,
}: {
  comments: readonly FriendComment[];
  workoutId: string;
  own: boolean;
  /** The child it is read for; null: one's own. */
  other: string | null;
  canWrite: boolean;
  /** The two are under 18: a report goes to their club. */
  young: boolean;
  timeZone: string;
}) {
  const { t, locale } = await trainingLabels();
  if (comments.length === 0) return null;
  return (
    <ul className="space-y-3" data-testid="friend-comments">
      {comments.map((c) => {
        const ids = (
          <>
            <input type="hidden" name="workoutId" value={workoutId} />
            <input type="hidden" name="commentId" value={c.id} />
            <input type="hidden" name="own" value={own ? "1" : ""} />
            {other ? <input type="hidden" name="personId" value={other} /> : null}
          </>
        );
        return (
          <li
            key={c.id}
            className="space-y-2 rounded-lg border border-border bg-raised p-3"
            data-testid="friend-comment"
          >
            <p className="text-sm">
              <span className="font-medium">
                {c.mine && !other ? t("workoutSharing.comments.you") : c.author.name}
              </span>
              <span className="text-muted">
                {` · ${formatDateTime(c.createdAt, { locale, timeZone, dateStyle: "medium", timeStyle: "short" })}`}
              </span>
            </p>
            <p className="max-w-prose whitespace-pre-wrap break-words">{c.text}</p>
            <div className="flex flex-wrap items-start gap-3">
              {canWrite && (own || c.mine) ? (
                <RemoveFriendComment commentId={c.id} {...(own ? { workoutId } : {})} />
              ) : null}
              {c.mine ? null : (
                <details>
                  <summary className={foldClass} data-testid="friend-comment-report-open">
                    {t("trainingFriends.report.open")}
                  </summary>
                  <ActionForm action="friend-comment-report" className="mt-2 max-w-prose space-y-3">
                    {ids}
                    <p className="text-sm">
                      {t(`trainingFriends.report.${young ? "club" : "operators"}`)}
                    </p>
                    <p className="text-sm">{t("trainingFriends.report.hidden")}</p>
                    <fieldset className="space-y-2">
                      <legend className="text-sm font-medium">
                        {t("workoutSharing.report.title")}
                      </legend>
                      {CHAT_REPORT_REASONS.map((reason) => (
                        <label key={reason} className="flex items-start gap-3">
                          <input
                            type="radio"
                            name="reason"
                            value={reason}
                            required
                            className="mt-1 size-5 shrink-0"
                          />
                          <span>{t(enumKey("chat.reportReasons", reason))}</span>
                        </label>
                      ))}
                    </fieldset>
                    <label className="block space-y-1 text-sm">
                      <span>{t("workoutSharing.report.note")}</span>
                      <textarea name="note" rows={2} maxLength={1000} className={inputClass} />
                    </label>
                    <button
                      type="submit"
                      className={buttonClass}
                      data-testid="friend-comment-report"
                    >
                      {t("workoutSharing.report.send")}
                    </button>
                  </ActionForm>
                </details>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** With the workout: anything about one's own; without: what one has written oneself. */
export async function RemoveFriendComment({
  commentId,
  workoutId,
}: {
  commentId: string;
  workoutId?: string;
}) {
  const { t } = await trainingLabels();
  return (
    <details>
      <summary className={foldClass} data-testid="friend-comment-remove-open">
        {t("workoutSharing.comments.remove")}
      </summary>
      <ActionForm action="friend-comment-remove" className="mt-2 space-y-2">
        <input type="hidden" name="commentId" value={commentId} />
        {workoutId ? <input type="hidden" name="workoutId" value={workoutId} /> : null}
        <p className="text-sm">{t("trainingFriends.comments.removeText")}</p>
        <button type="submit" className={secondaryButtonClass} data-testid="friend-comment-remove">
          {t("workoutSharing.comments.removeConfirm")}
        </button>
      </ActionForm>
    </details>
  );
}

/** Writes to one friend; who reads it stands above the field, before anything is written. */
export async function WriteFriendComment({
  workoutId,
  friend,
  own,
  guardiansRead,
}: {
  workoutId: string;
  friend: { personId: string; name: string };
  own: boolean;
  guardiansRead: boolean;
}) {
  const { t } = await trainingLabels();
  const { name } = friend;
  return (
    <details>
      <summary className={openerClass} data-testid="friend-comment-open">
        {t("trainingFriends.comments.write", { name })}
      </summary>
      <ActionForm action="friend-comment" className="mt-3 max-w-prose space-y-3" guard>
        <input type="hidden" name="workoutId" value={workoutId} />
        <input type="hidden" name="friendId" value={friend.personId} />
        <input type="hidden" name="own" value={own ? "1" : ""} />
        <p className="text-sm" data-testid="friend-comment-reads">
          {t(`trainingFriends.comments.${guardiansRead ? "readsGuardians" : "reads"}`, { name })}
        </p>
        <label className="block space-y-1">
          <span className="block text-sm font-medium">
            {t("trainingFriends.comments.write", { name })}
          </span>
          <textarea
            name="text"
            rows={3}
            required
            maxLength={WORKOUT_COMMENT_MAX}
            className={inputClass}
            data-testid="friend-comment-text"
          />
        </label>
        <button type="submit" className={buttonClass} data-testid="friend-comment-send">
          {t("workoutSharing.comments.send")}
        </button>
      </ActionForm>
    </details>
  );
}
