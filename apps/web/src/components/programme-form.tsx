// SPDX-License-Identifier: AGPL-3.0-only
// The form a training programme is written in (P3.38), new or changed. A file
// of its own: only the pages for writing load the editor and the fields.
import {
  type GivenProgramme,
  type PersonSummary,
  type ProgrammeContent,
  TRAINING_MEDIA_LIMITS,
  TRAINING_MEDIA_TYPES,
  TRAINING_PROGRAMME_LIMITS,
  type TrainingProgramme,
  uuidv7,
} from "@laganda/shared";
import { TRAINING_FORM_KEYS } from "@laganda/shared/training-forms";
import { personLabel } from "@laganda/ui";
import type { ReactNode } from "react";

import { currentPath, requireSession } from "../server/data.ts";
import { ActionForm, inputClass } from "./action-form.tsx";
import { EditorTexts } from "./editor/editor-texts.tsx";
import { exerciseNames } from "./exercise-names.ts";
import { fieldCodesOf } from "./field-errors.ts";
import { ProgrammeFields } from "./lazy-programme-fields.tsx";
import type { ProgrammeTexts, ProgrammeValues } from "./programme-fields.tsx";
import { mediaTexts, programmeLabels, PROGRAMMES } from "./programme-labels.ts";
import type { MediaFieldTexts } from "./programme-media-fields.tsx";
import { groupSets } from "./programme-sets.ts";

const MB = 1024 * 1024;

/** The programme as its fields hold it. */
function valuesOf(
  { title, text, sessions }: ProgrammeContent,
  media: TrainingProgramme["media"],
  locale: string,
): ProgrammeValues {
  const typed = (value: number | null, by = 1) =>
    value === null
      ? ""
      : new Intl.NumberFormat(locale, { maximumFractionDigits: 3, useGrouping: false }).format(
          value / by,
        );
  return {
    title,
    text,
    sessions: sessions.map((s) => ({
      ...s,
      exercises: s.exercises.map((e) => ({
        id: e.id,
        name: e.name,
        library: e.library ? `${e.library.clubId}:${e.library.itemId}` : "",
        text: e.text,
        sets: groupSets(e.sets).map(({ count, set }) => ({
          count: String(count),
          reps: typed(set.reps),
          weight: typed(set.weightG, 1000),
          seconds: typed(set.seconds),
          distance: typed(set.distanceM),
        })),
        media: e.media.map((m) => ({
          ...m,
          media: media.find((one) => one.id === m.mediaId) ?? null,
        })),
        links: e.links.map(({ url, caption }) => ({ url, caption: caption ?? "" })),
      })),
    })),
  };
}

/** To whom a leader's programme goes (P3.38 part B). */
export interface GivenTo {
  groupId: string;
  clubId: string;
  /** Those it can be for, when it is for one person; null: the whole group. */
  people: readonly PersonSummary[] | null;
}

export async function ProgrammeForm({
  personId,
  self,
  canAddMedia,
  programme,
  given,
  error,
}: {
  personId: string;
  /** It is one's own. */
  self: boolean;
  canAddMedia: boolean;
  /** The one that is changed. */
  programme?: TrainingProgramme | GivenProgramme;
  /** It is a leader's to a group, or to somebody in it; `personId` is the leader. */
  given?: GivenTo;
  /** What became of the last try. */
  error: string | null;
}) {
  const action = given
    ? programme
      ? "given-programme-save"
      : "given-programme-give"
    : programme
      ? "training-programme-save"
      : "training-programme-add";
  const [session, path, { t, locale, formName, weekdays }, names] = await Promise.all([
    requireSession(),
    currentPath(),
    programmeLabels(),
    exerciseNames(personId, given?.clubId ?? null),
  ]);
  const wrong = fieldCodesOf(new URL(path, "https://internal.invalid").searchParams, action);
  const web = (
    key:
      | "sessions"
      | "newSession"
      | "newExercise"
      | "how"
      | "setsHint"
      | "addSets"
      | "show"
      | "removeAtSave"
      | "wait"
      | "whoFirst"
      | "cancel"
      | "conflict"
      | "openSaved"
      | "replace",
  ) => t(`trainingProgrammes.web.${key}`);
  const field = (key: "title" | "text" | "sessionTitle" | "sessionText" | "form" | "week") =>
    t(`trainingProgrammes.fields.${key}`);
  const code = (
    name:
      | "training_media_unknown"
      | "training_media_full"
      | "training_storage_full"
      | "training_media_age"
      | "training_media_not_sent"
      | "training_media_unavailable"
      | "failed",
  ) => [name, t(`joinErrors.${name}`)] as const;
  const mb = (bytes: number) => ({ mb: bytes / MB });
  const { pictureBytes, filmUploadBytes } = TRAINING_MEDIA_LIMITS;

  const texts: ProgrammeTexts = {
    title: field("title"),
    text: field("text"),
    sessions: web("sessions"),
    sessionTitle: field("sessionTitle"),
    sessionText: field("sessionText"),
    form: field("form"),
    forms: Object.fromEntries(TRAINING_FORM_KEYS.map((key) => [key, formName(key)])),
    week: field("week"),
    anyWeek: t("trainingProgrammes.anyWeek"),
    weekNumber: t("trainingProgrammes.weekNumber", { week: "{week}" }),
    weekday: t("trainingProgrammes.fields.weekday"),
    anyDay: t("trainingProgrammes.fields.anyDay"),
    weekdays: weekdays.map((day) => day.charAt(0).toLocaleUpperCase(locale) + day.slice(1)),
    exercises: t("myTraining.exercises.title"),
    exercise: t("trainingProgrammes.fields.exercise"),
    how: web("how"),
    exerciseText: t("trainingProgrammes.fields.exerciseText"),
    setsHint: web("setsHint"),
    sets: {
      count: t("trainingProgrammes.fields.sets"),
      reps: t("trainingProgrammes.fields.reps"),
      weight: t("trainingProgrammes.fields.weight"),
      seconds: t("trainingProgrammes.fields.seconds"),
      distance: t("trainingProgrammes.fields.distance"),
    },
    addSets: web("addSets"),
    removeSets: t("trainingProgrammes.web.removeSets", { row: "{row}" }),
    links: t("trainingProgrammes.fields.links"),
    linkHint: t("training.videoHint"),
    linkUrl: t("training.videoUrl"),
    linkCaption: t("training.videoCaption"),
    addSession: t("trainingProgrammes.addSession"),
    removeSession: t("trainingProgrammes.removeSession"),
    newSession: web("newSession"),
    addExercise: t("trainingProgrammes.addExercise"),
    removeExercise: t("trainingProgrammes.removeExercise"),
    newExercise: web("newExercise"),
    up: t("trainingProgrammes.moveUp", { name: "{name}" }),
    down: t("trainingProgrammes.moveDown", { name: "{name}" }),
    show: web("show"),
    movedTo: t("trainingProgrammes.web.movedTo", { name: "{name}", place: "{place}" }),
    removeAtSave: web("removeAtSave"),
    save: t(given && !programme ? "givenProgrammes.leader.give" : "common.save"),
    wait: web("wait"),
  };
  const media: MediaFieldTexts = {
    ...mediaTexts(t),
    add: {
      picture: t("trainingProgrammes.media.addPicture"),
      film: t("trainingProgrammes.media.addFilm"),
    },
    named: {
      picture: t("trainingProgrammes.web.pictureNumber", { number: "{number}" }),
      film: t("trainingProgrammes.web.filmNumber", { number: "{number}" }),
    },
    remove: t("trainingProgrammes.media.remove", { name: "{name}" }),
    who: t("trainingProgrammes.media.whoTitle"),
    shows: {
      nobody: t("trainingProgrammes.media.who.nobody"),
      self: t(self ? "trainingProgrammes.media.who.self" : "trainingProgrammes.media.who.child"),
      adult: t("trainingProgrammes.media.who.adult"),
    },
    rule: t(given ? "givenProgrammes.leader.mediaRule" : "trainingProgrammes.media.rule"),
    keepSound: t("trainingProgrammes.media.keepSound"),
    limit: {
      picture: t("trainingProgrammes.web.pictureLimit", mb(pictureBytes)),
      film: `${t("trainingProgrammes.media.filmLimit")} ${t("trainingProgrammes.web.filmLimit", mb(filmUploadBytes))}`,
    },
    choose: {
      picture: t("trainingProgrammes.web.choosePicture"),
      film: t("trainingProgrammes.web.chooseFilm"),
    },
    whoFirst: web("whoFirst"),
    cancel: web("cancel"),
    sending: t("trainingProgrammes.web.sending", { percent: "{percent}" }),
    again: t("common.retry"),
    alt: t("trainingProgrammes.fields.alt"),
    guardianAdds: t(
      given ? "givenProgrammes.leader.mediaNeedsTraining" : "trainingProgrammes.media.guardianAdds",
    ),
    wrongType: {
      picture: t("trainingProgrammes.web.pictureType"),
      film: t("trainingProgrammes.web.filmType"),
    },
    tooLarge: {
      picture: t("trainingProgrammes.web.tooLarge", mb(pictureBytes)),
      film: t("trainingProgrammes.web.tooLarge", mb(filmUploadBytes)),
    },
    errors: Object.fromEntries([
      code("training_media_unknown"),
      code("training_media_full"),
      code("training_storage_full"),
      code("training_media_age"),
      code("training_media_not_sent"),
      code("training_media_unavailable"),
      code("failed"),
    ]),
  };
  const limits = TRAINING_PROGRAMME_LIMITS;
  const initial: ProgrammeValues = programme
    ? valuesOf(programme.content, programme.media, locale)
    : {
        title: "",
        text: "",
        sessions: [
          {
            id: uuidv7(),
            title: "",
            form: "gym",
            week: null,
            weekday: null,
            text: "",
            exercises: [
              { id: uuidv7(), name: "", library: "", text: "", sets: [], media: [], links: [] },
            ],
          },
        ],
      };
  let hidden: ReactNode;
  if (programme) hidden = <input type="hidden" name="programmeId" value={programme.id} />;
  else if (!given) hidden = <input type="hidden" name="personId" value={personId} />;
  else
    hidden = (
      <>
        <input type="hidden" name="groupId" value={given.groupId} />
        {given.people ? (
          <>
            <input type="hidden" name="to" value="one" />
            <label className="block space-y-1">
              <span className="block text-sm font-medium">{t("givenProgrammes.leader.whom")}</span>
              <select
                name="personId"
                required
                defaultValue=""
                className={inputClass}
                data-testid="given-whom"
              >
                <option value="">{t("givenProgrammes.leader.choose")}</option>
                {given.people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {personLabel(p)}
                  </option>
                ))}
              </select>
            </label>
          </>
        ) : null}
      </>
    );
  const conflictCode = given ? "given_programme_changed" : "training_programme_changed";
  return (
    <ActionForm action={action} className="space-y-6" guard testId="programme-form">
      {hidden}
      <p className="without-script text-sm" data-testid="programme-without-script">
        {t("trainingProgrammes.web.withoutScript")}
      </p>
      <EditorTexts>
        <ProgrammeFields
          initial={initial}
          names={names}
          wrong={wrong.map((w) => w.name)}
          limits={{
            title: limits.title,
            text: limits.text,
            sessions: limits.sessions,
            sessionTitle: limits.sessionTitle,
            sessionText: limits.sessionText,
            exerciseText: limits.exerciseText,
            weeks: limits.weeks,
            links: TRAINING_MEDIA_LIMITS.linksPerExercise,
          }}
          media={{
            csrf: session.record.csrf,
            personId,
            canAdd: canAddMedia,
            types: TRAINING_MEDIA_TYPES,
            bytes: { picture: pictureBytes, film: filmUploadBytes },
            perExercise: {
              picture: TRAINING_MEDIA_LIMITS.picturesPerExercise,
              film: TRAINING_MEDIA_LIMITS.filmsPerExercise,
            },
            texts: media,
          }}
          texts={texts}
          {...(programme ? { revision: programme.revision } : { clientId: uuidv7() })}
          conflict={
            programme && error === conflictCode
              ? {
                  revision: programme.revision,
                  text: web("conflict"),
                  href: given
                    ? `/groups/${given.groupId}/given-programmes/${programme.id}`
                    : `${PROGRAMMES}/${programme.id}`,
                  open: web("openSaved"),
                  replace: web("replace"),
                }
              : null
          }
        />
      </EditorTexts>
    </ActionForm>
  );
}
