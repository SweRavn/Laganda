// SPDX-License-Identifier: AGPL-3.0-only
// A plan for one person's development (P3.41, ADR 0103): the parts its pages
// share: who reads, what is said before the first word, the yes, a goal, a
// follow-up and the training beside it. The words are the app's too. What
// cannot be shown is not mentioned (docs/dpia-development-plan.md).
import {
  DEVELOPMENT_PLAN_LIMITS,
  DEVELOPMENT_PLAN_TEXT_VERSION,
  type DevelopmentFollowup,
  type DevelopmentGoal,
  type DevelopmentPlan,
  type DevelopmentTemplate,
  type DevelopmentWork,
  localDate,
  type PersonSummary,
  withDevelopmentTemplate,
} from "@laganda/shared";
import { formatDateTime, personLabel, PersonName } from "@laganda/ui";
import {
  foldClass,
  LinkButton,
  openerClass,
  quietButtonClass,
  RowLink,
  TextLink,
} from "@laganda/ui/links";

import { resolveTimeZone } from "../server/context.ts";
import {
  getDevelopmentGoalChoices,
  getMe,
  getMyClubs,
  getMyTraining,
  getTrainingItems,
  getTrainingProgrammes,
  getWorkoutsBesidePlan,
} from "../server/data.ts";
import { ActionForm, buttonClass, inputClass, secondaryButtonClass } from "./action-form.tsx";
import { trainingLabels } from "./training-labels.ts";

const DAY_MS = 86_400_000;
export const DEVELOPMENT = "/me/development";
export const cardClass = "space-y-3 rounded-lg border border-border bg-raised p-4";
/** `person`: whose, when it is not one's own. */
export const developmentHref = (person: string | null) =>
  `${DEVELOPMENT}${person ? `?person=${person}` : ""}`;
export const planHref = (planId: string) => `/development-plans/${planId}`;

const DONE = [
  "started",
  "declined",
  "ended",
  "goal",
  "proposed",
  "goalRemoved",
  "followup",
  "followupRemoved",
  "next",
  "nextRemoved",
  "template",
  "templateRemoved",
  "draft",
  "draftRemoved",
  "messageChanged",
  "messageRemoved",
  "messageReported",
  "team",
  "teamRemoved",
  "offered",
] as const;

/** The words of the plan, in the reader's language. */
export async function developmentLabels() {
  const [labels, timeZone] = await Promise.all([trainingLabels(), resolveTimeZone()]);
  const { t, locale } = labels;
  return {
    ...labels,
    timeZone,
    /** A day in the calendar ("2026-12-29"). */
    day: (value: string) =>
      new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(
        new Date(`${value}T00:00:00Z`),
      ),
    /** The day of an instant. */
    date: (value: string) => formatDateTime(value, { locale, timeZone, dateStyle: "medium" }),
    /** What was just done, from `?told=`. */
    told: (value: string | string[] | undefined) => {
      const what = DONE.find((d) => d === value);
      return what ? t(`developmentPlans.done.${what}`) : null;
    },
  };
}
type Labels = Awaited<ReturnType<typeof developmentLabels>>;

/** Whether guardians are among those who read: known, known not to be, or perhaps (a name is hidden). */
export const guardiansRead = (plan: Pick<DevelopmentPlan, "readers" | "readersHidden">) =>
  plan.readers.some((r) => r.as === "guardian")
    ? "guardians"
    : plan.readersHidden > 0
      ? "maybe"
      : "alone";

/** Who reads the plan, by name, always one tap away. */
export async function PlanReaders({ plan }: { plan: DevelopmentPlan }) {
  const { t } = await developmentLabels();
  const as = (reader: DevelopmentPlan["readers"][number]) => {
    const group = plan.teams.find((g) => g.groupId === reader.groupId)?.groupName;
    if (reader.as === "leader" && group) {
      return t("developmentPlans.readers.leaderOf", { group });
    }
    return reader.as === "person" || reader.as === "guardian" || reader.as === "leader"
      ? t(`developmentPlans.readers.as.${reader.as}`)
      : t("developmentPlans.readers.as.other");
  };
  // One row for each person, also for whoever leads two of the teams.
  const people = new Map<string, { person: PersonSummary; roles: string[] }>();
  for (const reader of plan.readers) {
    const found = people.get(reader.person.id) ?? { person: reader.person, roles: [] };
    found.roles.push(as(reader));
    people.set(reader.person.id, found);
  }
  return (
    <details>
      <summary className={openerClass} data-testid="plan-readers-open">
        {t("developmentPlans.readers.open")}
      </summary>
      <div className="mt-3 space-y-2" data-testid="plan-readers">
        <ul className="space-y-1">
          {[...people.values()].map(({ person, roles }) => (
            <li key={person.id}>
              <PersonName person={person} protectedLabel={t("protected.tooltip")} />
              <span className="text-sm text-muted">{` · ${[...new Set(roles)].join(", ")}`}</span>
            </li>
          ))}
          {plan.readersHidden > 0 ? (
            <li>{t("developmentPlans.readers.more", { count: plan.readersHidden })}</li>
          ) : null}
        </ul>
        <p className="text-sm text-muted">{t("developmentPlans.readers.only")}</p>
        {plan.as === "leader" ? null : (
          <p className="text-sm text-muted">{t("developmentPlans.readers.new")}</p>
        )}
      </div>
    </details>
  );
}

/** One line on who reads what one is about to write. */
async function WhoReads({ plan, talk = false }: { plan: DevelopmentPlan; talk?: boolean }) {
  const { t } = await developmentLabels();
  const name = personLabel(plan.person);
  const who = guardiansRead(plan);
  return (
    <p className="font-medium" data-testid="plan-before">
      {plan.as === "leader"
        ? t(`developmentPlans.before.leader.${who}`, { name })
        : plan.as === "person"
          ? t(`developmentPlans.before.person.${who}`)
          : talk || plan.can.writeFollowup
            ? t("developmentPlans.before.guardianWrites", { name })
            : t("developmentPlans.before.guardianReads", { name })}
    </p>
  );
}

/** What is said before the first word: who reads, how to write, and where else to turn. */
export async function BeforeWriting({
  plan,
  talk = false,
}: {
  plan: DevelopmentPlan;
  /** In the conversation, where a guardian always writes. */
  talk?: boolean;
}) {
  const { t } = await developmentLabels();
  const country =
    plan.as === "person"
      ? (await getMyClubs()).clubs.find((c) => c.club.id === plan.clubId)?.club.country
      : undefined;
  return (
    <section className="max-w-prose space-y-3 text-sm">
      <WhoReads plan={plan} talk={talk} />
      {plan.as === "leader" ? <p>{t("developmentPlans.before.leaderAll")}</p> : null}
      <p>{t("developmentPlans.before.noDiagnoses")}</p>
      <details>
        <summary className={foldClass} data-testid="plan-how-to">
          {t("developmentPlans.howTo.title")}
        </summary>
        <div className="mt-2 space-y-2">
          <p>{t("developmentPlans.howTo.text")}</p>
          <p className="font-medium">{t("developmentPlans.howTo.good")}</p>
          <ul className="list-disc pl-5">
            <li>{t("developmentPlans.howTo.good1")}</li>
            <li>{t("developmentPlans.howTo.good2")}</li>
          </ul>
          <p className="font-medium">{t("developmentPlans.howTo.bad")}</p>
          <ul className="list-disc pl-5">
            <li>{t("developmentPlans.howTo.bad1")}</li>
            <li>{t("developmentPlans.howTo.bad2")}</li>
          </ul>
        </div>
      </details>
      {plan.as === "person" ? (
        <details>
          <summary className={foldClass} data-testid="plan-talk">
            {t("developmentPlans.talk.title")}
          </summary>
          <div className="mt-2 space-y-2">
            <p>{t("developmentPlans.talk.text")}</p>
            <p>{t("developmentPlans.talk.club")}</p>
            <p>{t("developmentPlans.talk.child", { country: country ?? "" })}</p>
            <p>{t("developmentPlans.talk.now")}</p>
          </div>
        </details>
      ) : null}
    </section>
  );
}

/** The whole text one says yes to and, for a child under 13, that it has been asked. */
export async function PlanYes({
  child,
  label,
  notNow,
}: {
  /** The child's name, when it has to be asked. */
  child: string | null;
  label: string;
  notNow: string;
}) {
  const { t } = await developmentLabels();
  return (
    <>
      <input type="hidden" name="textVersion" value={DEVELOPMENT_PLAN_TEXT_VERSION} />
      <section className="space-y-2" aria-labelledby="plan-text">
        <h2 id="plan-text" className="text-lg font-semibold">
          {t("developmentPlans.start.textTitle")}
        </h2>
        <p
          className="max-w-prose rounded-md border border-border bg-bg p-3 text-sm"
          data-testid="plan-consent"
        >
          {t(`consentTexts.development_plan.v${DEVELOPMENT_PLAN_TEXT_VERSION}`)}
        </p>
      </section>
      {child ? (
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            name="childAsked"
            value="1"
            required
            className="mt-1 size-5 shrink-0"
            data-testid="plan-child-asked"
          />
          <span>{t("developmentPlans.start.childAsked", { name: child })}</span>
        </label>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <button type="submit" className={buttonClass} data-testid="plan-yes">
          {label}
        </button>
        <LinkButton href={notNow} data-testid="plan-not-now">
          {t("developmentPlans.start.notNow")}
        </LinkButton>
      </div>
    </>
  );
}

// --- Goals -------------------------------------------------------------------------

/** "Föreslaget av Sara, ändrat sedan dess": never the changed words as hers alone. */
function proposedBy({ t }: Labels, goal: DevelopmentGoal): string | null {
  if (goal.mine) {
    if (goal.reworded) return t("developmentPlans.goals.byYouChanged");
    return goal.status === "proposed" ? t("developmentPlans.goals.byYou") : null;
  }
  const name = goal.proposedBy ? personLabel(goal.proposedBy) : unnamed({ t }, goal.proposedAs);
  return t(goal.reworded ? "developmentPlans.goals.byChanged" : "developmentPlans.goals.by", {
    name: goal.proposedBy ? name : name.charAt(0).toLowerCase() + name.slice(1),
  });
}
/** Somebody whose name the reader may not see: what they are to the plan. */
export const unnamed = ({ t }: Pick<Labels, "t">, as: string) =>
  as === "person" || as === "guardian" || as === "leader"
    ? t(`developmentPlans.followups.by.${as}`)
    : t("developmentPlans.followups.by.other");

export async function GoalCard({ plan, goal }: { plan: DevelopmentPlan; goal: DevelopmentGoal }) {
  const [labels, me] = await Promise.all([developmentLabels(), getMe()]);
  const { t, date } = labels;
  const by = proposedBy(labels, goal);
  const proposed = goal.status === "proposed";
  const active = goal.status === "active";
  const when =
    active && goal.agreedAt
      ? t("developmentPlans.goals.since", { date: date(goal.agreedAt) })
      : goal.closedAt && (goal.status === "reached" || goal.status === "closed")
        ? t(`developmentPlans.goals.${goal.status}On`, { date: date(goal.closedAt) })
        : null;
  const ids = (
    <>
      <input type="hidden" name="planId" value={plan.id} />
      <input type="hidden" name="goalId" value={goal.id} />
    </>
  );
  const status = (to: string, label: string, className: string) => (
    <button
      type="submit"
      name="status"
      value={to}
      className={className}
      aria-label={`${label}: ${goal.text}`}
      data-testid={`goal-${to}`}
    >
      {label}
    </button>
  );
  const base = `${planHref(plan.id)}/goals/${goal.id}`;
  return (
    <li className={cardClass} data-testid={`goal-${goal.status}-card`}>
      <div>
        <h3 className="break-words font-semibold">{goal.text}</h3>
        {when || by ? (
          <p className="text-sm text-muted">{[when, by].filter(Boolean).join(" · ")}</p>
        ) : null}
      </div>
      {goal.practice ? (
        <div>
          <p className="text-sm font-medium">{t("developmentPlans.goals.practice")}</p>
          <p className="max-w-prose whitespace-pre-wrap break-words">{goal.practice}</p>
        </div>
      ) : null}
      {goal.exercises.length > 0 ? (
        <div>
          <p className="text-sm font-medium">{t("developmentPlans.goals.exercises")}</p>
          <ul>
            {goal.exercises.map((e) => (
              <li key={e.versionId}>
                <RowLink href={`${base}/exercises/${e.versionId}`}>{e.title}</RowLink>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {plan.as !== "leader" && goal.programmes.length > 0 ? (
        <div>
          <p className="text-sm font-medium">{t("developmentPlans.goals.programmes")}</p>
          <ul>
            {goal.programmes.map((p) => (
              <li key={p.id}>
                {p.title === null ? (
                  t("developmentPlans.goals.hiddenProgramme")
                ) : me.myTraining ? (
                  <RowLink href={`/me/training/programmes/${p.id}`}>{p.title}</RowLink>
                ) : (
                  p.title
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {goal.works.length > 0 ? (
        <div data-testid="goal-works">
          <p className="text-sm font-medium">{t("developmentPlans.goals.works")}</p>
          <ul>
            {goal.works.map((w) => (
              <li key={w.id}>{workLabel(w)}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {goal.badges.length > 0 ? (
        <div data-testid="goal-badges">
          <p className="text-sm font-medium">{t("developmentPlans.goals.badges")}</p>
          <ul>
            {goal.badges.map((b) => (
              <li key={b.id}>
                {b.name}
                {b.description ? (
                  <span className="block text-sm text-muted">{b.description}</span>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {plan.can.decide || goal.canChange ? (
        <div className="flex flex-wrap items-center gap-3">
          {plan.can.decide ? (
            <ActionForm action="development-goal-status" className="flex flex-wrap gap-3">
              {ids}
              {proposed ? (
                status("active", t("developmentPlans.goals.yes"), buttonClass)
              ) : active ? (
                <>
                  {status("reached", t("developmentPlans.goals.reach"), secondaryButtonClass)}
                  {status("closed", t("developmentPlans.goals.close"), quietButtonClass)}
                </>
              ) : (
                status("active", t("developmentPlans.goals.reopen"), secondaryButtonClass)
              )}
            </ActionForm>
          ) : null}
          {goal.canChange && (proposed || active) ? (
            <LinkButton
              look="quiet"
              href={base}
              aria-label={`${t("developmentPlans.goals.change")}: ${goal.text}`}
              data-testid="goal-change"
            >
              {t("developmentPlans.goals.change")}
            </LinkButton>
          ) : null}
          {proposed && goal.canChange ? (
            <ActionForm action="development-goal-remove">
              {ids}
              <button
                type="submit"
                className={quietButtonClass}
                aria-label={`${t(goal.mine ? "developmentPlans.goals.remove" : "developmentPlans.goals.no")}: ${goal.text}`}
                data-testid="goal-remove"
              >
                {t(goal.mine ? "developmentPlans.goals.remove" : "developmentPlans.goals.no")}
              </button>
            </ActionForm>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

const workLabel = ({ title, composer }: DevelopmentWork) =>
  [title, composer].filter(Boolean).join(", ");

/** What is under a goal, to untick, and one more to choose; nothing where there is neither. */
function Picker({
  name,
  legend,
  add,
  none,
  hint,
  chosen,
  choices,
  max,
}: {
  /** The field of those that are there; `add…` is the new one. */
  name: "exercise" | "work" | "badge";
  legend: string;
  add: string;
  none: string;
  hint: string;
  chosen: readonly { id: string; label: string }[];
  choices: readonly { id: string; label: string }[];
  max: number;
}) {
  const more =
    chosen.length < max ? choices.filter((c) => !chosen.some((has) => has.id === c.id)) : [];
  if (chosen.length === 0 && more.length === 0) return null;
  return (
    <fieldset className="space-y-2">
      <legend className="block text-sm font-medium">{legend}</legend>
      <input type="hidden" name={`${name}Shown`} value="1" />
      {chosen.map((c) => (
        <label key={c.id} className="flex items-start gap-3">
          <input
            type="checkbox"
            name={name}
            value={c.id}
            defaultChecked
            className="mt-1 size-5 shrink-0"
          />
          <span>{c.label}</span>
        </label>
      ))}
      {more.length > 0 ? (
        <label className="block space-y-1 text-sm">
          <span>{add}</span>
          <select
            name={`add-${name}`}
            defaultValue=""
            className={inputClass}
            data-testid={`goal-${name}`}
          >
            <option value="">{none}</option>
            {more.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {chosen.length > 0 ? <p className="text-sm text-muted">{hint}</p> : null}
    </fieldset>
  );
}

/** Writes a goal, proposes one, or changes the words of one that is there. */
export async function GoalForm({ plan, goal }: { plan: DevelopmentPlan; goal?: DevelopmentGoal }) {
  const [{ t }, me, mine] = await Promise.all([developmentLabels(), getMe(), getMyClubs()]);
  const max = DEVELOPMENT_PLAN_LIMITS;
  const permissions: readonly string[] =
    mine.clubs.find((c) => c.club.id === plan.clubId)?.permissions ?? [];
  const chosen = goal?.exercises ?? [];
  // The person's own programmes: the person, and a guardian while they decide.
  const personal = plan.as === "person" || (plan.as === "guardian" && plan.can.decide);
  const [choices, library, programmes] = await Promise.all([
    getDevelopmentGoalChoices(plan.id),
    permissions.includes("club.training_library.read") && chosen.length < max.exercisesPerGoal
      ? getTrainingItems(plan.clubId, "limit=100&kind=exercise").then((l) => l.items)
      : [],
    me.myTraining && personal
      ? getTrainingProgrammes(plan.as === "person" ? null : plan.person.id).then((l) =>
          l.items.flatMap((p) => (p.title === null ? [] : [{ id: p.id, title: p.title }])),
        )
      : [],
  ]);
  const under = goal?.programmes ?? [];
  const own = [
    ...programmes,
    ...under.flatMap((p) =>
      p.title !== null && !programmes.some((o) => o.id === p.id)
        ? [{ id: p.id, title: p.title }]
        : [],
    ),
  ];
  const label = "block text-sm font-medium";
  const box = "flex items-start gap-3";
  return (
    <ActionForm
      action={goal ? "development-goal-update" : "development-goal-add"}
      className="max-w-prose space-y-4"
      guard
      testId="goal-form"
    >
      <input type="hidden" name="planId" value={plan.id} />
      {goal ? <input type="hidden" name="goalId" value={goal.id} /> : null}
      {plan.can.decide ? <input type="hidden" name="decides" value="1" /> : null}
      <label className="block space-y-1">
        <span className={label}>
          {plan.as === "person"
            ? t("developmentPlans.goalForm.own")
            : t("developmentPlans.goalForm.other", { name: personLabel(plan.person) })}
        </span>
        <textarea
          name="text"
          rows={2}
          required
          maxLength={max.goalText}
          defaultValue={goal?.text ?? ""}
          className={inputClass}
          data-testid="goal-text"
        />
        <span className="block text-sm text-muted">{t("developmentPlans.goalForm.hint")}</span>
      </label>
      <label className="block space-y-1">
        <span className={label}>{t("developmentPlans.goalForm.practice")}</span>
        <textarea
          name="practice"
          rows={3}
          maxLength={max.practice}
          defaultValue={goal?.practice ?? ""}
          className={inputClass}
          data-testid="goal-practice"
        />
        <span className="block text-sm text-muted">
          {t("developmentPlans.goalForm.practiceHint")}
        </span>
      </label>
      <Picker
        name="exercise"
        legend={t("developmentPlans.goalForm.exercises")}
        add={t("developmentPlans.goalForm.addExercise")}
        none={t("developmentPlans.goalForm.noExercise")}
        hint={t("developmentPlans.goalForm.exercisesHint")}
        chosen={chosen.map((e) => ({ id: e.versionId, label: e.title }))}
        choices={library.map((i) => ({ id: i.versionId, label: i.title }))}
        max={max.exercisesPerGoal}
      />
      <Picker
        name="work"
        legend={t("developmentPlans.goalForm.works")}
        add={t("developmentPlans.goalForm.addWork")}
        none={t("developmentPlans.goalForm.noWork")}
        hint={t("developmentPlans.goalForm.chosenHint")}
        chosen={(goal?.works ?? []).map((w) => ({ id: w.id, label: workLabel(w) }))}
        choices={choices.works.map((w) => ({ id: w.id, label: workLabel(w) }))}
        max={max.worksPerGoal}
      />
      <Picker
        name="badge"
        legend={t("developmentPlans.goalForm.badges")}
        add={t("developmentPlans.goalForm.addBadge")}
        none={t("developmentPlans.goalForm.noBadge")}
        hint={t("developmentPlans.goalForm.chosenHint")}
        chosen={(goal?.badges ?? []).map((b) => ({ id: b.id, label: b.name }))}
        choices={choices.badges.map((b) => ({ id: b.id, label: b.name }))}
        max={max.badgesPerGoal}
      />
      {own.length > 0 ? (
        <fieldset className="space-y-2">
          <legend className={label}>{t("developmentPlans.goalForm.programmes")}</legend>
          <input type="hidden" name="programmesShown" value="1" />
          {own.map((p) => (
            <label key={p.id} className={box}>
              <input
                type="checkbox"
                name="programme"
                value={p.id}
                defaultChecked={under.some((u) => u.id === p.id)}
                className="mt-1 size-5 shrink-0"
              />
              <span>{p.title}</span>
            </label>
          ))}
          <p className="text-sm text-muted">{t("developmentPlans.goalForm.programmesHint")}</p>
        </fieldset>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <button type="submit" className={buttonClass} data-testid="goal-save">
          {t(
            goal
              ? "developmentPlans.goalForm.save"
              : plan.can.decide
                ? "developmentPlans.goalForm.set"
                : "developmentPlans.goalForm.send",
          )}
        </button>
        <LinkButton href={planHref(plan.id)}>{t("developmentPlans.exercise.back")}</LinkButton>
      </div>
    </ActionForm>
  );
}

// --- Follow-ups ----------------------------------------------------------------------

/**
 * How it goes: by the person, a guardian of a child under 13 or a leader, who
 * can keep a draft. `template`: the one chosen, copied after what is in the
 * draft; from then on it is the writer's text.
 */
export async function WriteFollowup({
  plan,
  draft,
  templates,
  template,
}: {
  plan: DevelopmentPlan;
  templates: readonly DevelopmentTemplate[];
  template: DevelopmentTemplate | null;
  draft: { text: string; goalId: string | null; expiresAt: string } | null;
}) {
  const { t, date, timeZone } = await developmentLabels();
  const leader = plan.as === "leader";
  const goals = plan.goals.filter((g) => g.status === "active");
  const text = draft?.text ?? "";
  return (
    <details id="plan-write" {...(draft || template ? { open: true } : {})}>
      <summary className={openerClass} data-testid="followup-open">
        {t("developmentPlans.followups.write")}
      </summary>
      <div className="mt-3 space-y-3">
        <WhoReads plan={plan} />
        {draft ? (
          <p className="text-sm" data-testid="followup-draft">
            {t("developmentPlans.draft.until", { date: date(draft.expiresAt) })}
          </p>
        ) : null}
        {templates.length > 0 ? (
          <div className="space-y-2" data-testid="followup-templates">
            <p className="text-sm font-medium">{t("developmentPlans.templates.title")}</p>
            <div className="flex flex-wrap gap-3">
              {templates.map((choice) => (
                <LinkButton
                  key={choice.id}
                  href={`${planHref(plan.id)}?template=${choice.id}#plan-write`}
                  {...(choice.id === template?.id ? { "aria-current": "true" as const } : {})}
                >
                  {choice.name}
                </LinkButton>
              ))}
            </div>
            <p className="text-sm text-muted">{t("developmentPlans.templates.hint")}</p>
          </div>
        ) : null}
        <ActionForm
          key={template?.id ?? "own"}
          action="development-followup-add"
          className="max-w-prose space-y-4"
          guard
          testId="followup-form"
        >
          <input type="hidden" name="planId" value={plan.id} />
          <label className="block space-y-1">
            <span className="block text-sm font-medium">
              {t("developmentPlans.followups.text")}
            </span>
            <textarea
              name="text"
              rows={template ? 10 : 4}
              required
              maxLength={DEVELOPMENT_PLAN_LIMITS.followup}
              defaultValue={template ? withDevelopmentTemplate(text, template) : text}
              className={inputClass}
              data-testid="followup-text"
            />
          </label>
          {goals.length > 0 ? (
            <label className="block space-y-1">
              <span className="block text-sm font-medium">
                {t("developmentPlans.followups.goal")}
              </span>
              <select
                name="goalId"
                defaultValue={draft?.goalId ?? ""}
                className={inputClass}
                data-testid="followup-goal"
              >
                <option value="">{t("developmentPlans.followups.whole")}</option>
                {goals.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.text}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label className="block space-y-1">
            <span className="block text-sm font-medium">{t("developmentPlans.followups.day")}</span>
            <input
              type="date"
              name="day"
              max={localDate(new Date(), timeZone)}
              className={inputClass}
            />
            <span className="block text-sm text-muted">
              {t("developmentPlans.followups.dayHint")}
            </span>
          </label>
          <div className="flex flex-wrap gap-3">
            <button type="submit" className={buttonClass} data-testid="followup-save">
              {leader
                ? t("developmentPlans.followups.give", { name: personLabel(plan.person) })
                : t("developmentPlans.followups.save")}
            </button>
            {leader ? (
              <button
                type="submit"
                name="as"
                value="draft"
                className={secondaryButtonClass}
                data-testid="followup-save-draft"
              >
                {t("developmentPlans.draft.save")}
              </button>
            ) : null}
          </div>
          <p className="text-sm text-muted">
            {[
              ...(leader && !draft ? [t("developmentPlans.draft.hint")] : []),
              t("developmentPlans.followups.changeHint"),
            ].join(" ")}
          </p>
        </ActionForm>
        {draft ? (
          <ActionForm action="development-draft-remove">
            <input type="hidden" name="planId" value={plan.id} />
            <button type="submit" className={quietButtonClass} data-testid="followup-draft-remove">
              {t("developmentPlans.draft.remove")}
            </button>
          </ActionForm>
        ) : null}
      </div>
    </details>
  );
}

/**
 * The day for the next one: everybody who reads the plan sees it, and whoever
 * may write chooses it. Nothing is said when there is none.
 */
export async function NextFollowup({ plan }: { plan: DevelopmentPlan }) {
  const { t, day, timeZone } = await developmentLabels();
  const { nextFollowupOn: next } = plan;
  if (!next && !plan.can.writeFollowup) return null;
  const planId = <input type="hidden" name="planId" value={plan.id} />;
  const midnight = Date.parse(`${localDate(new Date(), timeZone)}T00:00:00Z`);
  const ahead = (days: number) => new Date(midnight + days * DAY_MS).toISOString().slice(0, 10);
  return (
    <div className="space-y-2" data-testid="next-followup">
      {next ? (
        <div>
          <h3 className="font-semibold">{t("developmentPlans.next.title")}</h3>
          <p data-testid="next-followup-on">{t("developmentPlans.next.on", { date: day(next) })}</p>
          {plan.can.writeFollowup ? null : (
            <p className="text-sm text-muted">{t("developmentPlans.next.told")}</p>
          )}
        </div>
      ) : null}
      {plan.can.writeFollowup ? (
        <details>
          <summary className={foldClass} data-testid="next-followup-open">
            {t(next ? "developmentPlans.next.change" : "developmentPlans.next.choose")}
          </summary>
          <div className="mt-3 space-y-3">
            <ActionForm
              action="development-next-followup"
              className="max-w-prose space-y-3"
              testId="next-followup-form"
            >
              {planId}
              <label className="block space-y-1">
                <span className="block text-sm font-medium">{t("developmentPlans.next.day")}</span>
                <input
                  type="date"
                  name="day"
                  required
                  min={ahead(1)}
                  max={ahead(DEVELOPMENT_PLAN_LIMITS.nextDays)}
                  defaultValue={next ?? ""}
                  className={inputClass}
                  data-testid="next-followup-day"
                />
                <span className="block text-sm text-muted">{t("developmentPlans.next.hint")}</span>
              </label>
              <button type="submit" className={buttonClass} data-testid="next-followup-save">
                {t("developmentPlans.next.save")}
              </button>
            </ActionForm>
            {next ? (
              <ActionForm action="development-next-followup-remove">
                {planId}
                <button
                  type="submit"
                  className={quietButtonClass}
                  data-testid="next-followup-remove"
                >
                  {t("developmentPlans.next.remove")}
                </button>
              </ActionForm>
            ) : null}
          </div>
        </details>
      ) : null}
    </div>
  );
}

export async function FollowupRow({
  plan,
  followup: f,
}: {
  plan: DevelopmentPlan;
  followup: DevelopmentFollowup;
}) {
  const labels = await developmentLabels();
  const { t, day } = labels;
  const goal = plan.goals.find((g) => g.id === f.goalId);
  const ids = (
    <>
      <input type="hidden" name="planId" value={plan.id} />
      <input type="hidden" name="followupId" value={f.id} />
    </>
  );
  return (
    <li className={cardClass} data-testid="followup">
      <div className="text-sm">
        <p>
          {f.mine ? (
            <span className="font-medium">{t("developmentPlans.followups.you")}</span>
          ) : f.author ? (
            <PersonName person={f.author} protectedLabel={t("protected.tooltip")} />
          ) : (
            <span className="font-medium">{unnamed(labels, f.writtenAs)}</span>
          )}
          <span className="text-muted">{` · ${day(f.day)}`}</span>
        </p>
        {goal ? (
          <p className="break-words text-muted">
            {t("developmentPlans.followups.about", { goal: goal.text })}
          </p>
        ) : null}
      </div>
      <p className="max-w-prose whitespace-pre-wrap break-words">{f.text}</p>
      {f.canChange ? (
        <div className="flex flex-wrap items-start gap-3">
          <details>
            <summary className={foldClass} data-testid="followup-change-open">
              {t("developmentPlans.followups.change")}
            </summary>
            <ActionForm
              action="development-followup-update"
              className="mt-2 max-w-prose space-y-3"
              guard
            >
              {ids}
              <textarea
                name="text"
                rows={4}
                required
                maxLength={DEVELOPMENT_PLAN_LIMITS.followup}
                defaultValue={f.text}
                aria-label={t("developmentPlans.followups.text")}
                className={inputClass}
                data-testid="followup-change-text"
              />
              <button type="submit" className={buttonClass} data-testid="followup-change">
                {t("developmentPlans.goalForm.save")}
              </button>
            </ActionForm>
          </details>
          <details>
            <summary className={foldClass} data-testid="followup-remove-open">
              {t("developmentPlans.followups.remove")}
            </summary>
            <ActionForm action="development-followup-remove" className="mt-2 space-y-2">
              {ids}
              <p className="text-sm">{t("developmentPlans.followups.removeText")}</p>
              <button type="submit" className={secondaryButtonClass} data-testid="followup-remove">
                {t("developmentPlans.followups.removeConfirm")}
              </button>
            </ActionForm>
          </details>
        </div>
      ) : null}
    </li>
  );
}

// --- The training beside it --------------------------------------------------------------

const SHOWN = 3;

/**
 * One's own (or one's child's) latest workouts; for a leader what the person
 * has chosen to show. Nothing to show: no heading and no word about it.
 */
export async function TrainingBeside({ plan }: { plan: DevelopmentPlan }) {
  const [{ t, day, date, formName, rowFacts }, me] = await Promise.all([
    developmentLabels(),
    getMe(),
  ]);
  if (!me.myTraining) return null;
  const leader = plan.as === "leader";
  let rows: { id: string; href: string; label: string; facts: string }[];
  let all: string;
  if (leader) {
    const shared = await Promise.all(
      plan.teams.map(async ({ groupId }) => ({
        groupId,
        items: (await getWorkoutsBesidePlan(groupId, plan.person.id))?.items ?? [],
      })),
    );
    const found = new Map(
      shared.flatMap(({ groupId, items }) =>
        items.map((w) => [w.id, { ...w, href: `/groups/${groupId}/shared-workouts/${w.id}` }]),
      ),
    );
    rows = [...found.values()]
      .sort((a, b) => b.day.localeCompare(a.day))
      .slice(0, SHOWN)
      .map((w) => ({
        id: w.id,
        href: w.href,
        label: formName(w.form),
        facts: [day(w.day), ...rowFacts(w)].join(" · "),
      }));
    const group = shared.find((s) => s.items.length > 0)?.groupId;
    if (!group) return null;
    all = `/groups/${group}/shared-workouts?person=${plan.person.id}`;
  } else {
    const now = Date.now();
    const training = await getMyTraining(
      new Date(now - 31 * DAY_MS).toISOString(),
      new Date(now + DAY_MS).toISOString(),
      plan.as === "person" ? null : plan.person.id,
    );
    if (training.personId !== plan.person.id) return null;
    rows = [...training.workouts]
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .slice(0, SHOWN)
      .map((w) => ({
        id: w.id,
        href: `/me/training/${w.id}`,
        label: w.title ?? formName(w.form),
        facts: [date(w.startedAt), ...rowFacts(w)].join(" · "),
      }));
    if (plan.as === "guardian" && rows.length === 0) return null;
    all = `/me/training${plan.as === "person" ? "" : `?person=${plan.person.id}`}`;
  }
  return (
    <section className="space-y-2" aria-labelledby="plan-training" data-testid="plan-training">
      <h2 id="plan-training" className="text-lg font-semibold">
        {t("developmentPlans.training.title")}
      </h2>
      {plan.as === "guardian" ? null : (
        <p className="text-sm text-muted">
          {leader
            ? t("developmentPlans.training.shared", { name: personLabel(plan.person) })
            : t("developmentPlans.training.own")}
        </p>
      )}
      {rows.length > 0 ? (
        <ul>
          {rows.map((r) => (
            <li key={r.id}>
              <RowLink href={r.href}>{r.label}</RowLink>
              <span className="block text-sm text-muted">{r.facts}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <TextLink href={all}>
        {t(
          plan.as === "person"
            ? "developmentPlans.training.toOwn"
            : "developmentPlans.training.all",
        )}
      </TextLink>
    </section>
  );
}
