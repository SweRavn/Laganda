// SPDX-License-Identifier: AGPL-3.0-only
// Training programmes (P3.38 part A, ADR 0100): sessions planned ahead, with
// exercises described in text, pictures and short films. One's own: nobody at
// a club reads them. A programme is written and read whole, so what is in it
// is one sealed value; only its pictures and films are rows of their own.
// Plain values and schemas; nothing here knows who may do what.

import { PersonSummarySchema } from "../auth/schemas.ts";
import { z } from "../zod.ts";
import { FILM_CONTENT_TYPES } from "./film.ts";
import { TrainingVideoSchema } from "./training.ts";
import {
  EXERCISE_NAME_MAX,
  EXERCISE_SETS_MAX,
  hasExercises,
  SET_MAX,
  TRAINING_FORM_KEYS,
  WORKOUT_EXERCISES_MAX,
} from "./training-forms.ts";

const MB = 1024 * 1024;

export const TRAINING_PROGRAMME_LIMITS = {
  /** Programmes a person can have. */
  perPerson: 50,
  title: 100,
  /** What the programme is for, in the shared Markdown subset. */
  text: 4000,
  sessions: 40,
  sessionTitle: 100,
  sessionText: 2000,
  /** How an exercise is done. */
  exerciseText: 4000,
  /** Where a session can be put: weeks from the first one. */
  weeks: 52,
  /** The whole content as JSON: what a phone keeps and sends. */
  bytes: 400_000,
} as const;

/** How much may be kept is the operators' to set: ops/storage.ts. */
export const TRAINING_MEDIA_LIMITS = {
  picturesPerExercise: 8,
  filmsPerExercise: 3,
  /** Links to films elsewhere. */
  linksPerExercise: 5,
  pictureBytes: 10 * MB,
  filmSeconds: 120,
  /** What a phone sends: two minutes from any of them. */
  filmUploadBytes: 400 * MB,
  /** Being sent or looked at, at the same time. */
  waiting: 20,
  /** Uploaded and never saved in a programme. */
  unusedDays: 7,
} as const;
/** How long an address to look at a picture or a film by works. */
export const TRAINING_MEDIA_SECONDS = 5 * 60;
/** How long the address of an upload works. */
export const TRAINING_MEDIA_UPLOAD_SECONDS = 60 * 60;

export const TRAINING_MEDIA_KINDS = ["picture", "film"] as const;
export type TrainingMediaKind = (typeof TRAINING_MEDIA_KINDS)[number];
/** `uploading` → `processing` → `ready`, or `refused` (not one, too long, infected). */
export const TRAINING_MEDIA_STATES = ["uploading", "processing", "ready", "refused"] as const;
export type TrainingMediaState = (typeof TRAINING_MEDIA_STATES)[number];
/**
 * Who is in it (ADR 0100 decision 3): nobody (a drawing, equipment), the
 * person whose programme it is, or an adult who has said yes. Somebody under
 * 18 will not be able to share what shows a person (part B).
 */
export const TRAINING_MEDIA_SHOWS = ["nobody", "self", "adult"] as const;
export type TrainingMediaShows = (typeof TRAINING_MEDIA_SHOWS)[number];

export const TRAINING_MEDIA_TYPES = {
  picture: ["image/jpeg", "image/png", "image/webp"],
  film: FILM_CONTENT_TYPES,
} as const satisfies Record<TrainingMediaKind, readonly string[]>;

/** The longest side of a picture's images, in pixels. */
export const TRAINING_MEDIA_SIZES = { small: 480, large: 1600 } as const;
export type TrainingMediaSize = keyof typeof TRAINING_MEDIA_SIZES;

/** The keys in the files bucket: nothing in them says whose they are. */
export const trainingMediaUploadKey = (mediaId: string): string =>
  `uploads/training-media/${mediaId}`;
export const trainingMediaPictureKey = (mediaId: string, size: TrainingMediaSize): string =>
  `training-media/${mediaId}/${TRAINING_MEDIA_SIZES[size]}.webp`;
export const trainingMediaFilmKey = (mediaId: string): string =>
  `training-media/${mediaId}/film.mp4`;
export const trainingMediaStillKey = (mediaId: string): string =>
  `training-media/${mediaId}/still.jpg`;

// --- What is in a programme ------------------------------------------------------------

const planned = (max: number) => z.number().int().min(1).max(max).nullable().default(null);

/** A set as it is planned. Unlike one that was done it can be a distance. */
export const PlannedSetSchema = z
  .object({
    reps: planned(SET_MAX.reps),
    /** Whole grams. */
    weightG: planned(SET_MAX.weightG),
    seconds: planned(SET_MAX.seconds),
    distanceM: planned(1_000_000),
  })
  .strict()
  .refine((s) => Object.values(s).some((v) => v !== null), { message: "an empty set" })
  .openapi("PlannedSet");
export type PlannedSet = z.output<typeof PlannedSetSchema>;

/** A picture or a film beside the exercise's text, in order. */
export const ProgrammeMediaRefSchema = z
  .object({
    mediaId: z.uuid(),
    /** What it shows, in words: read aloud, and shown when it cannot be fetched. */
    alt: z.string().trim().max(200).default(""),
  })
  .strict()
  .openapi("ProgrammeMediaRef");

export const ProgrammeExerciseSchema = z
  .object({
    /** Made by the client; the same as long as the exercise is there. */
    id: z.uuid(),
    name: z.string().trim().min(1).max(EXERCISE_NAME_MAX),
    /** Picked in a club's training library: sent along when the session is done. */
    library: z.object({ clubId: z.uuid(), itemId: z.uuid() }).strict().nullable().default(null),
    /** How it is done, in the shared Markdown subset, without pictures. */
    text: z.string().trim().max(TRAINING_PROGRAMME_LIMITS.exerciseText).default(""),
    sets: z.array(PlannedSetSchema).max(EXERCISE_SETS_MAX).default([]),
    media: z
      .array(ProgrammeMediaRefSchema)
      .max(TRAINING_MEDIA_LIMITS.picturesPerExercise + TRAINING_MEDIA_LIMITS.filmsPerExercise)
      .default([]),
    /** Films elsewhere: links, never fetched by us. */
    links: z.array(TrainingVideoSchema).max(TRAINING_MEDIA_LIMITS.linksPerExercise).default([]),
  })
  .strict()
  .openapi("ProgrammeExercise");
export type ProgrammeExercise = z.output<typeof ProgrammeExerciseSchema>;

export const ProgrammeSessionSchema = z
  .object({
    /** Made by the client; a workout remembers which session it was. */
    id: z.uuid(),
    title: z.string().trim().min(1).max(TRAINING_PROGRAMME_LIMITS.sessionTitle),
    form: z.enum(TRAINING_FORM_KEYS),
    /** The week it belongs to, counted from the first. Null: any week. */
    week: planned(TRAINING_PROGRAMME_LIMITS.weeks),
    /** 1 is Monday. Null: any day. */
    weekday: planned(7),
    text: z.string().trim().max(TRAINING_PROGRAMME_LIMITS.sessionText).default(""),
    /** Only for a form that has exercises. */
    exercises: z.array(ProgrammeExerciseSchema).max(WORKOUT_EXERCISES_MAX).default([]),
  })
  .strict()
  .openapi("ProgrammeSession");
export type ProgrammeSession = z.output<typeof ProgrammeSessionSchema>;

/** Every picture and film the content points at, each once. */
export const programmeMediaIds = (content: {
  sessions: readonly { exercises: readonly { media: readonly { mediaId: string }[] }[] }[];
}): string[] => [
  ...new Set(
    content.sessions.flatMap((s) => s.exercises.flatMap((e) => e.media.map((m) => m.mediaId))),
  ),
];

export const ProgrammeContentSchema = z
  .object({
    title: z.string().trim().min(1).max(TRAINING_PROGRAMME_LIMITS.title),
    text: z.string().trim().max(TRAINING_PROGRAMME_LIMITS.text).default(""),
    sessions: z.array(ProgrammeSessionSchema).max(TRAINING_PROGRAMME_LIMITS.sessions).default([]),
  })
  .strict()
  .superRefine((content, ctx) => {
    const ids = content.sessions.flatMap((s) => [s.id, ...s.exercises.map((e) => e.id)]);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: "custom", path: ["sessions"], message: "the same id twice" });
    }
    content.sessions.forEach((session, i) => {
      if (session.exercises.length > 0 && !hasExercises(session.form)) {
        ctx.addIssue({
          code: "custom",
          path: ["sessions", i, "exercises"],
          message: "not a form with exercises",
        });
      }
    });
    if (JSON.stringify(content).length > TRAINING_PROGRAMME_LIMITS.bytes) {
      ctx.addIssue({ code: "custom", path: ["sessions"], message: "too much text" });
    }
  })
  .openapi("ProgrammeContent");
export type ProgrammeContentInput = z.input<typeof ProgrammeContentSchema>;
export type ProgrammeContent = z.output<typeof ProgrammeContentSchema>;

// --- Sent and answered -----------------------------------------------------------------

export const AddTrainingProgrammeSchema = z
  .object({
    /** Made by the client: sent again, it answers with the programme already saved. */
    clientId: z.uuid(),
    /** Whose; one's own by default. */
    personId: z.uuid().optional(),
    content: ProgrammeContentSchema,
  })
  .strict()
  .openapi("AddTrainingProgrammeRequest");
export type AddTrainingProgrammeInput = z.input<typeof AddTrainingProgrammeSchema>;

export const UpdateTrainingProgrammeSchema = z
  .object({
    /** The one that was changed: another since then answers `training_programme_changed`. */
    revision: z.number().int().positive(),
    content: ProgrammeContentSchema,
  })
  .strict()
  .openapi("UpdateTrainingProgrammeRequest");
export type UpdateTrainingProgrammeInput = z.input<typeof UpdateTrainingProgrammeSchema>;

export const TrainingMediaSchema = z
  .object({
    id: z.uuid(),
    /** One of TRAINING_MEDIA_KINDS. */
    kind: z.string(),
    /**
     * One of TRAINING_MEDIA_STATES; only `ready` has addresses. Of somebody
     * else's (part B) only `processing` and `ready`: a refused one is left out.
     */
    state: z.string(),
    /** One of TRAINING_MEDIA_SHOWS. */
    shows: z.string(),
    width: z.number().int().nullable(),
    height: z.number().int().nullable(),
    /** A film's length. */
    seconds: z.number().int().nullable(),
    hasSound: z.boolean(),
    /** Bytes that are kept: asked for before a film is fetched without wifi. */
    size: z.number().int().nullable(),
    /** Addresses that work for TRAINING_MEDIA_SECONDS. A picture has both; a film `small` (a still) and `film`. */
    urls: z
      .object({
        small: z.url().nullable(),
        large: z.url().nullable(),
        film: z.url().nullable(),
      })
      .nullable(),
  })
  .openapi("TrainingMedia");
export type TrainingMedia = z.infer<typeof TrainingMediaSchema>;

const at = z.iso.datetime({ offset: true });

/** Where a copy of what a leader gave came from (part B, given-programmes.ts). */
export const ProgrammeOriginSchema = z
  .object({
    /** Null: the club is gone. */
    clubName: z.string().nullable(),
    /** Who wrote it; null when the reader may not see the name. */
    author: PersonSummarySchema.nullable(),
    /** For this person alone. Deleting the copy then takes back the consent: the leader's goes too. */
    toOne: z.boolean(),
    givenAt: at,
    /** The leader's own, while it can be opened. */
    givenProgrammeId: z.uuid().nullable(),
    /** The leader has changed it since: adding it again changes this copy, nothing else does. */
    newer: z.boolean(),
  })
  .openapi("ProgrammeOrigin");
export type ProgrammeOrigin = z.infer<typeof ProgrammeOriginSchema>;

/** Where a copy of what a friend gave came from (part C, friend-programmes.ts). */
export const FriendProgrammeOriginSchema = z
  .object({
    /**
     * Null when the friend has taken it back or the two are no longer friends:
     * the text is still the person's own to keep, without the name, the
     * pictures and the films.
     */
    person: z.object({ personId: z.uuid(), name: z.string() }).nullable(),
    givenAt: at,
    /** For `POST /friend-programmes/{id}/report`, and to open it; null when the two are no longer friends. */
    friendProgrammeId: z.uuid().nullable(),
    /** The friend has given a newer version: adding it changes this copy, nothing else does. */
    newer: z.boolean(),
  })
  .openapi("FriendProgrammeOrigin");
export type FriendProgrammeOrigin = z.infer<typeof FriendProgrammeOriginSchema>;

export const TrainingProgrammeListItemSchema = z
  .object({
    id: z.uuid(),
    /**
     * Null for a guardian of a child who decides for themselves (from 13):
     * they see that there is a programme of the child's own, and no more.
     */
    title: z.string().nullable(),
    sessions: z.number().int().nullable(),
    /** The last time a session of it was done; null also when it may not be told. */
    lastDoneAt: at.nullable(),
    updatedAt: at,
    /** May open it. */
    canOpen: z.boolean(),
    /** Null for one's own. A copy cannot be changed, only deleted; guardians read it whole. */
    given: ProgrammeOriginSchema.nullable(),
    /** Not null for a copy of what a friend gave, by the same rules (part C). */
    fromFriend: FriendProgrammeOriginSchema.nullable(),
  })
  .openapi("TrainingProgrammeListItem");
export type TrainingProgrammeListItem = z.infer<typeof TrainingProgrammeListItemSchema>;

export const TrainingProgrammesSchema = z
  .object({
    personId: z.uuid(),
    /** May write programmes for them. */
    canManage: z.boolean(),
    /** May add pictures and films: from 13 the person, before that a guardian. */
    canAddMedia: z.boolean(),
    /** All of them (at most TRAINING_PROGRAMME_LIMITS.perPerson), the latest changed first. */
    items: z.array(TrainingProgrammeListItemSchema),
    /** Copies that are not shown while a club looks at a report about them. */
    underReview: z.number().int(),
  })
  .openapi("TrainingProgrammes");
export type TrainingProgrammes = z.infer<typeof TrainingProgrammesSchema>;

export const TrainingProgrammeSchema = z
  .object({
    id: z.uuid(),
    personId: z.uuid(),
    clientId: z.uuid(),
    revision: z.number().int(),
    content: ProgrammeContentSchema,
    /** The pictures and films the content points at. One that is missing here is gone. */
    media: z.array(TrainingMediaSchema),
    /** The latest time each session was done, with the workout. */
    done: z.array(z.object({ sessionId: z.uuid(), workoutId: z.uuid(), startedAt: at })),
    /** One of WORKOUT_AUDIENCES. */
    audience: z.string(),
    /** May do sessions of it and delete it; and change it, unless it is `given` or `fromFriend`. */
    canManage: z.boolean(),
    canAddMedia: z.boolean(),
    /** Null for one's own. */
    given: ProgrammeOriginSchema.nullable(),
    /** Not null for a copy of what a friend gave. */
    fromFriend: FriendProgrammeOriginSchema.nullable(),
    updatedAt: at,
  })
  .openapi("TrainingProgramme");
export type TrainingProgramme = z.infer<typeof TrainingProgrammeSchema>;

export const TrainingProgrammeParamsSchema = z.object({ trainingProgrammeId: z.uuid() });
export const TrainingMediaParamsSchema = z.object({ trainingMediaId: z.uuid() });

export const AddTrainingMediaSchema = z
  .object({
    /** Made by the client and the media's own id: sent again, a new address for the same one. */
    id: z.uuid(),
    /** Whose programme it is for; one's own by default. */
    personId: z.uuid().optional(),
    kind: z.enum(TRAINING_MEDIA_KINDS),
    contentType: z.string().max(100),
    size: z.number().int().positive(),
    shows: z.enum(TRAINING_MEDIA_SHOWS),
    /** A film's sound is kept only when this is chosen. */
    keepSound: z.boolean().default(false),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!(TRAINING_MEDIA_TYPES[value.kind] as readonly string[]).includes(value.contentType)) {
      ctx.addIssue({ code: "custom", path: ["contentType"], message: "not of this kind" });
    }
    const max =
      value.kind === "film"
        ? TRAINING_MEDIA_LIMITS.filmUploadBytes
        : TRAINING_MEDIA_LIMITS.pictureBytes;
    if (value.size > max) {
      ctx.addIssue({ code: "custom", path: ["size"], message: `at most ${max} bytes` });
    }
  })
  .openapi("AddTrainingMediaRequest");
export type AddTrainingMediaInput = z.input<typeof AddTrainingMediaSchema>;

export const TrainingMediaUploadSchema = z
  .object({
    media: TrainingMediaSchema,
    /** PUT the file here with these headers, then say that it is sent. Null: it already is. */
    upload: z.object({ url: z.url(), headers: z.record(z.string(), z.string()) }).nullable(),
  })
  .openapi("TrainingMediaUpload");
export type TrainingMediaUpload = z.infer<typeof TrainingMediaUploadSchema>;

/** Which session of which programme a workout was. */
export const WorkoutProgrammeSchema = z
  .object({ programmeId: z.uuid(), sessionId: z.uuid() })
  .strict()
  .openapi("WorkoutProgramme");
