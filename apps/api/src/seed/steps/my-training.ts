// SPDX-License-Identifier: AGPL-3.0-only
// Demo workouts (P3.25, ADR 0082; docs/seed-data.md), through the service
// with the consent given: Anna's last two weeks (runs, a swim, the gym),
// Oskar's (14, decides himself; his guardians read them without the note),
// and a yes from Sara for her daughter Alva. Seen where FEATURE_MY_TRAINING
// is on; the people are made up, so they are there also when it is off.

import type { ActorContext } from "@laganda/db";
import { type AddWorkoutInput, TRAINING_CONSENT_TEXT_VERSION } from "@laganda/shared";

import type { DemoStep } from "../environment.ts";

const DAY_MS = 86_400_000;
const TIME_ZONE = "Europe/Stockholm";

const workouts = (n: number): Omit<AddWorkoutInput, "clientId" | "startedAt" | "timeZone">[] =>
  [
    {
      form: "run" as const,
      distanceM: 6400,
      durationS: 2130,
      climbM: 55,
      title: "Runt sjön",
      feeling: "moderate" as const,
    },
    {
      form: "swim" as const,
      durationS: 2700,
      measures: { poolLengthM: 25, lengths: 48, stroke: "freestyle" },
    },
    {
      form: "gym" as const,
      durationS: 3300,
      feeling: "hard" as const,
      note: "Ta det lugnt med axeln",
    },
    { form: "walk" as const, distanceM: 4100, durationS: 3000 },
    { form: "run" as const, distanceM: 5000, durationS: 1610, pulse: 158 },
  ].slice(0, n);

export const myTrainingDemoStep: DemoStep = {
  name: "my-training",
  async run(env, _data, core) {
    const s = env.services;
    if (!s.encryption.available) {
      env.log?.("my-training: skipped (no ENCRYPTION_MASTER_KEYS)");
      return;
    }
    const id = (key: string) => {
      const value = core.ids.get(key);
      if (!value) throw new Error(`no id for ${key}`);
      return value;
    };
    const as = (person: string): ActorContext => ({
      actorKind: "person",
      personId: id(person),
      requestId: "seed:demo",
    });
    const textVersion = TRAINING_CONSENT_TEXT_VERSION;
    await s.myTraining.giveConsent(as("sara"), { textVersion, personId: id("alva") });
    for (const [person, n] of [
      ["anna", 5],
      ["oskar", 3],
    ] as const) {
      await s.myTraining.giveConsent(as(person), { textVersion });
      for (const [i, workout] of workouts(n).entries()) {
        await s.myTraining.add(as(person), {
          ...workout,
          // One of each, always the same: seeding again adds nothing.
          clientId: `0199a000-0000-7000-8082-0000000000${person === "anna" ? "1" : "2"}${i}`,
          startedAt: new Date(env.clock.now.getTime() - (1 + i * 3) * DAY_MS).toISOString(),
          timeZone: TIME_ZONE,
        });
      }
    }
  },
};
