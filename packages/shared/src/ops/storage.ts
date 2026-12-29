// SPDX-License-Identifier: AGPL-3.0-only
// How much the pictures and films of training programmes may take on this
// installation (P3.38, ADR 0100). The operators set it in the console: every
// byte is kept several times with the backups, so it is what films cost.
import { z } from "../zod.ts";

export const STORAGE_LIMITS = {
  trainingFilmMb: { min: 10, max: 200, standard: 25 },
  trainingPersonMb: { min: 50, max: 10_000, standard: 250 },
  trainingTotalGb: { min: 1, max: 10_000, standard: 50 },
} as const;
/** Per cent of the total at which the operators are told. */
export const STORAGE_WARNING_PERCENT = 80;

const within = ({ min, max }: { min: number; max: number }) => z.int().min(min).max(max);

export const UpdateStorageSettingsSchema = z
  .object({
    /** A film of two minutes, as it is kept; a shorter one gets its share. */
    trainingFilmMb: within(STORAGE_LIMITS.trainingFilmMb),
    /** One person's pictures and films together. */
    trainingPersonMb: within(STORAGE_LIMITS.trainingPersonMb),
    /** Everybody's: when it is reached nothing new is taken, and nothing is deleted. */
    trainingTotalGb: within(STORAGE_LIMITS.trainingTotalGb),
  })
  .refine((v) => v.trainingFilmMb <= v.trainingPersonMb, {
    path: ["trainingPersonMb"],
    message: "storage_person_below_film",
  })
  .meta({ id: "UpdateStorageSettings" });
export type UpdateStorageSettingsInput = z.input<typeof UpdateStorageSettingsSchema>;

export const StorageUseSchema = z
  .object({
    trainingFilmMb: z.int(),
    trainingPersonMb: z.int(),
    trainingTotalGb: z.int(),
    /** As last counted; null before the first time. Never whose it is. */
    usedBytes: z.number(),
    countedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: "StorageUse" });
export type StorageUse = z.infer<typeof StorageUseSchema>;
