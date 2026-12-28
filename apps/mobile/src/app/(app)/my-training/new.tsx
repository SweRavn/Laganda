// SPDX-License-Identifier: AGPL-3.0-only
// A workout written by hand (P3.25): first what one did, then what that form
// of training has. It goes to the outbox, so saving never waits for the
// network. From a club's session it is one's own result of it, which changes
// nothing at the club.
import { isUuid, localTime, TRAINING_FORM_KEYS } from "@laganda/shared";
import { randomUUID } from "expo-crypto";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { useLocale, useTimeZone, useTranslations } from "use-intl";

import { useOutbox } from "../../../api/outbox.ts";
import { Choice, FormError } from "../../../components/form.tsx";
import {
  readWorkout,
  typedWorkout,
  useTrainingLabels,
  WorkoutFields,
} from "../../../components/my-training.tsx";
import { todayDate } from "../../../components/today.ts";
import { Body, Button, Muted, Row, Screen, Section } from "../../../components/ui.tsx";

export default function NewWorkoutScreen() {
  const t = useTranslations();
  const locale = useLocale();
  const timeZone = useTimeZone() ?? "UTC";
  const outbox = useOutbox();
  const { formName } = useTrainingLabels();
  const params = useLocalSearchParams<{
    day?: string;
    time?: string;
    personId?: string;
    activityId?: string;
    title?: string;
  }>();
  const [form, setForm] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  // One workout, however often the button is tapped.
  const [clientId] = useState(() => randomUUID());
  const [sent, setSent] = useState(false);
  const [typed, setTyped] = useState(() =>
    typedWorkout(
      {
        day: /^\d{4}-\d{2}-\d{2}$/.test(params.day ?? "") ? params.day! : todayDate(),
        time: /^\d{2}:\d{2}$/.test(params.time ?? "")
          ? params.time!
          : localTime(new Date(), timeZone),
      },
      locale,
    ),
  );
  const save = () => {
    if (!form || sent) return;
    const read = readWorkout(form, typed, timeZone);
    if ("errors" in read) return setErrors(read.errors);
    setSent(true);
    outbox({
      kind: "workout",
      workout: {
        ...read.workout,
        clientId,
        ...(isUuid(params.personId ?? "") ? { personId: params.personId! } : {}),
        activityId: isUuid(params.activityId ?? "") ? params.activityId! : null,
      },
    });
    router.back();
  };
  return (
    <Screen testID="workout-new-screen">
      {params.activityId && params.title ? (
        <Muted testID="workout-session">{t("myTraining.resultOf", { title: params.title })}</Muted>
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
