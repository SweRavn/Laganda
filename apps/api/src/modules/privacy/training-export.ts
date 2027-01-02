// SPDX-License-Identifier: AGPL-3.0-only
// What "Download my data" needs of "Min träning" (P3.25, P3.38): its services
// have these methods. Types of ours, since that module uses this one for the
// clubs' assessments, and modules are not to depend on each other in a ring.

import type { Tx } from "@laganda/db";
import type { ExerciseSet, ProgrammeContent, WorkoutSplit } from "@laganda/shared";

type ExportOf<T> = (tx: Tx, personId: string, requesterId: string) => Promise<T | null>;

/** Own workouts: decrypted, and only what the requester may read of them. */
export interface TrainingExporter {
  exportInTx: ExportOf<{
    textVersion: number;
    consentedAt: Date;
    /** "Min utveckling över tid", when it is on (P3.38 part D): only in one's own file. */
    development: { textVersion: number; chosenAt: Date } | null;
    workouts: {
      id: string;
      form: string;
      startedAt: Date;
      timeZone: string;
      durationS: number | null;
      distanceM: number | null;
      climbM: number | null;
      measures: Record<string, unknown>;
      title: string | null;
      note: string | null;
      feeling: string | null;
      pulse: number | null;
      activityId: string | null;
      source: string;
      programme: { programmeId: string; sessionId: string } | null;
      exercises?: { name: string | null; fromLibrary: boolean; sets: ExerciseSet[] }[];
      splits?: WorkoutSplit[];
    }[];
  }>;
}

/** What is shared with teams' leaders, and the comments (P3.25 part D). */
export interface SharingExporter {
  exportInTx: ExportOf<{
    shares: {
      groupId: string;
      scope: string;
      kinds: string[];
      since: Date | null;
      textVersion: number;
      chosenAt: Date;
      chosenById: string;
    }[];
    choices: { workoutId: string; groupId: string; shared: boolean; kinds: string[] | null }[];
    comments: {
      workoutId: string;
      groupId: string;
      writtenAs: string;
      createdAt: Date;
      text: string;
    }[];
    written: { createdAt: Date; text: string }[];
  }>;
}

/** Friends (P3.25 part E): who, what they get, and what the two have written. */
export interface FriendsExporter {
  exportInTx: ExportOf<{
    sharing: {
      scope: string;
      since: string | null;
      textVersion: number;
      agreedAt: string;
    } | null;
    friends: {
      personId: string;
      askedByMe: boolean;
      status: string;
      byCode: boolean;
      askedAt: Date;
      friendsSince: Date | null;
    }[];
    choices: { workoutId: string; choice: string }[];
    cheers: { workoutId: string | null; createdAt: Date }[];
    comments: { workoutId: string | null; mine: boolean; text: string; createdAt: Date }[];
  }>;
}

/** Programmes given to friends and got from them, not added (P3.38 part C). */
export interface FriendProgrammesExporter {
  exportInTx: ExportOf<
    {
      id: string;
      given: boolean;
      /** The friend. */
      personId: string;
      title: string;
      sessions: number;
      at: Date;
      /** Null for what they gave: nobody tells what became of it. */
      putAside: boolean | null;
      /** Null when its text has been deleted. */
      content: ProgrammeContent | null;
    }[]
  >;
}

/** Their programmes (P3.38), with their pictures and films, by the same rule. */
export interface ProgrammesExporter {
  exportInTx: ExportOf<{
    programmes: {
      id: string;
      createdAt: Date;
      updatedAt: Date;
      content: ProgrammeContent | null;
      given: { clubName: string | null; toOne: boolean } | null;
      fromFriend: { personId: string | null; givenAt: string } | null;
    }[];
    media: {
      id: string;
      programmeId: string | null;
      kind: string;
      state: string;
      shows: string;
      contentType: string;
      size: number;
      seconds: number | null;
      hasSound: boolean | null;
      createdAt: Date;
    }[];
  }>;
}

/** What a leader has given others in a club (part B of P3.38), and one's answers to what one got. */
export interface GivenProgrammesExporter {
  exportInTx: (
    tx: Tx,
    clubId: string,
    personId: string,
  ) => Promise<
    { id: string; groupId: string; toOne: boolean; givenAt: Date; content: ProgrammeContent }[]
  >;
  exportAnswersInTx: ExportOf<
    { givenProgrammeId: string; answer: string; textVersion: number | null; at: Date }[]
  >;
}

/** A message in the conversation of a plan (P3.41 part B), opened. */
export interface PlanMessage {
  as: string;
  text: string;
  goalId: string | null;
  hidden: string | null;
  earlier: { text: string; writtenAt: Date }[];
  createdAt: Date;
  editedAt: Date | null;
}

/** Plans for one's development (P3.41): as the one who asks for the file may read them. */
export interface PlansExporter {
  exportInTx: (
    tx: Tx,
    clubId: string,
    personId: string,
    requesterId: string,
  ) => Promise<{
    plans: {
      id: string;
      clubId: string;
      ended: boolean;
      personYesAt: Date | null;
      personYesText: number | null;
      guardianYesAt: Date | null;
      guardianYesText: number | null;
      createdAt: Date;
      nextFollowupOn: string | null;
      groupIds: string[];
      goals: {
        id: string;
        status: string;
        text: string;
        practice: string;
        proposedAs: string;
        reworded: boolean;
        createdAt: Date;
        closedAt: Date | null;
        works: string[];
        badges: string[];
      }[];
      followups: {
        goalId: string | null;
        day: string;
        writtenAs: string;
        text: string;
        createdAt: Date;
      }[];
      conversation: PlanMessage[];
    }[];
    written: { day: string; text: string; createdAt: Date }[];
    wrote: PlanMessage[];
  } | null>;
}
