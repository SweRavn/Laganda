// SPDX-License-Identifier: AGPL-3.0-only
// What is sealed of a workout: how it felt, in one's own words and numbers,
// and the names of its exercises (P3.25, ADR 0082). The seal names its row: a
// merge of duplicate people moves the row and keeps it readable.
import type { Tx } from "@laganda/db";
import { FEELINGS } from "@laganda/shared";

import type { FieldEncryption } from "../../platform/crypto/field-encryption.ts";

export interface SealedPart {
  title: string | null;
  note: string | null;
  feeling: string | null;
  pulse: number | null;
}

export const EMPTY_PART: SealedPart = { title: null, note: null, feeling: null, pulse: null };

export const workoutAad = (id: string) => `workouts:${id}`;
export const exerciseAad = (id: string) => `workout_exercises:${id}`;

export async function openWorkoutPart(
  encryption: FieldEncryption,
  tx: Tx,
  id: string,
  sealed: string,
): Promise<SealedPart> {
  const value = JSON.parse(
    await encryption.decrypt(tx, sealed, workoutAad(id)),
  ) as Partial<SealedPart>;
  return {
    title: typeof value.title === "string" ? value.title : null,
    note: typeof value.note === "string" ? value.note : null,
    feeling: (FEELINGS as readonly unknown[]).includes(value.feeling) ? value.feeling! : null,
    pulse: typeof value.pulse === "number" ? value.pulse : null,
  };
}
