// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { MY_TRAINING_ACTIONS } from "./my-training-actions.ts";

const ID = "0199a000-0000-7000-8000-000000000001";
const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};
const RUN = {
  form: "run",
  clientId: ID,
  day: "2026-12-14",
  time: "07:30",
  timeZone: "Europe/Stockholm",
  distanceKm: "5,2",
  minutes: "28",
  seconds: "10",
};
const add = (fields: Record<string, string>) =>
  MY_TRAINING_ACTIONS["workout-add"]!.call(form(fields));

describe("the forms of Min träning", () => {
  it("send a workout as it was typed", () => {
    expect(add(RUN)).toMatchObject({
      method: "POST",
      path: "/api/v1/me/workouts",
      body: {
        clientId: ID,
        startedAt: "2026-12-14T06:30:00.000Z",
        distanceM: 5200,
        durationS: 1690,
        measures: {},
        title: null,
        activityId: null,
      },
    });
  });

  it("say which field is wrong", () => {
    expect(add({ ...RUN, day: "", distanceKm: "long", minutes: "x", pulse: "14,5" })).toEqual({
      invalid: "invalid_input",
      fields: { day: "required", distanceKm: "invalid", minutes: "invalid", pulse: "invalid" },
    });
  });

  it("read a pool's length and lengths only for swimming", () => {
    const pool = { ...RUN, poolLengthM: "25", lengths: "40", stroke: "mixed", distanceM: "" };
    expect(add({ ...pool, form: "swim" })).toMatchObject({
      body: { distanceM: null, measures: { poolLengthM: 25, lengths: 40, stroke: "mixed" } },
    });
    expect(add(pool)).toMatchObject({ body: { distanceM: 5200, measures: {} } });
  });

  it("send the exercises at the gym, without the empty rows", () => {
    const CLUB = "0199a000-0000-7000-8000-000000000002";
    const gym = {
      ...RUN,
      form: "gym",
      "ex.0.name": "Knäböj",
      "ex.0.library": `${CLUB}:${ID}`,
      "ex.0.set.0.reps": "5",
      "ex.0.set.0.weight": "62,5",
      "ex.0.set.0.seconds": "",
      "ex.0.set.1.reps": "",
      "ex.0.set.1.weight": "",
      "ex.3.name": "Plankan",
      "ex.3.library": "",
      "ex.3.set.2.seconds": "45",
      "ex.3.set.2.weight": "0",
      "ex.4.name": "",
      "ex.4.set.0.reps": "",
    };
    expect(add(gym)).toMatchObject({
      body: {
        distanceM: null,
        exercises: [
          {
            name: "Knäböj",
            library: { clubId: CLUB, itemId: ID },
            sets: [{ reps: 5, weightG: 62_500, seconds: null }],
          },
          { name: "Plankan", sets: [{ reps: null, weightG: null, seconds: 45 }] },
        ],
      },
    });
    expect(add({ ...gym, "ex.0.set.0.reps": "5,5", "ex.4.set.0.reps": "3" })).toMatchObject({
      fields: { "ex.0.set.0.reps": "invalid", "ex.4.name": "required" },
    });
    // Everything taken out is sent as nothing left, and not left out.
    expect(add({ ...RUN, form: "gym" })).toMatchObject({ body: { exercises: [] } });
    const run = add({ ...gym, form: "run" }) as { body: object };
    expect(run.body).not.toHaveProperty("exercises");
  });

  it("send splits and intervals, without the empty rows, and only from a page that has them", () => {
    const run = {
      ...RUN,
      splits: "1",
      "split.0.distanceM": "1000",
      "split.0.minutes": "4",
      "split.0.seconds": "5",
      "split.1.distanceM": "",
      "split.1.minutes": "",
      "split.1.seconds": "90",
      "split.1.rest": "on",
      "split.2.distanceM": "",
      "split.2.minutes": "",
      "split.2.seconds": "",
      "split.2.rest": "on",
      "split.7.distanceM": "400",
    };
    expect(add(run)).toMatchObject({
      body: {
        splits: [
          { distanceM: 1000, durationS: 245, rest: false },
          { distanceM: null, durationS: 90, rest: true },
          { distanceM: 400, durationS: null, rest: false },
        ],
      },
    });
    expect(add({ ...run, "split.0.distanceM": "1,5", "split.7.minutes": "x" })).toMatchObject({
      fields: { "split.0.distanceM": "invalid", "split.7.minutes": "invalid" },
    });
    expect(add({ ...RUN, splits: "1" })).toMatchObject({ body: { splits: [] } });
    for (const without of [RUN, { ...run, form: "gym" }]) {
      expect((add(without) as { body: object }).body).not.toHaveProperty("splits");
    }
  });

  it("turn one's own figures over time on with the text that was shown, and off", () => {
    const { "training-development-on": on, "training-development-off": off } = MY_TRAINING_ACTIONS;
    const path = "/api/v1/me/training/development";
    expect(on!.call(form({ textVersion: "1" }))).toEqual({
      path,
      method: "PUT",
      body: { textVersion: 1 },
    });
    expect(off!.call(form({}))).toEqual({ path, method: "DELETE" });
  });

  it("lead only within the site, and nowhere without an ID", () => {
    const action = MY_TRAINING_ACTIONS["workout-add"]!;
    expect(action.done(form({ next: "https://elsewhere.example" }), null)).toBe(
      "/me/training?saved=1",
    );
    expect(MY_TRAINING_ACTIONS["training-stop"]!.call(form({ personId: "x" }))).toBeNull();
  });
});
