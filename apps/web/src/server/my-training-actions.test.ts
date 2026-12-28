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

  it("lead only within the site, and nowhere without an ID", () => {
    const action = MY_TRAINING_ACTIONS["workout-add"]!;
    expect(action.done(form({ next: "https://elsewhere.example" }), null)).toBe(
      "/me/training?saved=1",
    );
    expect(MY_TRAINING_ACTIONS["training-stop"]!.call(form({ personId: "x" }))).toBeNull();
  });
});
