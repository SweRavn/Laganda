// SPDX-License-Identifier: AGPL-3.0-only
// What the forms about sharing workouts send to the API (P3.25 part D).

import {
  PutTrainingShareSchema,
  PutWorkoutSharingSchema,
  ReportWorkoutCommentSchema,
  SendTrainingTipSchema,
  TRAINING_SHARE_TEXT_VERSION,
} from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { FORM_ACTIONS } from "./actions.ts";
import type { ApiCall } from "./form-action.ts";
import { WORKOUT_SHARING_ACTIONS } from "./workout-sharing-actions.ts";

const id = (n: number) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const [GROUP, WORKOUT, COMMENT, CHILD, TIP] = [1, 2, 3, 4, 5].map(id) as [
  string,
  string,
  string,
  string,
  string,
];
type Values = Record<string, string | string[]>;
const formOf = (values: Values) => {
  const form = new FormData();
  for (const [name, value] of Object.entries(values))
    for (const one of [value].flat()) form.append(name, one);
  return form;
};
const call = (name: string, values: Values) =>
  WORKOUT_SHARING_ACTIONS[name]!.call(formOf(values)) as ApiCall;
const done = (name: string, values: Values) =>
  WORKOUT_SHARING_ACTIONS[name]!.done(formOf(values), null);

it("has names that no other form uses", () => {
  for (const [name, action] of Object.entries(WORKOUT_SHARING_ACTIONS)) {
    expect(FORM_ACTIONS[name], name).toBe(action);
  }
});

describe("sharing with a team", () => {
  const all = {
    groupId: GROUP,
    scope: "all",
    kinds: ["sets", "pulse"],
    textVersion: String(TRAINING_SHARE_TEXT_VERSION),
  };

  it("sends what was read on the page, the basics always", () => {
    const { path, method, body } = call("team-sharing", { ...all, personId: CHILD });
    expect([method, path]).toEqual(["PUT", `/api/v1/me/training/shares/${GROUP}`]);
    expect(PutTrainingShareSchema.parse(body)).toEqual({
      personId: CHILD,
      scope: "all",
      kinds: ["basic", "sets", "pulse"],
      textVersion: TRAINING_SHARE_TEXT_VERSION,
      includeOlder: false,
      confirmHealth: false,
    });
  });

  it("says yes to health and the older ones only when that was ticked", () => {
    expect(call("team-sharing", { ...all, older: "1", confirmHealth: "1" }).body).toMatchObject({
      includeOlder: true,
      confirmHealth: true,
    });
    expect(call("team-sharing", { ...all, scope: "chosen", older: "1" }).body).not.toHaveProperty(
      "includeOlder",
    );
  });

  it("never takes a missing text for the one agreed to", () => {
    const { textVersion: _, ...without } = all;
    expect(call("team-sharing", without).body).not.toMatchObject({
      textVersion: TRAINING_SHARE_TEXT_VERSION,
    });
  });

  it("needs a scope, and ends in a form of its own", () => {
    expect(call("team-sharing", { groupId: GROUP })).toMatchObject({
      fields: { scope: "required" },
    });
    expect(call("team-sharing", { groupId: GROUP, scope: "none" })).toHaveProperty("invalid");
    expect(call("team-sharing-stop", { groupId: GROUP }).body).toEqual({ scope: "none" });
    expect(done("team-sharing-stop", { next: `/me/training/sharing?person=${CHILD}` })).toBe(
      `/me/training/sharing?person=${CHILD}&ended=1`,
    );
  });
});

describe("one workout", () => {
  const ids = { workoutId: WORKOUT, groupId: GROUP };
  const body = (values: Values) =>
    PutWorkoutSharingSchema.parse(call("workout-share", { ...ids, ...values }).body);

  it("follows the team when the kinds are the team's", () => {
    const shared = { choice: "shared", kinds: ["sets"] };
    expect(body({ ...shared, teamKinds: "basic,sets" })).not.toHaveProperty("kinds");
    expect(body({ ...shared, teamKinds: "basic" }).kinds).toEqual(["basic", "sets"]);
    expect(body({ choice: "left_out" })).toEqual({ choice: "left_out", confirmHealth: false });
  });

  it("is nothing without a choice there is", () => {
    expect(call("workout-share", { ...ids, choice: "everyone" })).toBeNull();
  });
});

describe("comments", () => {
  const ids = { workoutId: WORKOUT, groupId: GROUP, commentId: COMMENT };

  it("go to the address of the side one reads from", () => {
    expect(call("workout-comment", { ...ids, as: "leader", text: " Bra! " })).toMatchObject({
      path: `/api/v1/groups/${GROUP}/shared-workouts/${WORKOUT}/comments`,
      body: { text: "Bra!" },
    });
    expect(call("workout-comment", { ...ids, as: "person", text: "Tack" })).toMatchObject({
      path: `/api/v1/me/workouts/${WORKOUT}/comments`,
      body: { groupId: GROUP, text: "Tack" },
    });
    expect(call("workout-comment", { ...ids, text: " " })).toHaveProperty("invalid");
  });

  it("are reported with a reason", () => {
    const report = call("workout-comment-report", { ...ids, as: "leader", reason: "other" });
    expect(report.path).toBe(
      `/api/v1/groups/${GROUP}/shared-workouts/${WORKOUT}/comments/${COMMENT}/report`,
    );
    expect(ReportWorkoutCommentSchema.parse(report.body)).toEqual({ reason: "other" });
    expect(call("workout-comment-report", { ...ids, reason: "x" })).toHaveProperty("invalid");
  });

  it("come back to a page of this site only", () => {
    expect(done("workout-comment", { back: "https://example.com/" })).toBe("/me/training?added=1");
  });
});

describe("a tip", () => {
  const tip = (values: Values) =>
    call("training-tip-send", { groupId: GROUP, form: "run", title: "Lugnt", ...values });

  it("has the amounts in the API's units", () => {
    const { body } = tip({ minutes: "30", distanceKm: "5,5", untilDay: "2026-08-01" });
    expect(SendTrainingTipSchema.parse(body)).toMatchObject({
      durationS: 1800,
      distanceM: 5500,
      untilDay: "2026-08-01",
    });
    expect(tip({ form: "swim", distanceM: "400" }).body).toMatchObject({ distanceM: 400 });
  });

  it("is for everyone unless some are chosen", () => {
    expect(tip({ to: "all", person: [CHILD] }).body).not.toHaveProperty("personIds");
    expect(tip({ to: "some", person: [CHILD] }).body).toMatchObject({ personIds: [CHILD] });
    expect(tip({ to: "some" })).toMatchObject({ fields: { to: "required" } });
  });

  it("says what is wrong next to the field", () => {
    expect(tip({ title: "", minutes: "x" })).toMatchObject({
      fields: { title: "required", minutes: "invalid" },
    });
    expect(tip({ title: "", trainingVersionId: TIP })).not.toHaveProperty("invalid");
  });
});
