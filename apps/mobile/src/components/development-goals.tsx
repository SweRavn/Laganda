// SPDX-License-Identifier: AGPL-3.0-only
// The goals of a development plan (P3.41): those one has now (at most three),
// the proposals, and those that are done. Whoever decides (the person, a
// guardian under 13) writes a goal; everybody else proposes one. The buttons
// follow what the server says one may do. A leader is not told of the person's
// own programmes, and sends nothing about them.
import {
  DEVELOPMENT_PLAN_LIMITS,
  type DevelopmentGoal,
  type DevelopmentPlan,
  type DevelopmentWork,
  personLabel,
  type WriteDevelopmentGoalInput,
} from "@laganda/shared";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import { useChangePlan, useGoalChoices } from "../api/development-plans.ts";
import { useMe, useMyClubs } from "../api/queries.ts";
import { useTrainingItems } from "../api/training.ts";
import { useProgrammes } from "../api/training-programmes.ts";
import { useTheme } from "../theme.ts";
import {
  BeforeWriting,
  Done,
  HowToWrite,
  NeedsConnection,
  PlanError,
  usePlanDates,
} from "./development-parts.tsx";
import { formErrorsOf, SwitchField, TextField, useOnline } from "./form.tsx";
import { Body, Button, Heading, LinkButton, Muted, Row, Section } from "./ui.tsx";

const workLabel = ({ title, composer }: DevelopmentWork) =>
  [title, composer].filter(Boolean).join(", ");

type Change = ReturnType<typeof useChangePlan>;
/** "En ledare" in the middle of a sentence. */
const inside = (text: string) => text.charAt(0).toLocaleLowerCase() + text.slice(1);

/** Who wrote something, when the name may not be seen or is gone. */
export function useWriter() {
  const t = useTranslations("developmentPlans.followups.by");
  return (as: string) => t(as === "person" || as === "guardian" || as === "leader" ? as : "other");
}

export function PlanGoals({ plan }: { plan: DevelopmentPlan }) {
  const t = useTranslations("developmentPlans");
  const theme = useTheme();
  const online = useOnline();
  const change = useChangePlan(plan.id);
  /** The goal that is being changed, or a new one. */
  const [editing, setEditing] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const of = (...status: string[]) => plan.goals.filter((g) => status.includes(g.status));
  const active = of("active");
  const proposed = of("proposed");
  const finished = of("reached", "closed");
  const full = active.length >= DEVELOPMENT_PLAN_LIMITS.activeGoals;
  const { can } = plan;
  const name = personLabel(plan.person);
  const start = (what: string | null) => {
    change.reset();
    setDone(null);
    setEditing(what);
  };
  const card = (goal: DevelopmentGoal) =>
    editing === goal.id ? (
      <GoalForm
        key={goal.id}
        plan={plan}
        goal={goal}
        change={change}
        onSaved={() => {
          setEditing(null);
          setDone(t(goal.status === "proposed" ? "done.proposed" : "done.goal"));
        }}
        onCancel={() => start(null)}
      />
    ) : (
      <Goal
        key={goal.id}
        plan={plan}
        goal={goal}
        full={full}
        change={change}
        onEdit={() => start(goal.id)}
        onDone={setDone}
      />
    );
  // Nothing to write: a goal more than three, or a plan that is not open.
  const mayWrite = can.propose && !(can.decide && full);
  return (
    <View style={{ gap: theme.space(3) }} testID="plan-goals">
      <Heading level={2}>{t("goals.title")}</Heading>
      {active.length === 0 ? <Muted>{t("goals.none")}</Muted> : null}
      {active.map(card)}
      <Done text={done} />
      {editing === null && change.error ? (
        <PlanError
          error={change.error}
          retry={() => change.variables && change.mutate(change.variables)}
        />
      ) : null}
      {can.decide && full ? <Muted testID="goals-three">{t("goals.three")}</Muted> : null}
      {mayWrite && editing === "new" ? (
        <GoalForm
          plan={plan}
          goal={null}
          change={change}
          onSaved={() => {
            setEditing(null);
            setDone(t(can.decide ? "done.goal" : "done.proposed"));
          }}
          onCancel={() => start(null)}
        />
      ) : mayWrite && editing === null ? (
        <Button
          kind="secondary"
          label={t(can.decide ? "goals.write" : "goals.propose")}
          disabled={!online}
          onPress={() => start("new")}
          testID="goal-new"
        />
      ) : null}
      {proposed.length > 0 ? (
        <>
          <Heading level={2}>{t("goals.proposals")}</Heading>
          {can.propose ? (
            <Muted>
              {can.decide
                ? t("goals.proposalHint.decides")
                : plan.as === "person"
                  ? t("goals.proposalHint.guardian")
                  : t("goals.proposalHint.waits", { name })}
            </Muted>
          ) : null}
          {proposed.map(card)}
        </>
      ) : null}
      {can.propose || can.decide ? <NeedsConnection /> : null}
      {finished.length > 0 ? (
        <Section title={t("goals.finished")} collapsible initiallyCollapsed testID="goals-finished">
          {finished.map(card)}
        </Section>
      ) : null}
    </View>
  );
}

function Goal({
  plan,
  goal,
  full,
  change,
  onEdit,
  onDone,
}: {
  plan: DevelopmentPlan;
  goal: DevelopmentGoal;
  /** There are three already. */
  full: boolean;
  change: Change;
  onEdit: () => void;
  onDone: (text: string | null) => void;
}) {
  const t = useTranslations("developmentPlans");
  const theme = useTheme();
  const online = useOnline();
  const dates = usePlanDates();
  const writer = useWriter();
  const training = useMe().data?.myTraining === true;
  const { decide } = plan.can;
  const { status, reworded } = goal;
  const by = goal.mine
    ? reworded
      ? t("goals.byYouChanged")
      : status === "proposed"
        ? t("goals.byYou")
        : null
    : t(reworded ? "goals.byChanged" : "goals.by", {
        name: goal.proposedBy ? personLabel(goal.proposedBy) : inside(writer(goal.proposedAs)),
      });
  const when =
    status === "active" && goal.agreedAt
      ? t("goals.since", { date: dates.at(goal.agreedAt) })
      : status === "reached" && goal.closedAt
        ? t("goals.reachedOn", { date: dates.at(goal.closedAt) })
        : status === "closed" && goal.closedAt
          ? t("goals.closedOn", { date: dates.at(goal.closedAt) })
          : null;
  const button = (
    label: string,
    testID: string,
    onPress: () => void,
    kind: "primary" | "secondary" = "secondary",
    disabled = false,
  ) => (
    <Button
      kind={kind}
      label={label}
      accessibilityLabel={`${label}: ${goal.text}`}
      disabled={!online || disabled}
      busy={change.isPending}
      onPress={onPress}
      testID={testID}
    />
  );
  const set = (to: "active" | "reached" | "closed") => {
    onDone(null);
    change.mutate({ goalId: goal.id, status: to }, { onSuccess: () => onDone(t("done.goal")) });
  };
  return (
    <View
      style={{
        gap: theme.space(2),
        padding: theme.space(3),
        borderWidth: 1,
        borderColor: theme.colors.border,
        borderRadius: 8,
        backgroundColor: theme.colors.surface,
        marginVertical: status === "reached" || status === "closed" ? theme.space(2) : 0,
      }}
      testID={`goal-${goal.id}`}
    >
      <Body style={{ fontWeight: "700" }}>{goal.text}</Body>
      {when || by ? <Muted>{[when, by].filter(Boolean).join(" · ")}</Muted> : null}
      {goal.practice ? (
        <View>
          <Muted>{t("goals.practice")}</Muted>
          <Body>{goal.practice}</Body>
        </View>
      ) : null}
      {goal.exercises.length > 0 ? (
        <View>
          <Muted>{t("goals.exercises")}</Muted>
          {goal.exercises.map((e) => (
            <LinkButton
              key={e.versionId}
              label={e.title}
              onPress={() =>
                router.push(`/development-exercise/${plan.id}/${goal.id}/${e.versionId}`)
              }
              testID={`goal-exercise-${e.versionId}`}
            />
          ))}
        </View>
      ) : null}
      {plan.as !== "leader" && goal.programmes.length > 0 ? (
        <View testID="goal-programmes">
          <Muted>{t("goals.programmes")}</Muted>
          {goal.programmes.map(({ id, title }) =>
            title === null ? (
              <Body key={id}>{t("goals.hiddenProgramme")}</Body>
            ) : !training ? (
              <Body key={id}>{title}</Body>
            ) : (
              <LinkButton
                key={id}
                label={title}
                onPress={() => router.push(`/my-training/programmes/${id}`)}
                testID={`goal-programme-${id}`}
              />
            ),
          )}
        </View>
      ) : null}
      {/* `?? []`: not in a plan that the phone kept from before. */}
      {(goal.works ?? []).length > 0 ? (
        <View testID="goal-works">
          <Muted>{t("goals.works")}</Muted>
          {goal.works.map((w) => (
            <Body key={w.id}>{workLabel(w)}</Body>
          ))}
        </View>
      ) : null}
      {(goal.badges ?? []).length > 0 ? (
        <View testID="goal-badges">
          <Muted>{t("goals.badges")}</Muted>
          {goal.badges.map((b) => (
            <View key={b.id}>
              <Body>{b.name}</Body>
              {b.description ? <Muted>{b.description}</Muted> : null}
            </View>
          ))}
        </View>
      ) : null}
      {decide && status === "proposed" ? (
        <>
          {button(t("goals.yes"), "goal-yes", () => set("active"), "primary", full)}
          {full ? <Muted>{t("goals.three")}</Muted> : null}
        </>
      ) : null}
      {decide && status === "active" ? (
        <>
          {button(t("goals.reach"), "goal-reach", () => set("reached"))}
          {button(t("goals.close"), "goal-close", () => set("closed"))}
        </>
      ) : null}
      {decide && !full && (status === "reached" || status === "closed")
        ? button(t("goals.reopen"), "goal-reopen", () => set("active"))
        : null}
      {goal.canChange && (status === "active" || status === "proposed")
        ? button(t("goals.change"), "goal-change", onEdit)
        : null}
      {goal.canChange && status === "proposed"
        ? button(t(goal.mine ? "goals.remove" : "goals.no"), "goal-remove", () => {
            onDone(null);
            change.mutate(
              { removeGoal: goal.id },
              { onSuccess: () => onDone(t("done.goalRemoved")) },
            );
          })
        : null}
    </View>
  );
}

function GoalForm({
  plan,
  goal,
  change,
  onSaved,
  onCancel,
}: {
  plan: DevelopmentPlan;
  /** Null: a new one. */
  goal: DevelopmentGoal | null;
  change: Change;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations();
  const tt = useTranslations("developmentPlans.goalForm");
  const theme = useTheme();
  const online = useOnline();
  const [text, setText] = useState(goal?.text ?? "");
  const [practice, setPractice] = useState(goal?.practice ?? "");
  const [exercises, setExercises] = useState(
    () => goal?.exercises.map(({ versionId, title }) => ({ versionId, title })) ?? [],
  );
  /** Null: not touched, and then nothing is said of them. */
  const [programmes, setProgrammes] = useState<string[] | null>(null);
  const [works, setWorks] = useState<Thing[] | null>(null);
  const [badges, setBadges] = useState<Thing[] | null>(null);
  const choices = useGoalChoices(plan.id, online);
  const pages = choices.data?.pages ?? [];
  const [missing, setMissing] = useState(false);
  const errors = formErrorsOf(change.error).fields;
  // The person's own, for them and for a guardian who decides for the child.
  const choosesProgrammes = plan.as === "person" || (plan.as === "guardian" && plan.can.decide);
  const save = () => {
    if (text.trim() === "") return setMissing(true);
    const words: WriteDevelopmentGoalInput = {
      text: text.trim(),
      practice: practice.trim(),
      exercises: exercises.map((e) => e.versionId),
      ...(choosesProgrammes && programmes ? { programmes } : {}),
      ...(works ? { works: works.map((w) => w.id) } : {}),
      ...(badges ? { badges: badges.map((b) => b.id) } : {}),
    };
    change.mutate({ goalId: goal?.id ?? null, goal: words }, { onSuccess: onSaved });
  };
  return (
    <View style={{ gap: theme.space(3) }} testID="goal-form">
      <Body style={{ fontWeight: "700" }}>
        {goal
          ? tt(goal.status === "proposed" ? "changeProposal" : "changeTitle")
          : t(plan.can.decide ? "developmentPlans.goals.write" : "developmentPlans.goals.propose")}
      </Body>
      <BeforeWriting plan={plan} />
      <HowToWrite />
      <TextField
        label={plan.as === "person" ? tt("own") : tt("other", { name: personLabel(plan.person) })}
        hint={tt("hint")}
        name="goal-text"
        value={text}
        onChange={(value) => {
          setMissing(false);
          setText(value);
        }}
        multiline
        maxLength={DEVELOPMENT_PLAN_LIMITS.goalText}
        error={missing ? "required" : errors.text}
      />
      <TextField
        label={tt("practice")}
        hint={tt("practiceHint")}
        name="goal-practice"
        value={practice}
        onChange={setPractice}
        multiline
        maxLength={DEVELOPMENT_PLAN_LIMITS.practice}
        error={errors.practice}
      />
      <Exercises clubId={plan.clubId} chosen={exercises} onChange={setExercises} />
      {choosesProgrammes ? (
        <Programmes
          personId={plan.person.id}
          chosen={programmes ?? goal?.programmes.map((p) => p.id) ?? []}
          onChange={setProgrammes}
        />
      ) : null}
      <Things
        name="work"
        label={tt("works")}
        add={tt("addWork")}
        chosen={works ?? (goal?.works ?? []).map((w) => ({ id: w.id, label: workLabel(w) }))}
        choices={pages.flatMap((p) =>
          (p?.works ?? []).map((w) => ({ id: w.id, label: workLabel(w) })),
        )}
        max={DEVELOPMENT_PLAN_LIMITS.worksPerGoal}
        onChange={setWorks}
        {...(choices.hasNextPage ? { more: () => void choices.fetchNextPage() } : {})}
      />
      <Things
        name="badge"
        label={tt("badges")}
        add={tt("addBadge")}
        chosen={badges ?? (goal?.badges ?? []).map((b) => ({ id: b.id, label: b.name }))}
        choices={(pages[0]?.badges ?? []).map((b) => ({ id: b.id, label: b.name }))}
        max={DEVELOPMENT_PLAN_LIMITS.badgesPerGoal}
        onChange={setBadges}
      />
      <PlanError error={change.error} retry={save} />
      <Button
        label={goal ? tt("save") : tt(plan.can.decide ? "set" : "send")}
        disabled={!online}
        busy={change.isPending}
        onPress={save}
        testID="goal-save"
      />
      <NeedsConnection />
      <LinkButton label={t("mobile.cancel")} onPress={onCancel} testID="goal-cancel" />
    </View>
  );
}

/** How many of the library are listed before one has to search. */
const LISTED = 8;
/** A search is sent when the typing has paused. */
const PAUSE_MS = 300;

/** Those that are there, and more from the library for whoever may read it. */
function Exercises({
  clubId,
  chosen,
  onChange,
}: {
  clubId: string;
  chosen: readonly { versionId: string; title: string }[];
  onChange: (chosen: { versionId: string; title: string }[]) => void;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState("");
  const [sent, setSent] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSent(search), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [search]);
  const readsLibrary = (useMyClubs().data?.clubs ?? []).some(
    (c) => c.club.id === clubId && c.permissions.includes("club.training_library.read"),
  );
  const room = chosen.length < DEVELOPMENT_PLAN_LIMITS.exercisesPerGoal;
  const open = adding && readsLibrary && online && room;
  const found = useTrainingItems(clubId, sent, open, null, "exercise").data?.items ?? [];
  if (chosen.length === 0 && !readsLibrary) return null;
  return (
    <View style={{ gap: theme.space(1) }} testID="goal-exercises">
      <Body style={{ fontWeight: "600" }}>{t("developmentPlans.goalForm.exercises")}</Body>
      <Muted>{t("developmentPlans.goalForm.exercisesHint")}</Muted>
      {chosen.map((e) => (
        <SwitchField
          key={e.versionId}
          label={e.title}
          value
          onChange={() => onChange(chosen.filter((c) => c.versionId !== e.versionId))}
          name={`goal-has-${e.versionId}`}
        />
      ))}
      {open ? (
        <>
          <TextField
            label={t("training.plan.search")}
            name="goal-exercise-search"
            value={search}
            onChange={setSearch}
            maxLength={100}
          />
          {found
            .filter((item) => !chosen.some((c) => c.versionId === item.versionId))
            .slice(0, LISTED)
            .map((item, i, list) => (
              <Row
                key={item.id}
                last={i === list.length - 1}
                accessibilityLabel={t("training.addNamed", { title: item.title })}
                onPress={() => {
                  onChange([...chosen, { versionId: item.versionId, title: item.title }]);
                  setAdding(false);
                }}
                testID={`goal-add-${item.versionId}`}
              >
                <Body>{item.title}</Body>
              </Row>
            ))}
        </>
      ) : readsLibrary && room ? (
        <LinkButton
          label={t("developmentPlans.goalForm.addExercise")}
          onPress={() => setAdding(true)}
          testID="goal-add-exercise"
        />
      ) : null}
    </View>
  );
}

interface Thing {
  id: string;
  label: string;
}

/** Works or badges under a goal: those that are there, and one more at a time. */
function Things({
  name,
  label,
  add,
  chosen,
  choices,
  max,
  onChange,
  more,
}: {
  name: "work" | "badge";
  label: string;
  add: string;
  chosen: Thing[];
  choices: readonly Thing[];
  max: number;
  onChange: (chosen: Thing[]) => void;
  /** Asks for more to choose from. */
  more?: () => void;
}) {
  const t = useTranslations("developmentPlans.goalForm");
  const theme = useTheme();
  const [adding, setAdding] = useState(false);
  const others =
    chosen.length < max ? choices.filter((c) => !chosen.some((has) => has.id === c.id)) : [];
  if (chosen.length === 0 && others.length === 0) return null;
  return (
    <View style={{ gap: theme.space(1) }} testID={`goal-form-${name}s`}>
      <Body style={{ fontWeight: "600" }}>{label}</Body>
      {chosen.length > 0 ? <Muted>{t("chosenHint")}</Muted> : null}
      {chosen.map((c) => (
        <SwitchField
          key={c.id}
          label={c.label}
          value
          onChange={() => onChange(chosen.filter((has) => has.id !== c.id))}
          name={`goal-has-${c.id}`}
        />
      ))}
      {adding && others.length > 0 ? (
        <>
          {others.map((c, i) => (
            <Row
              key={c.id}
              last={i === others.length - 1}
              accessibilityLabel={`${add}: ${c.label}`}
              onPress={() => {
                onChange([...chosen, c]);
                setAdding(false);
              }}
              testID={`goal-add-${c.id}`}
            >
              <Body>{c.label}</Body>
            </Row>
          ))}
          {more ? (
            <LinkButton label={t("moreWorks")} onPress={more} testID={`goal-more-${name}s`} />
          ) : null}
        </>
      ) : others.length > 0 ? (
        <LinkButton label={add} onPress={() => setAdding(true)} testID={`goal-add-${name}`} />
      ) : null}
    </View>
  );
}

function Programmes({
  personId,
  chosen,
  onChange,
}: {
  personId: string;
  chosen: readonly string[];
  onChange: (chosen: string[]) => void;
}) {
  const t = useTranslations("developmentPlans.goalForm");
  const items = (useProgrammes(personId).data?.items ?? []).flatMap(({ id, title }) =>
    title === null ? [] : [{ id, title }],
  );
  if (items.length === 0) return null;
  const room = chosen.length < DEVELOPMENT_PLAN_LIMITS.programmesPerGoal;
  return (
    <View testID="goal-form-programmes">
      <Body style={{ fontWeight: "600" }}>{t("programmes")}</Body>
      <Muted>{t("programmesHint")}</Muted>
      {items
        .filter(({ id }) => room || chosen.includes(id))
        .map(({ id, title }) => (
          <SwitchField
            key={id}
            label={title}
            value={chosen.includes(id)}
            onChange={(on) =>
              onChange(on ? [...chosen, id] : chosen.filter((other) => other !== id))
            }
            name={`goal-programme-choice-${id}`}
          />
        ))}
    </View>
  );
}
