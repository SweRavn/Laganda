// SPDX-License-Identifier: AGPL-3.0-only
// Writing a simple exercise (P3.13 part B): what it is called, how it is
// done (with formatting and pictures, P3.28 part D), how long, and a photo
// of the sketch. It becomes the last part of the activity's plan; everything
// else about it is written on the web.
import { TRAINING_MINUTES_MAX, TRAINING_PICTURES_MAX } from "@laganda/shared";
import { Image } from "expo-image";
import { router } from "expo-router";
import { useState } from "react";
import { Alert, View } from "react-native";
import { useLocale, useTranslations } from "use-intl";

import { useActivity } from "../../../api/queries.ts";
import { useTextDraft } from "../../../api/text-drafts.ts";
import { type Photo, useTrainingPlans, useWriteExercise } from "../../../api/training.ts";
import {
  Field,
  FormError,
  formErrorsOf,
  mergeErrors,
  TextField,
  useOnline,
} from "../../../components/form.tsx";
import { useIdParam } from "../../../components/route-id.ts";
import { DraftKept, useDraftPictures } from "../../../components/text-draft.tsx";
import { TextEditorField } from "../../../components/text-editor.tsx";
import { choosePhoto } from "../../../components/text-pictures.ts";
import { plansOffered } from "../../../components/training-plan.tsx";
import { Button, Loading, Muted, Screen } from "../../../components/ui.tsx";
import NotFound from "../../+not-found.tsx";

const NEW = { title: "", instructions: "", minutes: "" };

export default function WriteExerciseScreen() {
  const activityId = useIdParam("activityId");
  if (!activityId) return <NotFound />;
  return <Exercise activityId={activityId} />;
}

function Exercise({ activityId }: { activityId: string }) {
  const t = useTranslations();
  const locale = useLocale();
  const online = useOnline();
  const activity = useActivity(activityId);
  const plans = useTrainingPlans(activityId, activity.data?.canPlan === true);
  const write = useWriteExercise(activity.data?.clubId ?? "", activityId, locale, plans.data);
  const writing = useTextDraft(`exercise:${activityId}`, NEW);
  const { title, instructions, minutes } = writing.draft;
  const pictures = useDraftPictures(writing, []);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  if (activity.data && !(activity.data.canPlan && plansOffered(activity.data))) return <NotFound />;
  // Without the plan as it is now, saving would replace it.
  if (!activity.data || !plans.data) return <Loading label={t("common.loading")} />;

  const pick = async (camera: boolean) => {
    const chosen = await choosePhoto(t, camera ? "camera" : "library");
    if (chosen) setPhoto(chosen);
  };
  const save = () => {
    const length = minutes.trim() === "" ? null : Number(minutes);
    const found: Record<string, string> = {};
    if (!title.trim()) found.title = "required";
    if (
      length !== null &&
      !(Number.isInteger(length) && length > 0 && length <= TRAINING_MINUTES_MAX)
    )
      found.minutes = "invalid_number";
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    write.mutate(
      {
        title: title.trim(),
        instructions: instructions.trim(),
        minutes: length,
        photo,
        draft: writing,
      },
      {
        onSuccess: ({ photoLost }) => {
          writing.clear();
          if (photoLost) Alert.alert(t("training.plan.photoFailed"));
          router.back();
        },
      },
    );
  };
  const shown = mergeErrors(errors, formErrorsOf(write.error));
  return (
    <Screen testID="training-exercise-screen">
      {online ? null : <Muted testID="needs-connection">{t("training.plan.needsNetwork")}</Muted>}
      <Muted>{t("training.plan.writeHint")}</Muted>
      <DraftKept writing={writing} />
      <TextField
        label={t("training.fields.title")}
        name="title"
        value={title}
        onChange={(value) => writing.change({ title: value })}
        maxLength={120}
        error={shown.fields.title}
      />
      <TextEditorField
        label={t("training.fields.instructions")}
        name="instructions"
        value={instructions}
        onChange={(value) => writing.change({ instructions: value })}
        maxLength={5000}
        hint={t("training.noNames")}
        plainHint={t("trainingProgrammes.app.textHint")}
        headings
        pictures={{
          ...pictures,
          // One is for the photo below.
          max: TRAINING_PICTURES_MAX - 1,
          rule: t("training.pictureRule"),
        }}
        error={shown.fields.instructions}
      />
      <TextField
        label={t("training.fields.minutes")}
        name="minutes"
        value={minutes}
        onChange={(value) => writing.change({ minutes: value })}
        keyboardType="number-pad"
        maxLength={3}
        error={shown.fields.minutes}
      />
      <Field label={t("training.plan.photo")} name="photo" hint={t("training.plan.photoHelp")}>
        {photo ? (
          <Image
            source={{ uri: photo.uri }}
            contentFit="contain"
            cachePolicy="none"
            style={{ width: "100%", height: 220 }}
            accessible={false}
            testID="exercise-photo"
          />
        ) : null}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {photo ? (
            <Button
              kind="secondary"
              label={t("training.plan.photoRemove")}
              onPress={() => setPhoto(null)}
              testID="photo-remove"
            />
          ) : (
            <>
              <Button
                kind="secondary"
                label={t("training.plan.photoTake")}
                onPress={() => void pick(true)}
                testID="photo-camera"
              />
              <Button
                kind="secondary"
                label={t("training.plan.photoChoose")}
                onPress={() => void pick(false)}
                testID="photo-library"
              />
            </>
          )}
        </View>
      </Field>
      <FormError errors={shown} />
      <Button
        label={t("training.plan.saveExercise")}
        disabled={!online}
        busy={write.isPending}
        onPress={save}
        testID="save-exercise"
      />
    </Screen>
  );
}
