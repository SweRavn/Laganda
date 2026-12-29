// SPDX-License-Identifier: AGPL-3.0-only
// Writing a training programme (P3.38): what it is called and is for, its
// sessions and their exercises, one of each open at a time. What is typed is
// on the phone at once, so that a call, the camera or a closed app loses
// nothing. "Spara" never waits for the network, nor for pictures and films.
// A leader writes one for others with the same editor (part B, `given`): then
// it is given at once, or not at all.
import {
  EXERCISE_NAME_MAX,
  EXERCISE_SETS_MAX,
  exerciseNameKey,
  hasExercises,
  type ProgrammeContent,
  TRAINING_FORM_KEYS,
  TRAINING_MEDIA_LIMITS,
  TRAINING_PROGRAMME_LIMITS,
  type TrainingFormKey,
  type TrainingMedia,
  type TrainingMediaKind,
  WORKOUT_EXERCISES_MAX,
} from "@laganda/shared";
import { randomUUID } from "expo-crypto";
import { type ComponentProps, type ReactNode, useRef, useState } from "react";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import { type DraftStore, ON_PHONE } from "../api/given-programmes.ts";
import { useMyExercises } from "../api/my-training.ts";
import { PROGRAMME_DRAFT, sameContent } from "../api/programme-outbox.ts";
import {
  useMediaKinds,
  useMediaQueue,
  useProgrammeActions,
  useTidyMedia,
} from "../api/training-programmes.ts";
import { useSession } from "../state/session.tsx";
import { useTheme } from "../theme.ts";
import { Choice, FormError, formErrorsOf, TextField, useOnline } from "./form.tsx";
import { ExercisePicker, knownExercises } from "./gym.tsx";
import { Markdown } from "./markdown.tsx";
import { useTrainingLabels } from "./my-training.tsx";
import { readPlannedSets, usePlannedSets } from "./planned-sets.ts";
import { AddProgrammeMedia, ProgrammeMedia } from "./programme-media.tsx";
import {
  fieldOf,
  moved,
  readProgramme,
  type TypedExercise,
  type TypedProgramme,
  typedProgramme,
  type TypedSession,
} from "./programme-typed.ts";
import { useProgrammeLabels } from "./programmes.tsx";
import { Body, Button, LinkButton, Muted, Row, Section } from "./ui.tsx";

/** What the editor began from; kept with what has been typed since. */
export interface Origin {
  /** How the phone knows it: a new one's clientId, made before anything is typed. */
  key: string;
  id: string | null;
  clientId: string;
  base: number | null;
  /** Null for a new one. */
  from: ProgrammeContent | null;
}
interface KeptProgramme extends Origin {
  typed: TypedProgramme;
}

/** One for others, that a leader writes. */
export interface GivenEditing {
  /** Its exercises may be from this club's library only. */
  clubId: string;
  drafts: DraftStore;
  draftKey: string;
  label: string;
  /** `base`: the revision it was changed from; null for a new one. */
  send: (
    written: { clientId: string; content: ProgrammeContent; base: number | null },
    done: () => void,
  ) => void;
  busy: boolean;
  error: unknown;
  /** It was changed elsewhere, and this one is to replace that. */
  replaces: boolean;
  /** Instead of the buttons, for a leader who has not said yes to "Min träning". */
  withoutMedia: ReactNode;
}

export function ProgrammeEditor({
  start,
  personId,
  media,
  canAddMedia,
  given,
  onSaved,
}: {
  /** Null: a new one. */
  start: Origin | null;
  /** Whose it is. */
  personId: string;
  /** What the server said of the pictures and films. */
  media: readonly TrainingMedia[];
  /** Undefined until the server has said: under 13 a guardian adds them. */
  canAddMedia: boolean | undefined;
  given?: GivenEditing;
  onSaved: (key: string) => void;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const { personId: me } = useSession();
  const planned = usePlannedSets();
  const actions = useProgrammeActions();
  const queue = useMediaQueue();
  const tidy = useTidyMedia();
  // By the clientId, which stays the same when a new one has been received.
  const draftKey = given?.draftKey ?? `${PROGRAMME_DRAFT}${start?.clientId ?? `new:${personId}`}`;
  const drafts = given?.drafts ?? ON_PHONE;
  const online = useOnline();
  const [kept] = useState(() => drafts.kept(draftKey) as KeptProgramme | null);
  const [restored, setRestored] = useState(kept !== null);
  const fresh = (): Origin => {
    const key = randomUUID();
    return start ?? { key, id: null, clientId: key, base: null, from: null };
  };
  const [origin, setOrigin] = useState<Origin>(() => kept ?? fresh());
  const [typed, setTyped] = useState(
    () => kept?.typed ?? typedProgramme(origin.from, planned.typed),
  );
  // Read when a picture has been taken, long after the screen was drawn.
  const latest = useRef(typed);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const change = (to: (now: TypedProgramme) => TypedProgramme) => {
    const next = to(latest.current);
    latest.current = next;
    setTyped(next);
    const { key, id, clientId, base, from } = origin;
    drafts.keep(draftKey, {
      key,
      id,
      clientId,
      base,
      from,
      typed: next,
    } satisfies KeptProgramme);
  };
  const changeSession = (id: string, to: (now: TypedSession) => TypedSession) =>
    change((now) => ({ ...now, sessions: now.sessions.map((s) => (s.id === id ? to(s) : s)) }));
  const startOver = () => {
    drafts.drop(draftKey);
    const next = fresh();
    setOrigin(next);
    latest.current = typedProgramme(next.from, planned.typed);
    setTyped(latest.current);
    setErrors({});
    setRestored(false);
    tidy();
  };
  const save = () => {
    if (saved || given?.busy) return;
    const read = readProgramme(typed);
    if ("errors" in read) {
      setErrors(read.errors);
      // The first one that is marked is open, so that it can be seen.
      const wrong = typed.sessions.find((s) =>
        [s, ...s.exercises].some((x) =>
          Object.keys(read.errors).some((name) => name.startsWith(`${x.id}.`)),
        ),
      );
      if (wrong) setOpen(wrong.id);
      return;
    }
    const { key, id, clientId, base, from } = origin;
    if (given) {
      const { content } = read;
      setErrors({});
      // Opened and saved as it was: nobody is told of nothing.
      if (from && !given.replaces && sameContent(from, content)) {
        drafts.drop(draftKey);
        return onSaved(key);
      }
      return given.send({ clientId, content, base }, () => setSaved(true));
    }
    setSaved(true);
    drafts.drop(draftKey);
    actions.save({ key, id, clientId, personId, base, from, content: read.content });
    onSaved(key);
  };
  const addSession = () => {
    const id = randomUUID();
    change((now) => ({
      ...now,
      sessions: [
        ...now.sessions,
        {
          id,
          title: "",
          // Most have several of the same kind.
          form: now.sessions.at(-1)?.form ?? "gym",
          week: now.sessions.at(-1)?.week ?? "",
          weekday: null,
          text: "",
          exercises: [],
        },
      ],
    }));
    setOpen(id);
  };
  return (
    <View style={{ gap: theme.space(3) }} testID="programme-editor">
      {restored ? (
        <>
          <Muted testID="programme-restored">{t("trainingProgrammes.app.restored")}</Muted>
          <LinkButton
            label={t("trainingProgrammes.app.startOver")}
            onPress={startOver}
            testID="programme-start-over"
          />
        </>
      ) : null}
      <TextField
        name="programme-title"
        label={t("trainingProgrammes.fields.title")}
        value={typed.title}
        onChange={(title) => change((now) => ({ ...now, title }))}
        maxLength={TRAINING_PROGRAMME_LIMITS.title}
        error={errors.title}
      />
      <MarkdownField
        name="programme-text"
        label={t("trainingProgrammes.fields.text")}
        value={typed.text}
        onChange={(text) => change((now) => ({ ...now, text }))}
        maxLength={TRAINING_PROGRAMME_LIMITS.text}
        error={errors.text}
      />
      {typed.sessions.map((session, i, all) => (
        <SessionFields
          key={session.id}
          session={session}
          open={open === session.id}
          onOpen={() => setOpen(open === session.id ? null : session.id)}
          first={i === 0}
          last={i === all.length - 1}
          onMove={(by) => change((now) => ({ ...now, sessions: moved(now.sessions, i, by) }))}
          onRemove={() =>
            change((now) => ({
              ...now,
              sessions: now.sessions.filter((s) => s.id !== session.id),
            }))
          }
          onChange={(to) => changeSession(session.id, to)}
          onMedia={async (exerciseId, made) => {
            const mediaId = randomUUID();
            const refs = (keep: (m: TypedExercise["media"]) => TypedExercise["media"]) =>
              changeSession(session.id, (s) => ({
                ...s,
                exercises: s.exercises.map((e) =>
                  e.id === exerciseId ? { ...e, media: keep(e.media) } : e,
                ),
              }));
            // First in what is written: a file that nothing has is cleared away.
            refs((m) => [...m, { mediaId, alt: "" }]);
            try {
              await queue.add(mediaId, personId, made);
            } catch (error) {
              refs((m) => m.filter((x) => x.mediaId !== mediaId));
              throw error;
            }
          }}
          personId={personId === me ? null : personId}
          forChild={personId !== me}
          {...{ errors, media, canAddMedia, given }}
        />
      ))}
      {errors.sessions ? (
        <Muted testID="programme-too-big">{t("trainingProgrammes.app.tooMuch")}</Muted>
      ) : null}
      {typed.sessions.length < TRAINING_PROGRAMME_LIMITS.sessions ? (
        <Button
          kind="secondary"
          label={t("trainingProgrammes.addSession")}
          onPress={addSession}
          testID="programme-add-session"
        />
      ) : null}
      <FormError errors={{ form: given ? formErrorsOf(given.error).form : null, fields: errors }} />
      <Button
        label={given?.label ?? t("common.save")}
        disabled={given !== undefined && !online}
        busy={given?.busy === true}
        onPress={save}
        testID="programme-save"
      />
      {given && !online ? <Muted>{t("mobile.needsConnection")}</Muted> : null}
    </View>
  );
}

/** Text in Markdown, as an announcement's: written, and looked at as it will be read. */
function MarkdownField({ value, ...field }: Omit<ComponentProps<typeof TextField>, "hint">) {
  const t = useTranslations();
  const [preview, setPreview] = useState(false);
  const shown = preview && value.trim() !== "";
  return (
    <>
      {shown ? (
        <>
          <Muted>{field.label}</Muted>
          <Markdown source={value} testID={`${field.name}-preview`} />
        </>
      ) : (
        <TextField {...field} value={value} hint={t("trainingProgrammes.app.textHint")} multiline />
      )}
      {value.trim() === "" ? null : (
        <LinkButton
          label={t(shown ? "mobile.write" : "mobile.preview")}
          accessibilityLabel={`${t(shown ? "mobile.write" : "mobile.preview")}: ${field.label}`}
          onPress={() => setPreview(!shown)}
          testID={`${field.name}-toggle`}
        />
      )}
    </>
  );
}

type Change<T> = (to: (now: T) => T) => void;

/** Up, down and away, named for whoever hears the buttons. */
function Arrange({
  name,
  first,
  last,
  onMove,
  onRemove,
  remove,
  testID,
}: {
  name: string;
  first: boolean;
  last: boolean;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
  remove: string;
  testID: string;
}) {
  const t = useTranslations("trainingProgrammes");
  return (
    <View>
      {first ? null : (
        <LinkButton
          label={t("moveUp", { name })}
          onPress={() => onMove(-1)}
          testID={`${testID}-up`}
        />
      )}
      {last ? null : (
        <LinkButton
          label={t("moveDown", { name })}
          onPress={() => onMove(1)}
          testID={`${testID}-down`}
        />
      )}
      <LinkButton
        label={remove}
        accessibilityLabel={`${remove}: ${name}`}
        onPress={onRemove}
        testID={`${testID}-remove`}
      />
    </View>
  );
}

function SessionFields({
  session,
  open,
  onOpen,
  first,
  last,
  onMove,
  onRemove,
  onChange,
  onMedia,
  personId,
  forChild,
  media,
  canAddMedia,
  given,
  errors,
}: {
  session: TypedSession;
  open: boolean;
  onOpen: () => void;
  first: boolean;
  last: boolean;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
  onChange: Change<TypedSession>;
  onMedia: AddsMedia;
  /** Null for one's own. */
  personId: string | null;
  forChild: boolean;
  media: readonly TrainingMedia[];
  canAddMedia: boolean | undefined;
  given: GivenEditing | undefined;
  errors: Record<string, string>;
}) {
  const t = useTranslations("trainingProgrammes");
  const theme = useTheme();
  const labels = useProgrammeLabels();
  const { formName } = useTrainingLabels();
  const name = session.title.trim() || t("app.unnamed");
  const withExercises = hasExercises(session.form);
  const { exercises } = session;
  const [adding, setAdding] = useState(false);
  const [at, setAt] = useState<string | null>(null);
  const setExercises = (to: (now: TypedExercise[]) => TypedExercise[]) =>
    onChange((s) => ({ ...s, exercises: to(s.exercises) }));
  if (!open) {
    return (
      <Section testID="programme-session">
        <Row
          last
          onPress={onOpen}
          accessibilityLabel={`${t("app.change")}: ${name}`}
          testID="programme-session-open"
        >
          <Body style={{ fontWeight: "600" }}>{name}</Body>
          <Muted>
            {[
              ...(session.week.trim() ? [t("weekNumber", { week: session.week.trim() })] : []),
              labels.when(session),
              ...(withExercises ? exercises.map((e) => e.name) : []),
            ].join(" · ")}
          </Muted>
        </Row>
      </Section>
    );
  }
  return (
    <Section title={name} testID="programme-session">
      <View style={{ gap: theme.space(2), paddingVertical: theme.space(3) }}>
        <TextField
          name="session-title"
          label={t("fields.sessionTitle")}
          value={session.title}
          onChange={(title) => onChange((s) => ({ ...s, title }))}
          maxLength={TRAINING_PROGRAMME_LIMITS.sessionTitle}
          error={errors[fieldOf(session.id, "title")]}
        />
        <Choice<TrainingFormKey>
          label={t("fields.form")}
          name="session-form"
          value={session.form}
          onChange={(form) => onChange((s) => ({ ...s, form }))}
          options={TRAINING_FORM_KEYS.map((key) => ({ value: key, label: formName(key) }))}
        />
        {!withExercises && exercises.length > 0 ? (
          <Muted testID="session-drops-exercises">{t("app.formDrops")}</Muted>
        ) : null}
        <TextField
          name="session-week"
          label={t("fields.week")}
          hint={t("app.weekHint")}
          value={session.week}
          onChange={(week) => onChange((s) => ({ ...s, week }))}
          keyboardType="number-pad"
          maxLength={2}
          error={errors[fieldOf(session.id, "week")]}
        />
        <Choice<string>
          label={t("fields.weekday")}
          name="session-weekday"
          value={String(session.weekday ?? "")}
          onChange={(day) => onChange((s) => ({ ...s, weekday: day === "" ? null : Number(day) }))}
          options={["", "1", "2", "3", "4", "5", "6", "7"].map((value) => ({
            value,
            label: labels.day(value === "" ? null : Number(value)),
          }))}
        />
        <MarkdownField
          name="session-text"
          label={t("fields.sessionText")}
          value={session.text}
          onChange={(text) => onChange((s) => ({ ...s, text }))}
          maxLength={TRAINING_PROGRAMME_LIMITS.sessionText}
          error={errors[fieldOf(session.id, "text")]}
        />
        {withExercises
          ? exercises.map((exercise, i, all) => (
              <ExerciseFields
                key={exercise.id}
                exercise={exercise}
                open={at === exercise.id}
                wrong={Object.keys(errors).some((e) => e.startsWith(`${exercise.id}.`))}
                onOpen={() => {
                  setAdding(false);
                  setAt(at === exercise.id ? null : exercise.id);
                }}
                first={i === 0}
                last={i === all.length - 1}
                onMove={(by) => setExercises((now) => moved(now, i, by))}
                onRemove={() => setExercises((now) => now.filter((e) => e.id !== exercise.id))}
                onChange={(to) =>
                  setExercises((now) => now.map((e) => (e.id === exercise.id ? to(e) : e)))
                }
                onMedia={(made) => onMedia(exercise.id, made)}
                {...{ personId, forChild, media, canAddMedia, given, errors }}
              />
            ))
          : null}
        {withExercises && adding ? (
          <>
            <PickExercise
              personId={personId}
              clubId={given?.clubId ?? null}
              onPick={(picked, library) => {
                const id = randomUUID();
                setExercises((now) => [
                  ...now,
                  {
                    id,
                    name: picked,
                    library: library ?? null,
                    text: "",
                    sets: "",
                    media: [],
                    links: [],
                  },
                ]);
                setAdding(false);
                setAt(id);
              }}
            />
            <LinkButton
              label={t("app.notNow")}
              onPress={() => setAdding(false)}
              testID="programme-add-exercise-cancel"
            />
          </>
        ) : null}
        {withExercises && !adding && exercises.length < WORKOUT_EXERCISES_MAX ? (
          <Button
            kind="secondary"
            label={t("addExercise")}
            onPress={() => setAdding(true)}
            testID="programme-add-exercise"
          />
        ) : null}
        <Arrange
          {...{ name, first, last, onMove, onRemove }}
          remove={t("removeSession")}
          testID="session"
        />
        <LinkButton label={t("app.fold")} onPress={onOpen} testID="programme-session-fold" />
      </View>
    </Section>
  );
}

/** Names from what the person has done before, or a new one. */
function PickExercise({
  personId,
  clubId,
  onPick,
}: {
  personId: string | null;
  clubId: string | null;
  onPick: Parameters<typeof ExercisePicker>[0]["onPick"];
}) {
  const mine = useMyExercises(personId);
  return (
    <ExercisePicker
      known={knownExercises(mine.data?.items ?? [], [])}
      clubId={clubId}
      onPick={onPick}
    />
  );
}

type Made = Parameters<Parameters<typeof AddProgrammeMedia>[0]["onAdd"]>[0];
type AddsMedia = (exerciseId: string, made: Made) => Promise<void>;
/** How many names are suggested while one types. */
const SUGGESTED = 4;

function ExerciseFields({
  exercise,
  open,
  wrong,
  onOpen,
  first,
  last,
  onMove,
  onRemove,
  onChange,
  onMedia,
  personId,
  forChild,
  media,
  canAddMedia,
  given,
  errors,
}: {
  exercise: TypedExercise;
  open: boolean;
  /** Something in it is marked: said also while it is folded. */
  wrong: boolean;
  onOpen: () => void;
  first: boolean;
  last: boolean;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
  onChange: Change<TypedExercise>;
  onMedia: (made: Made) => Promise<void>;
  personId: string | null;
  forChild: boolean;
  media: readonly TrainingMedia[];
  canAddMedia: boolean | undefined;
  given: GivenEditing | undefined;
  errors: Record<string, string>;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const planned = usePlannedSets();
  const kindOf = useMediaKinds(media);
  const mine = useMyExercises(personId);
  const { id, name, sets, links } = exercise;
  const shown = name.trim() || t("trainingProgrammes.app.unnamed");
  const read = readPlannedSets(sets);
  const reading = read === "invalid" ? null : planned.text(read);
  if (!open) {
    return (
      <Row
        onPress={onOpen}
        accessibilityLabel={`${t("trainingProgrammes.app.change")}: ${shown}`}
        testID="programme-exercise-open"
      >
        <Body style={{ fontWeight: "600" }}>{shown}</Body>
        <Muted>{reading ?? sets}</Muted>
        {wrong ? <Muted>{t("fieldErrors.invalid")}</Muted> : null}
      </Row>
    );
  }
  const key = exerciseNameKey(name);
  const known = knownExercises(mine.data?.items ?? [], []).filter(
    (k) => exerciseNameKey(k.name) !== key && exerciseNameKey(k.name).includes(key),
  );
  const count = (kind: TrainingMediaKind) =>
    exercise.media.filter((m) => (kindOf(m.mediaId) ?? "picture") === kind).length;
  const room: TrainingMediaKind[] = [
    ...(count("picture") < TRAINING_MEDIA_LIMITS.picturesPerExercise ? ["picture" as const] : []),
    ...(count("film") < TRAINING_MEDIA_LIMITS.filmsPerExercise ? ["film" as const] : []),
  ];
  const setLinks = (to: (now: TypedExercise["links"]) => TypedExercise["links"]) =>
    onChange((e) => ({ ...e, links: to(e.links) }));
  return (
    <Section title={shown} testID="programme-exercise">
      <View style={{ gap: theme.space(2), paddingVertical: theme.space(3) }}>
        <TextField
          name="exercise-title"
          label={t("trainingProgrammes.fields.exercise")}
          value={name}
          // What is written by hand is not the library's any more.
          onChange={(value) => onChange((e) => ({ ...e, name: value, library: null }))}
          maxLength={EXERCISE_NAME_MAX}
          error={errors[fieldOf(id, "name")]}
        />
        {key.length >= 2
          ? known
              .slice(0, SUGGESTED)
              .map((k) => (
                <LinkButton
                  key={exerciseNameKey(k.name)}
                  label={k.name}
                  onPress={() => onChange((e) => ({ ...e, name: k.name, library: null }))}
                  testID="exercise-suggestion"
                />
              ))
          : null}
        <TextField
          name="exercise-sets"
          label={t("trainingProgrammes.fields.sets")}
          hint={t("trainingProgrammes.app.setsHint", { max: EXERCISE_SETS_MAX })}
          value={sets}
          onChange={(value) => onChange((e) => ({ ...e, sets: value }))}
          multiline
          maxLength={500}
          error={errors[fieldOf(id, "sets")]}
        />
        {sets.trim() === "" ? null : (
          <Muted testID="exercise-sets-read">
            {reading === null
              ? t("trainingProgrammes.app.setsUnread")
              : t("trainingProgrammes.app.plan", { sets: reading })}
          </Muted>
        )}
        <MarkdownField
          name="exercise-text"
          label={t("trainingProgrammes.fields.exerciseText")}
          value={exercise.text}
          onChange={(text) => onChange((e) => ({ ...e, text }))}
          maxLength={TRAINING_PROGRAMME_LIMITS.exerciseText}
          error={errors[fieldOf(id, "text")]}
        />
        {exercise.media.map((ref) => (
          <View key={ref.mediaId} style={{ gap: theme.space(1) }}>
            <ProgrammeMedia media={ref} known={media.find((m) => m.id === ref.mediaId)} />
            <TextField
              name={`alt-${ref.mediaId}`}
              label={t("trainingProgrammes.fields.alt")}
              value={ref.alt}
              onChange={(alt) =>
                onChange((e) => ({
                  ...e,
                  media: e.media.map((m) => (m.mediaId === ref.mediaId ? { ...m, alt } : m)),
                }))
              }
              maxLength={200}
            />
            <LinkButton
              label={t("trainingProgrammes.media.remove", {
                name:
                  ref.alt.trim() ||
                  t(`trainingProgrammes.app.the.${kindOf(ref.mediaId) ?? "picture"}`),
              })}
              onPress={() =>
                onChange((e) => ({
                  ...e,
                  media: e.media.filter((m) => m.mediaId !== ref.mediaId),
                }))
              }
              testID="programme-media-remove"
            />
          </View>
        ))}
        {errors[fieldOf(id, "media")] ? <Muted>{t("fieldErrors.too_big")}</Muted> : null}
        {canAddMedia ? (
          room.length > 0 ? (
            <AddProgrammeMedia
              kinds={room}
              forChild={forChild}
              given={given !== undefined}
              onAdd={onMedia}
            />
          ) : null
        ) : canAddMedia === false && given ? (
          given.withoutMedia
        ) : canAddMedia === false ? (
          <Muted testID="programme-guardian-adds">
            {t("trainingProgrammes.media.guardianAdds")}
          </Muted>
        ) : null}
        {links.map((link, i) => (
          <TextField
            key={i}
            name={`exercise-link-${i}`}
            label={t("trainingProgrammes.app.link", { number: i + 1 })}
            hint={t("training.videoHint")}
            value={link.url}
            onChange={(url) => setLinks((now) => now.map((l, j) => (j === i ? { ...l, url } : l)))}
            maxLength={500}
            error={errors[fieldOf(id, "links")]}
          />
        ))}
        {links.length < TRAINING_MEDIA_LIMITS.linksPerExercise ? (
          <LinkButton
            label={t("trainingProgrammes.app.addLink")}
            onPress={() => setLinks((now) => [...now, { url: "", caption: null }])}
            testID="exercise-add-link"
          />
        ) : null}
        <Arrange
          name={shown}
          {...{ first, last, onMove, onRemove }}
          remove={t("trainingProgrammes.removeExercise")}
          testID="exercise"
        />
        <LinkButton
          label={t("trainingProgrammes.app.fold")}
          onPress={onOpen}
          testID="programme-exercise-fold"
        />
      </View>
    </Section>
  );
}
