// SPDX-License-Identifier: AGPL-3.0-only
// Sharing workouts with a team's leaders (P3.25 part D): the parts its pages
// share: who reads, what they see, a workout as a leader sees it, the choice
// in two steps and the comments. The words are the app's too.
import { enumKey } from "@laganda/i18n";
import {
  CHAT_REPORT_REASONS,
  DEFAULT_SHARE_KINDS,
  HEALTH_SHARE_KINDS,
  SHARE_KINDS,
  type SharedWorkout,
  type SharedWorkoutDetail,
  type ShareKind,
  type TrainingShare,
  WORKOUT_COMMENT_MAX,
  type WorkoutComment,
} from "@laganda/shared";
import { formatDateTime, PersonName } from "@laganda/ui";
import { foldClass, LinkButton, openerClass } from "@laganda/ui/links";
import type { ReactNode } from "react";

import { getWorkoutAsShared } from "../server/data.ts";
import { ActionForm, buttonClass, inputClass, secondaryButtonClass } from "./action-form.tsx";
import { setLabels } from "./exercises.tsx";
import { WorkoutSplits } from "./splits.tsx";
import { trainingLabels } from "./training-labels.ts";

export const SHARING = "/me/training/sharing";
export const cardClass = "space-y-3 rounded-lg border border-border bg-raised p-4";

export const sharingHref = (person: string | null, groupId?: string) =>
  `${SHARING}${groupId ? `/${groupId}` : ""}${person ? `?person=${person}` : ""}`;

/** The words of sharing, in the reader's language. */
export async function sharingLabels() {
  const labels = await trainingLabels();
  const { t, locale } = labels;
  const list = new Intl.ListFormat(locale, { type: "conjunction" });
  return {
    ...labels,
    names: (values: readonly string[]) => list.format(values),
    /** "sträcka och tid, puls och hur det kändes" */
    kinds: (kinds: readonly string[]) =>
      list.format(
        kinds.map((k) => {
          const key = enumKey("workoutSharing.kindsShort", k);
          return t(key === "common.other" ? "workoutSharing.kindsShort.other" : key);
        }),
      ),
    day: (value: string) =>
      new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(
        new Date(`${value}T00:00:00Z`),
      ),
  };
}

/** Who can read what is shared, by name: before the choice and after it. */
export async function ShareLeaders({
  share,
  told = true,
}: {
  share: Pick<TrainingShare, "leaders" | "leadersHidden">;
  /** The reader is the one who hears of a new leader: not the guardian of an older child. */
  told?: boolean;
}) {
  const { t } = await sharingLabels();
  const { leaders, leadersHidden } = share;
  return (
    <div className="space-y-1 text-sm" data-testid="share-leaders">
      <p className="font-medium">{t("workoutSharing.leaders.title")}</p>
      {leaders.length === 0 && leadersHidden === 0 ? (
        <p>{t("workoutSharing.leaders.none")}</p>
      ) : (
        <ul>
          {leaders.map((p) => (
            <li key={p.id}>
              <PersonName person={p} protectedLabel={t("protected.tooltip")} />
            </li>
          ))}
          {leadersHidden > 0 ? (
            <li>
              {leaders.length > 0
                ? t("workoutSharing.leaders.more", { count: leadersHidden })
                : t("workoutSharing.leaders.hidden", { count: leadersHidden })}
            </li>
          ) : null}
        </ul>
      )}
      <p className="text-muted">{t("workoutSharing.leaders.only")}</p>
      {told ? <p className="text-muted">{t("workoutSharing.leaders.new")}</p> : null}
    </div>
  );
}

/** What a leader sees of a workout. What is not there is not mentioned. */
export async function SharedWorkoutBody({ workout }: { workout: SharedWorkoutDetail }) {
  const [{ t, facts }, { sets }] = await Promise.all([sharingLabels(), setLabels()]);
  const rows = [
    ...facts(workout),
    ...(workout.feeling
      ? [
          {
            label: t("myTraining.facts.feeling"),
            value: t(enumKey("myTraining.feelings", workout.feeling)),
          },
        ]
      : []),
  ];
  return (
    <div className="space-y-4" data-testid="shared-workout">
      {rows.length > 0 ? (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {rows.map((f) => (
            <div key={f.label} className="rounded-lg border border-border bg-raised p-3">
              <dt className="text-sm text-muted">{f.label}</dt>
              <dd className="font-semibold">{f.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {workout.exercises.length > 0 ? (
        <ul className="space-y-3">
          {workout.exercises.map((e, i) => (
            <li key={i} className="break-words">
              <span className="font-medium">{e.name ?? t("myTraining.exercises.hidden")}</span>
              <span className="block text-sm text-muted">{sets(e.sets)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <WorkoutSplits form={workout.form} splits={workout.splits} />
    </div>
  );
}

/** "Löpning · 12 maj 2026": what a shared workout is called. */
export async function sharedTitle(workout: Pick<SharedWorkout, "form" | "day">) {
  const { formName, day } = await sharingLabels();
  return { form: formName(workout.form), day: day(workout.day) };
}

/** "Så här ser tränaren det": a real workout, exactly as the API would give it. */
export async function SharePreview({
  workoutId,
  kinds,
  example = false,
}: {
  workoutId: string | null;
  kinds: readonly string[];
  /** One of the person's workouts, for a choice that is about many. */
  example?: boolean;
}) {
  const { t } = await sharingLabels();
  const workout = workoutId ? await getWorkoutAsShared(workoutId, kinds) : null;
  const title = workout ? await sharedTitle(workout) : null;
  return (
    <section className="space-y-3" aria-labelledby="share-preview" data-testid="share-preview">
      <h2 id="share-preview" className="text-lg font-semibold">
        {t("workoutSharing.preview.title")}
      </h2>
      {workout && title ? (
        <>
          {example ? (
            <p className="text-sm text-muted">{t("workoutSharing.preview.example")}</p>
          ) : null}
          <div className="space-y-3 rounded-lg border border-dashed border-border p-4">
            <p>
              <PersonName person={workout.person} protectedLabel={t("protected.tooltip")} />
              <span className="block text-sm text-muted">{`${title.form} · ${title.day}`}</span>
            </p>
            <SharedWorkoutBody workout={workout} />
          </div>
        </>
      ) : (
        <p className="text-sm text-muted">{t("workoutSharing.preview.none")}</p>
      )}
    </section>
  );
}

// --- The choice, in two steps ----------------------------------------------------

export type Query = Record<string, string | string[] | undefined>;

/** The kinds in the page's address, or null when nothing has been chosen there. */
export function kindsIn(query: Query): ShareKind[] | null {
  if (query.step !== "review") return null;
  const chosen = [query.kinds ?? []].flat();
  return SHARE_KINDS.filter((k) => k === "basic" || chosen.includes(k));
}

/** Those that say something about one's health and that are new: asked once more. */
export const newHealthKinds = (kinds: readonly string[], before: readonly string[]) =>
  HEALTH_SHARE_KINDS.filter((k) => kinds.includes(k) && !before.includes(k));

/** What the leaders may see: a switch each, the basics always. */
export async function KindFields({ chosen }: { chosen: readonly string[] | null }) {
  const { t } = await sharingLabels();
  const on = chosen ?? DEFAULT_SHARE_KINDS;
  return (
    <fieldset className="space-y-3">
      <legend className="text-lg font-semibold">{t("workoutSharing.choose.kinds")}</legend>
      <p className="text-sm">
        <span className="font-medium">{t("workoutSharing.kinds.basic")}</span>
        <span className="block text-muted">{t("workoutSharing.choose.always")}</span>
      </p>
      {SHARE_KINDS.filter((k) => k !== "basic").map((kind) => (
        <label key={kind} className="flex items-start gap-3">
          <input
            type="checkbox"
            name="kinds"
            value={kind}
            defaultChecked={on.includes(kind)}
            className="mt-1 size-5 shrink-0"
            data-testid={`share-kind-${kind}`}
          />
          <span>
            {t(`workoutSharing.kinds.${kind}`)}
            {kind === "exercise_names" || kind === "pulse" || kind === "feeling" ? (
              <span className="block text-sm text-muted">
                {t(`workoutSharing.kindHints.${kind}`)}
              </span>
            ) : null}
          </span>
        </label>
      ))}
      <p className="text-sm text-muted">{t("workoutSharing.choose.never")}</p>
    </fieldset>
  );
}

/** Pulse and how it felt: a yes of their own, or without them. */
export async function HealthQuestion({
  asked,
  group,
  without,
}: {
  asked: readonly string[];
  group: string;
  /** The same step without these kinds. */
  without: string;
}) {
  if (asked.length === 0) return null;
  const { t } = await sharingLabels();
  const what = asked.length > 1 ? "both" : asked[0]!;
  return (
    <section
      className="space-y-3 rounded-lg border border-border bg-bg p-4"
      aria-labelledby="share-health"
      data-testid="share-health"
    >
      <h2 id="share-health" className="font-semibold">
        {t("workoutSharing.health.title")}
      </h2>
      <p className="text-sm">{t("workoutSharing.health.text", { what, group })}</p>
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          name="confirmHealth"
          value="1"
          required
          className="mt-1 size-5 shrink-0"
          data-testid="share-health-yes"
        />
        <span>{t("workoutSharing.health.yes", { what })}</span>
      </label>
      <LinkButton href={without} data-testid="share-health-no">
        {t("workoutSharing.health.no")}
      </LinkButton>
    </section>
  );
}

// --- Comments ----------------------------------------------------------------------

/**
 * What was written between a person and a team's leaders. `as`: from which
 * side the reader reads, which decides the address of what one does.
 */
export async function WorkoutCommentList({
  comments,
  workoutId,
  groupId,
  as,
  canRemove,
  timeZone,
}: {
  comments: readonly WorkoutComment[];
  workoutId: string;
  groupId: string;
  as: "leader" | "person";
  canRemove: boolean;
  timeZone: string;
}) {
  const { t, locale } = await sharingLabels();
  if (comments.length === 0) {
    return <p className="text-sm text-muted">{t("workoutSharing.comments.none")}</p>;
  }
  const role = (writtenAs: string) =>
    writtenAs === "leader" || writtenAs === "person" || writtenAs === "guardian"
      ? [t(`workoutSharing.comments.as.${writtenAs}`)]
      : [];
  return (
    <ul className="space-y-3" data-testid="workout-comments">
      {comments.map((c) => {
        const ids = (
          <>
            <input type="hidden" name="workoutId" value={workoutId} />
            <input type="hidden" name="groupId" value={groupId} />
            <input type="hidden" name="commentId" value={c.id} />
            <input type="hidden" name="as" value={as} />
          </>
        );
        return (
          <li
            key={c.id}
            className="space-y-2 rounded-lg border border-border bg-raised p-3"
            data-testid="workout-comment"
          >
            <p className="text-sm">
              {c.mine ? (
                <span className="font-medium">{t("workoutSharing.comments.you")}</span>
              ) : c.author ? (
                <PersonName person={c.author} protectedLabel={t("protected.tooltip")} />
              ) : (
                <span className="font-medium">{t("workoutSharing.comments.unknown")}</span>
              )}
              <span className="text-muted">
                {" "}
                {[
                  ...role(c.writtenAs),
                  formatDateTime(c.createdAt, {
                    locale,
                    timeZone,
                    dateStyle: "medium",
                    timeStyle: "short",
                  }),
                ].join(" · ")}
              </span>
            </p>
            <p className="max-w-prose whitespace-pre-wrap break-words">{c.text}</p>
            <div className="flex flex-wrap items-start gap-3">
              {canRemove ? (
                <details>
                  <summary className={foldClass} data-testid="comment-remove-open">
                    {t("workoutSharing.comments.remove")}
                  </summary>
                  <ActionForm action="workout-comment-remove" className="mt-2 space-y-2">
                    {ids}
                    <p className="text-sm">{t("workoutSharing.comments.removeText")}</p>
                    <button
                      type="submit"
                      className={secondaryButtonClass}
                      data-testid="comment-remove"
                    >
                      {t("workoutSharing.comments.removeConfirm")}
                    </button>
                  </ActionForm>
                </details>
              ) : null}
              {c.mine ? null : (
                <details>
                  <summary className={foldClass} data-testid="comment-report-open">
                    {t("workoutSharing.report.open")}
                  </summary>
                  <ActionForm
                    action="workout-comment-report"
                    className="mt-2 max-w-prose space-y-3"
                  >
                    {ids}
                    <p className="text-sm">{t("workoutSharing.report.about")}</p>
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
                    <button type="submit" className={buttonClass} data-testid="comment-report">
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

/** Writes to the other side; who reads it stands beside the field. */
export async function WriteWorkoutComment({
  workoutId,
  groupId,
  as,
  label,
  reads,
}: {
  workoutId: string;
  groupId: string;
  as: "leader" | "person";
  label: string;
  reads: string;
}) {
  const { t } = await sharingLabels();
  return (
    <details>
      <summary className={openerClass} data-testid="comment-write-open">
        {label}
      </summary>
      <ActionForm action="workout-comment" className="mt-3 max-w-prose space-y-3" guard>
        <input type="hidden" name="workoutId" value={workoutId} />
        <input type="hidden" name="groupId" value={groupId} />
        <input type="hidden" name="as" value={as} />
        <label className="block space-y-1">
          <span className="block text-sm font-medium">{label}</span>
          <textarea
            name="text"
            rows={3}
            required
            maxLength={WORKOUT_COMMENT_MAX}
            className={inputClass}
            data-testid="comment-text"
          />
        </label>
        <p className="text-sm text-muted">{reads}</p>
        <button type="submit" className={buttonClass} data-testid="comment-send">
          {t("workoutSharing.comments.send")}
        </button>
      </ActionForm>
    </details>
  );
}

/** The heading and the two ways out of the step where the choice is read once more. */
export async function ReviewHeading({ children }: { children?: ReactNode }) {
  const { t } = await sharingLabels();
  return (
    <div className="space-y-2">
      <h2 className="text-lg font-semibold">{t("workoutSharing.review.title")}</h2>
      <p className="text-sm text-muted">{t("workoutSharing.review.notYet")}</p>
      {children}
    </div>
  );
}
