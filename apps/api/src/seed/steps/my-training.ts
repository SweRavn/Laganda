// SPDX-License-Identifier: AGPL-3.0-only
// Demo workouts (P3.25, ADR 0082; docs/seed-data.md), through the service
// with the consent given: Anna's last two weeks (runs, a swim, the gym) and
// her gym sessions of the weeks before, so that the exercises show progress,
// Oskar's (14, decides himself; his guardians read them without the note),
// a yes from Sara for her daughter Alva, and a training programme of Anna's
// (P3.38) that her latest gym session was done from. She sees her own figures
// over time (part D): nine months of runs and rides, some with splits, and a
// month without any, which is a gap there. Its picture is written as
// the worker would have made it, only when the seed has object storage. Erik gives
// his team F2017 a programme (part B), which nobody has answered. Seen where FEATURE_MY_TRAINING
// is on; the people are made up, so they are there also when it is off.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { type ActorContext, sql } from "@laganda/db";
import {
  type AddWorkoutInput,
  type ProgrammeContentInput,
  TRAINING_CONSENT_TEXT_VERSION,
  TRAINING_DETAIL_TEXT_VERSION,
  TRAINING_MEDIA_SIZES,
  trainingMediaPictureKey,
  type TrainingMediaSize,
} from "@laganda/shared";

import { demoDataDir } from "../demodata.ts";
import type { DemoStep, SeedEnvironment } from "../environment.ts";

const DAY_MS = 86_400_000;
const TIME_ZONE = "Europe/Stockholm";

const kg = (reps: number, kilograms: number) => ({ reps, weightG: kilograms * 1000 });

/** One session at the gym; `week` 0 is the latest, with the most on the bar. */
const exercises = (week: number): NonNullable<AddWorkoutInput["exercises"]> => {
  const squats = kg(5, 60 - week * 2.5);
  const bench = kg(8, 35 - Math.floor(week / 2) * 2.5);
  return [
    { name: "Knäböj", sets: [squats, squats, squats] },
    { name: "Bänkpress", sets: [bench, bench, { ...bench, reps: 6 }] },
    { name: "Plankan", sets: [{ seconds: 60 - week * 5 }, { seconds: 45 }] },
  ];
};
/** Anna's sessions before the last two weeks, a week apart. */
const GYM_WEEKS = 5;

/** Six times a kilometre with a minute and a half between, `faster` seconds quicker each time. */
const intervals = (first: number, faster: number): NonNullable<AddWorkoutInput["splits"]> =>
  Array.from({ length: 11 }, (_, i) =>
    i % 2 === 1
      ? { distanceM: null, durationS: 90, rest: true }
      : { distanceM: 1000, durationS: first - (i / 2) * faster, rest: false },
  );

/** Anna's runs and rides before the last weeks: days ago, and what. None between day 110 and 180. */
const EARLIER: readonly (readonly [
  number,
  Omit<AddWorkoutInput, "clientId" | "startedAt" | "timeZone">,
])[] = [
  [28, { form: "run", distanceM: 10_000, durationS: 3390, title: "Stadsloppet" }],
  [37, { form: "run", distanceM: 7500, durationS: 2790, splits: intervals(318, 2) }],
  [46, { form: "run", distanceM: 5000, durationS: 1584 }],
  [55, { form: "run", distanceM: 8200, durationS: 2810, climbM: 90 }],
  [64, { form: "bike", distanceM: 32_000, durationS: 4700, climbM: 210 }],
  [73, { form: "run", distanceM: 7500, durationS: 2850, splits: intervals(324, 2) }],
  [82, { form: "run", distanceM: 12_400, durationS: 4430, climbM: 120 }],
  [93, { form: "bike", distanceM: 40_000, durationS: 5760, climbM: 260 }],
  [104, { form: "run", distanceM: 6100, durationS: 2120 }],
  [184, { form: "run", distanceM: 5000, durationS: 1650 }],
  [195, { form: "bike", distanceM: 24_500, durationS: 3780 }],
  [207, { form: "run", distanceM: 7200, durationS: 2760, splits: intervals(330, 1) }],
  [221, { form: "run", distanceM: 10_000, durationS: 3520 }],
  [236, { form: "run", distanceM: 4300, durationS: 1530 }],
  [252, { form: "run", distanceM: 5600, durationS: 2010, climbM: 40 }],
];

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
      exercises: exercises(0),
    },
    { form: "walk" as const, distanceM: 4100, durationS: 3000 },
    { form: "run" as const, distanceM: 5000, durationS: 1610, pulse: 158 },
  ].slice(0, n);

/** Anna's programme: two sessions at the gym and a run. */
const demoId = (n: number) => `0199a000-0000-7000-8100-00000000000${n}`;
const DEMO_PROGRAMME = { clientId: demoId(0), picture: demoId(1), done: demoId(2) };

const programme = (picture: string | null): ProgrammeContentInput => ({
  title: "Starkare till våren",
  text: "Tre pass i veckan i sex veckor. **Hellre ofta än mycket.**",
  sessions: [
    {
      id: DEMO_PROGRAMME.done,
      title: "Gym A: ben",
      form: "gym",
      weekday: 1,
      text: "Värm upp tio minuter på cykeln först.",
      exercises: [
        {
          id: demoId(3),
          name: "Knäböj",
          text: "- Fötterna axelbrett\n- Ner tills låren är vågräta\n- Pressa upp genom hälarna",
          sets: [kg(5, 60), kg(5, 60), kg(5, 60)],
        },
        {
          id: demoId(4),
          name: "Snabba fötter i triangel",
          text: "Ställ tre koner tre meter från varandra. Spring runt, byt håll varje gång.",
          sets: [{ seconds: 30 }, { seconds: 30 }],
          media: picture
            ? [{ mediaId: picture, alt: "Tre punkter i en triangel. Pilar visar vägen runt." }]
            : [],
        },
      ],
    },
    {
      id: demoId(5),
      title: "Gym B: överkropp",
      form: "gym",
      weekday: 3,
      exercises: [
        { id: demoId(6), name: "Bänkpress", sets: [kg(8, 35), kg(8, 35)] },
        {
          id: demoId(7),
          name: "Plankan",
          text: "Rak rygg. Sluta när höften sjunker.",
          sets: [{ seconds: 60 }, { seconds: 45 }],
        },
      ],
    },
    {
      id: demoId(8),
      title: "Lugn löprunda",
      form: "run",
      weekday: 6,
      text: "Fem kilometer, så lugnt att du kan prata hela vägen.",
    },
  ],
});

/** What Erik gives F2017, for the girls and their parents at home. */
const DEMO_GIVEN = demoId(9);
const forTheTeam: ProgrammeContentInput = {
  title: "Bollen hemma",
  text: "Tio minuter när ni har lust. **Det är roligt att träna, inget måste.**",
  sessions: [
    {
      id: "0199a000-0000-7000-8100-000000000010",
      title: "Bolltrix",
      form: "gym",
      exercises: [
        {
          id: "0199a000-0000-7000-8100-000000000011",
          name: "Jonglera",
          text: "Låt bollen studsa en gång mellan varje touch.",
          sets: [{ seconds: 120 }],
        },
        {
          id: "0199a000-0000-7000-8100-000000000012",
          name: "Åttan",
          text: "Dribbla runt två skor som en åtta. Byt fot efter halva tiden.",
          sets: [{ seconds: 120 }, { seconds: 120 }],
        },
      ],
    },
  ],
};

/** A drawing of the exercise with the feet; null without object storage. */
async function drawing(env: SeedEnvironment, personId: string): Promise<string | null> {
  const { storage } = env;
  if (!storage) return null;
  const id = DEMO_PROGRAMME.picture;
  const images = (Object.entries(TRAINING_MEDIA_SIZES) as [TrainingMediaSize, number][]).map(
    ([size, px]) => ({
      size,
      data: readFileSync(join(demoDataDir(), "training", `triangle-${px}.webp`)),
    }),
  );
  await env.db.withSystem("seed:my-training", {}, (tx) =>
    tx.execute(sql`
      INSERT INTO public.training_media (id, person_id, kind, state, shows, content_type, size,
        width, height)
      VALUES (${id}::uuid, ${personId}::uuid, 'picture', 'ready', 'nobody', 'image/webp',
        ${images.reduce((sum, i) => sum + i.data.length, 0)}, 1600, 1000)
      ON CONFLICT (id) DO NOTHING`),
  );
  for (const { size, data } of images) {
    await storage.putObject(trainingMediaPictureKey(id, size), data, "image/webp");
  }
  return id;
}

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
      const planned =
        person === "anna"
          ? await s.trainingProgrammes.add(as(person), {
              clientId: DEMO_PROGRAMME.clientId,
              content: programme(await drawing(env, id(person))),
            })
          : null;
      for (const [i, workout] of workouts(n).entries()) {
        await s.myTraining.add(as(person), {
          ...workout,
          ...(planned && workout.form === "gym"
            ? { programme: { programmeId: planned.id, sessionId: DEMO_PROGRAMME.done } }
            : {}),
          // One of each, always the same: seeding again adds nothing.
          clientId: `0199a000-0000-7000-8082-0000000000${person === "anna" ? "1" : "2"}${i}`,
          startedAt: new Date(env.clock.now.getTime() - (1 + i * 3) * DAY_MS).toISOString(),
          timeZone: TIME_ZONE,
        });
      }
    }
    for (let week = 1; week <= GYM_WEEKS; week += 1) {
      await s.myTraining.add(as("anna"), {
        form: "gym",
        durationS: 3300,
        exercises: exercises(week),
        clientId: `0199a000-0000-7000-8082-00000000003${week}`,
        startedAt: new Date(env.clock.now.getTime() - (7 + week * 7) * DAY_MS).toISOString(),
        timeZone: TIME_ZONE,
      });
    }
    for (const [i, [days, workout]] of EARLIER.entries()) {
      await s.myTraining.add(as("anna"), {
        ...workout,
        clientId: `0199a000-0000-7000-8082-0000000004${String(i).padStart(2, "0")}`,
        startedAt: new Date(env.clock.now.getTime() - days * DAY_MS).toISOString(),
        timeZone: TIME_ZONE,
      });
    }
    await s.trainingDevelopment.turnOn(as("anna"), TRAINING_DETAIL_TEXT_VERSION);
    const team = { clubId: id("svk"), groupId: id("svk-f2017") };
    await s.givenProgrammes.give({ ...as("erik"), clubId: team.clubId }, team, null, {
      clientId: DEMO_GIVEN,
      content: forTheTeam,
    });
  },
};
