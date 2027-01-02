// SPDX-License-Identifier: AGPL-3.0-only
// One workout (P3.25): what was done, who can see it in plain words, showing
// it to a team's leaders and what they and the person write about it, and
// changing or deleting it (with a connection). Shown at once from the list
// it was opened in.
import { enumKey } from "@laganda/i18n";
import { hasExercises, personLabel } from "@laganda/shared";
import { router } from "expo-router";
import { useState } from "react";
import { Alert } from "react-native";
import { useLocale, useTranslations } from "use-intl";

import { useChangeTraining, useWorkout, type Workout } from "../../../api/my-training.ts";
import { useMe, useMyWards } from "../../../api/queries.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import { EditButton, FormError, formErrorsOf, useOnline } from "../../../components/form.tsx";
import { OwnWorkoutFriends, useFriendsOfWorkout } from "../../../components/friend-comments.tsx";
import { useSetLabels } from "../../../components/gym.tsx";
import {
  readWorkout,
  typedWorkout,
  useTrainingLabels,
  WorkoutFields,
} from "../../../components/my-training.tsx";
import { useIdParam } from "../../../components/route-id.ts";
import { WorkoutSplits } from "../../../components/splits.tsx";
import {
  Body,
  Button,
  Heading,
  LinkButton,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../components/ui.tsx";
import { OwnWorkoutComments } from "../../../components/workout-comments.tsx";
import { WorkoutAudience } from "../../../components/workout-sharing.tsx";
import { useFormatter } from "../../../i18n/use-formatter.ts";
import NotFound from "../../+not-found.tsx";

export default function WorkoutScreen() {
  const workoutId = useIdParam("workoutId");
  if (!workoutId) return <NotFound />;
  return <WorkoutPage workoutId={workoutId} />;
}

function WorkoutPage({ workoutId }: { workoutId: string }) {
  const t = useTranslations();
  const format = useFormatter();
  const online = useOnline();
  const { formName, facts } = useTrainingLabels();
  const labels = useSetLabels();
  const me = useMe();
  const wards = useMyWards();
  const found = useWorkout(workoutId);
  const remove = useChangeTraining();
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const workout = found.data;
  const ofChild =
    workout !== undefined && me.data !== undefined && workout.personId !== me.data.personId;
  const friends = useFriendsOfWorkout(workoutId, ofChild);
  if (!workout) {
    if (found.isError)
      return (
        <Screen>
          <ErrorView error={found.error} onRetry={() => void found.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  const ward =
    workout.personId === me.data?.personId
      ? undefined
      : wards.data?.wards.find((w) => w.person.id === workout.personId)?.person;
  const name = ward ? personLabel(ward) : "";
  const started = new Date(workout.startedAt);
  const named = (label: string, key: ReturnType<typeof enumKey>) =>
    key === "common.other" ? [] : [{ label, value: t(key) }];
  const { stroke } = workout.measures as { stroke?: string };
  const rows = [
    ...facts(workout),
    ...(stroke ? named(t("myTraining.form.stroke"), enumKey("myTraining.strokes", stroke)) : []),
    ...(workout.feeling
      ? named(t("myTraining.facts.feeling"), enumKey("myTraining.feelings", workout.feeling))
      : []),
  ];
  return (
    <Screen
      testID="workout-screen"
      refreshing={found.isRefetching}
      onRefresh={() => void found.refetch()}
    >
      <Heading>{workout.title ?? formName(workout.form)}</Heading>
      <Muted>
        {[
          ...(name ? [name] : []),
          ...(workout.title ? [formName(workout.form)] : []),
          format.dateTime(started, { dateStyle: "full", timeZone: workout.timeZone }),
          format.dateTime(started, { timeStyle: "short", timeZone: workout.timeZone }),
        ].join(" · ")}
      </Muted>
      {rows.length > 0 ? (
        <Section testID="workout-facts">
          {rows.map((f, i) => (
            <Row key={f.label} last={i === rows.length - 1}>
              <Muted>{f.label}</Muted>
              <Body style={{ fontWeight: "600" }}>{f.value}</Body>
            </Row>
          ))}
        </Section>
      ) : null}
      {workout.exercises?.length ? (
        <Section title={t("myTraining.exercises.title")} testID="workout-exercises">
          {workout.exercises.map((e, i, all) => (
            <Row
              key={i}
              last={i === all.length - 1}
              {...(e.exerciseId
                ? {
                    onPress: () =>
                      router.push(
                        `/my-training/exercise/${e.exerciseId}${ward ? `?personId=${workout.personId}` : ""}`,
                      ),
                  }
                : {})}
            >
              <Body style={{ fontWeight: "600" }}>
                {e.name ?? t("myTraining.exercises.hidden")}
              </Body>
              <Muted>{labels.all(e.sets)}</Muted>
            </Row>
          ))}
        </Section>
      ) : null}
      <WorkoutSplits form={workout.form} splits={workout.splits} />
      {workout.note ? <Body testID="workout-note-text">{workout.note}</Body> : null}
      {workout.activityId ? (
        <LinkButton
          label={t("myTraining.fromSession")}
          onPress={() => router.push(`/activities/${workout.activityId}`)}
          testID="workout-activity"
        />
      ) : null}
      <WorkoutAudience
        workout={workout}
        wardName={ward ? name : null}
        friends={friends?.sees ?? false}
      />
      {friends ? (
        <OwnWorkoutFriends workoutId={workoutId} friends={friends} ward={ofChild} />
      ) : null}
      <OwnWorkoutComments workoutId={workoutId} wardName={ward ? name : null} />
      {workout.canManage && editing ? (
        <EditWorkout
          workout={workout}
          personId={ward ? workout.personId : null}
          onSaved={() => {
            setEditing(false);
            setSaved(true);
          }}
        />
      ) : null}
      {workout.canManage && !editing ? (
        <>
          <EditButton
            label={t("myTraining.form.edit")}
            saved={saved}
            // Opened from a list, which leaves the exercises out.
            disabled={!online || (hasExercises(workout.form) && !workout.exercises)}
            onPress={() => {
              setSaved(false);
              setEditing(true);
            }}
            testID="workout-edit"
          />
          <Button
            label={t("myTraining.delete")}
            kind="danger"
            disabled={!online}
            busy={remove.isPending}
            onPress={() =>
              Alert.alert(t("myTraining.delete"), t("myTraining.deleteBody"), [
                { text: t("mobile.cancel"), style: "cancel" },
                {
                  text: t("myTraining.delete"),
                  style: "destructive",
                  onPress: () =>
                    remove.mutate({ workoutId, workout: null }, { onSuccess: () => router.back() }),
                },
              ])
            }
            testID="workout-delete"
          />
          {online ? null : <Muted>{t("mobile.needsConnection")}</Muted>}
          <FormError errors={formErrorsOf(remove.error)} />
        </>
      ) : null}
    </Screen>
  );
}

/** The workout's form, begun from how it was when the editor opened. */
function EditWorkout({
  workout,
  personId,
  onSaved,
}: {
  workout: Workout;
  personId: string | null;
  onSaved: () => void;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const online = useOnline();
  const save = useChangeTraining();
  const [typed, setTyped] = useState(() => typedWorkout({ day: "", time: "" }, locale, workout));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const remote = formErrorsOf(save.error);
  return (
    <>
      <WorkoutFields
        form={workout.form}
        typed={typed}
        onChange={(change) => setTyped((now) => ({ ...now, ...change }))}
        errors={errors}
        remote={remote}
        personId={personId}
        workoutId={workout.id}
        splits={workout.splits}
      />
      <FormError errors={remote.form ? remote : { form: null, fields: errors }} />
      <Button
        label={t("myTraining.form.save")}
        disabled={!online}
        busy={save.isPending}
        onPress={() => {
          const read = readWorkout(workout.form, typed, workout.timeZone);
          setErrors("errors" in read ? read.errors : {});
          if ("errors" in read) return;
          save.mutate(
            { workoutId: workout.id, workout: read.workout },
            { onSuccess: () => onSaved() },
          );
        }}
        testID="workout-save"
      />
      {online ? null : <Muted>{t("mobile.needsConnection")}</Muted>}
    </>
  );
}
