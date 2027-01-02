// SPDX-License-Identifier: AGPL-3.0-only
// A workout written by hand (P3.25): first what one did, then what that form
// of training has. It goes to the outbox, so saving never waits for the
// network. From a club's session it is one's own result of it, which changes
// nothing at the club. A session at the gym takes an hour: it is kept on the
// phone while it goes on, and is there when the app is opened again. Started
// from a training programme (P3.38), its form, name and exercises are filled
// in, and how each exercise is done can be opened beside it. Started from a
// leader's tip (part D), its form and name are, and never its figures: they
// are what was suggested, not what was done.
import {
  hasExercises,
  isUuid,
  localTime,
  type MyTrainingTip,
  type ProgrammeSession,
  TRAINING_FORM_KEYS,
  WORKOUT_TITLE_MAX,
} from "@laganda/shared";
import { randomUUID } from "expo-crypto";
import { router, useLocalSearchParams } from "expo-router";
import { type ReactNode, useEffect, useState } from "react";
import { View } from "react-native";
import { useLocale, useTimeZone, useTranslations } from "use-intl";

import { useOutbox } from "../../../api/outbox.ts";
import { useProgramme } from "../../../api/training-programmes.ts";
import { useTrainingTip } from "../../../api/workout-sharing.ts";
import {
  dropWorkoutDraft,
  keepWorkoutDraft,
  keptWorkoutDraft,
} from "../../../cache/account-cache.ts";
import { Choice, FormError } from "../../../components/form.tsx";
import { Markdown } from "../../../components/markdown.tsx";
import {
  readWorkout,
  type TypedWorkout,
  typedWorkout,
  useTrainingLabels,
  WorkoutFields,
} from "../../../components/my-training.tsx";
import { ExerciseGuide, exercisesOf, hasGuide } from "../../../components/programmes.tsx";
import { todayDate } from "../../../components/today.ts";
import { useTipLabels } from "../../../components/training-tips.tsx";
import {
  Body,
  Button,
  LinkButton,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../components/ui.tsx";
import { useSession } from "../../../state/session.tsx";

/** A session at the gym that goes on (account-cache.ts). */
interface KeptWorkout {
  clientId: string;
  form: string;
  typed: TypedWorkout;
}

/** What a programme says about the session that is started. */
interface FromProgramme {
  /** As the phone knows it; the outbox finds the server's ID (outbox.ts). */
  programmeId: string;
  session: ProgrammeSession;
  guide: (exerciseId: string) => ReactNode;
}

export default function NewWorkoutScreen() {
  const {
    programmeId = "",
    sessionId = "",
    tipId = "",
  } = useLocalSearchParams<{
    programmeId?: string;
    sessionId?: string;
    tipId?: string;
  }>();
  if (isUuid(tipId)) return <WorkoutOfTip tipId={tipId} />;
  return isUuid(programmeId) && isUuid(sessionId) ? (
    <WorkoutOfProgramme programmeId={programmeId} sessionId={sessionId} />
  ) : (
    <NewWorkout programme={null} />
  );
}

function WorkoutOfProgramme({
  programmeId,
  sessionId,
}: {
  programmeId: string;
  sessionId: string;
}) {
  const t = useTranslations();
  const { view, fresh, isPending, isError } = useProgramme(programmeId);
  const found = view?.content.sessions.find((s) => s.id === sessionId);
  // As it was when it was started, whatever happens to the programme meanwhile.
  const [session, setSession] = useState(found);
  if (!session && found) setSession(found);
  if (!session) {
    if (isPending && !view && !isError) return <Loading label={t("common.loading")} />;
    // Gone since: an ordinary workout.
    return <NewWorkout programme={null} />;
  }
  const guide = (exerciseId: string) => {
    const exercise = session.exercises.find((e) => e.id === exerciseId);
    return exercise && hasGuide(exercise) ? (
      <ExerciseGuide exercise={exercise} media={view?.server?.media ?? []} fresh={fresh} />
    ) : null;
  };
  return <NewWorkout programme={{ programmeId, session, guide }} />;
}

function WorkoutOfTip({ tipId }: { tipId: string }) {
  const t = useTranslations();
  const { personId = "" } = useLocalSearchParams<{ personId?: string }>();
  const { viewingAs: viewing } = useSession();
  const found = useTrainingTip(tipId, viewing || !isUuid(personId) ? null : personId);
  // As it was when it was started: it may be taken back meanwhile.
  const [tip, setTip] = useState(found.data);
  if (!tip && found.data) setTip(found.data);
  if (!tip && found.isPending) return <Loading label={t("common.loading")} />;
  return <NewWorkout programme={null} tip={tip ?? null} />;
}

function NewWorkout({
  programme,
  tip = null,
}: {
  programme: FromProgramme | null;
  tip?: Pick<
    MyTrainingTip,
    "id" | "form" | "title" | "text" | "groupName" | "distanceM" | "durationS" | "fromDay"
  > | null;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const timeZone = useTimeZone() ?? "UTC";
  const outbox = useOutbox();
  const { formName } = useTrainingLabels();
  const tipLabels = useTipLabels();
  const params = useLocalSearchParams<{
    day?: string;
    time?: string;
    personId?: string;
    activityId?: string;
    title?: string;
  }>();
  const { viewingAs: viewing } = useSession();
  // The workout says whose it is: it may be sent when one is viewing as another child.
  const personId = viewing ?? (isUuid(params.personId ?? "") ? params.personId! : null);
  const draftKey = [
    personId ?? "me",
    params.activityId ?? programme?.session.id ?? tip?.id ?? "",
  ].join(":");
  const [kept] = useState(() => keptWorkoutDraft(draftKey) as KeptWorkout | null);
  const [restored, setRestored] = useState(kept !== null);
  // A form from a newer server is chosen by hand.
  const begins =
    programme?.session.form ?? TRAINING_FORM_KEYS.find((key) => key === tip?.form) ?? null;
  const [form, setForm] = useState<string | null>(kept?.form ?? begins);
  const [errors, setErrors] = useState<Record<string, string>>({});
  // One workout, however often the button is tapped.
  const [clientId] = useState(() => kept?.clientId ?? randomUUID());
  const [sent, setSent] = useState(false);
  const empty = (): TypedWorkout => {
    const typed = typedWorkout(
      {
        day: /^\d{4}-\d{2}-\d{2}$/.test(params.day ?? "") ? params.day! : todayDate(),
        time: /^\d{2}:\d{2}$/.test(params.time ?? "")
          ? params.time!
          : localTime(new Date(), timeZone),
      },
      locale,
    );
    if (tip) return { ...typed, title: tip.title.slice(0, WORKOUT_TITLE_MAX) };
    if (!programme) return typed;
    return {
      ...typed,
      title: programme.session.title,
      exercises: exercisesOf(programme.session).map((e) => ({
        name: e.name,
        ...(e.library ? { library: e.library } : {}),
        sets: [],
        next: null,
        programme: { exerciseId: e.id, sets: e.sets },
      })),
    };
  };
  const [typed, setTyped] = useState(() => kept?.typed ?? empty());
  useEffect(() => {
    if (!sent && form && hasExercises(form) && typed.exercises.length > 0) {
      keepWorkoutDraft(draftKey, { clientId, form, typed } satisfies KeptWorkout);
    }
  }, [clientId, draftKey, form, sent, typed]);
  const save = () => {
    if (!form || sent) return;
    const read = readWorkout(form, typed, timeZone);
    if ("errors" in read) return setErrors(read.errors);
    setSent(true);
    dropWorkoutDraft(draftKey);
    outbox({
      kind: "workout",
      workout: {
        ...read.workout,
        clientId,
        ...(personId ? { personId } : {}),
        activityId: isUuid(params.activityId ?? "") ? params.activityId! : null,
        ...(programme
          ? {
              programme: {
                programmeId: programme.programmeId,
                sessionId: programme.session.id,
              },
            }
          : {}),
        ...(tip ? { tipId: tip.id } : {}),
      },
    });
    router.back();
  };
  return (
    <Screen testID="workout-new-screen">
      {params.activityId && params.title ? (
        <Muted testID="workout-session">{t("myTraining.resultOf", { title: params.title })}</Muted>
      ) : null}
      {programme?.session.text ? (
        <Markdown source={programme.session.text} testID="workout-programme-text" />
      ) : null}
      {tip ? (
        <View testID="workout-tip">
          <Muted>{t("workoutSharing.myTips.from", { group: tip.groupName })}</Muted>
          <Body style={{ fontWeight: "600" }}>{tip.title}</Body>
          <Muted>{tipLabels.facts(tip)}</Muted>
          {tip.text ? <Body>{tip.text}</Body> : null}
        </View>
      ) : null}
      {form && restored ? (
        <>
          <Muted testID="workout-restored">{t("myTraining.exercises.restored")}</Muted>
          <LinkButton
            label={t("myTraining.exercises.startOver")}
            onPress={() => {
              dropWorkoutDraft(draftKey);
              setRestored(false);
              setForm(begins);
              setTyped(empty());
            }}
            testID="workout-start-over"
          />
        </>
      ) : null}
      {form ? (
        <>
          <Choice<string>
            label={t("myTraining.form.title")}
            name="workout-form"
            value={form}
            onChange={setForm}
            options={TRAINING_FORM_KEYS.map((key) => ({ value: key, label: formName(key) }))}
          />
          <WorkoutFields
            form={form}
            typed={typed}
            onChange={(change) => setTyped((now) => ({ ...now, ...change }))}
            errors={errors}
            // As it was fetched beforehand: "viewing as" is in the request itself.
            personId={viewing ? null : personId}
            splits={[]}
            {...(programme ? { guide: programme.guide } : {})}
          />
          <FormError errors={{ form: null, fields: errors }} />
          <Button label={t("myTraining.form.save")} onPress={save} testID="workout-save" />
        </>
      ) : (
        <Section title={t("myTraining.form.title")} testID="workout-forms">
          {TRAINING_FORM_KEYS.map((key, i) => (
            <Row
              key={key}
              last={i === TRAINING_FORM_KEYS.length - 1}
              onPress={() => setForm(key)}
              testID={`workout-form-${key}`}
            >
              <Body>{formName(key)}</Body>
            </Row>
          ))}
        </Section>
      )}
    </Screen>
  );
}
