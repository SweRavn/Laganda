// SPDX-License-Identifier: AGPL-3.0-only
// What the forms about a plan for one person's development send (P3.41).

import {
  DEVELOPMENT_PLAN_LIMITS,
  DEVELOPMENT_PLAN_TEXT_VERSION,
  StartDevelopmentPlanSchema,
  WriteDevelopmentGoalSchema,
  WriteDevelopmentTemplateSchema,
} from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { FORM_ACTIONS } from "./actions.ts";
import { DEVELOPMENT_ACTIONS } from "./development-actions.ts";
import type { ApiCall } from "./form-action.ts";

const id = (n: number) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const [PLAN, CLUB, GROUP, CHILD, ITEM] = [id(1), id(2), id(3), id(4), id(5)];
type Values = Record<string, string | string[]>;
const formOf = (values: Values) => {
  const form = new FormData();
  for (const [name, value] of Object.entries(values))
    for (const one of [value].flat()) form.append(name, one);
  return form;
};
const call = (name: string, values: Values) =>
  DEVELOPMENT_ACTIONS[name]!.call(formOf(values)) as ApiCall;
const done = (name: string, values: Values, result: unknown = null) =>
  DEVELOPMENT_ACTIONS[name]!.done(formOf(values), result);

it("has names that no other form uses", () => {
  for (const [name, action] of Object.entries(DEVELOPMENT_ACTIONS)) {
    expect(FORM_ACTIONS[name], name).toBe(action);
  }
});

describe("the yes", () => {
  const start = {
    clubId: CLUB,
    groupId: GROUP,
    textVersion: String(DEVELOPMENT_PLAN_TEXT_VERSION),
  };

  it("says which text was read and whether the child was asked", () => {
    const { path, body } = call("development-start", {
      ...start,
      personId: CHILD,
      childAsked: "1",
    });
    expect(path).toBe("/api/v1/me/development-plans");
    expect(StartDevelopmentPlanSchema.parse(body)).toEqual({
      personId: CHILD,
      clubId: CLUB,
      groupId: GROUP,
      textVersion: DEVELOPMENT_PLAN_TEXT_VERSION,
      childAsked: true,
    });
    expect(call("development-start", start).body).toMatchObject({ childAsked: false });
    expect(done("development-start", start, { id: PLAN })).toBe(
      `/development-plans/${PLAN}?told=started`,
    );
  });

  it("never takes a missing text for the one agreed to", () => {
    for (const name of ["development-start", "development-consent"]) {
      expect(
        call(name, { clubId: CLUB, groupId: GROUP, planId: PLAN }).body,
        name,
      ).not.toMatchObject({ textVersion: DEVELOPMENT_PLAN_TEXT_VERSION });
    }
  });

  it("needs a team, and a no goes back to whose plan it was about", () => {
    expect(call("development-start", { ...start, groupId: "" })).toMatchObject({
      fields: { groupId: "required" },
    });
    expect(
      done("development-decline", { offerId: ITEM, next: `/me/development?person=${CHILD}` }),
    ).toBe(`/me/development?person=${CHILD}&told=declined`);
    expect(done("development-decline", { offerId: ITEM, next: "https://example.org" })).toBe(
      "/me/development?told=declined",
    );
  });
});

describe("a goal", () => {
  const goal = { planId: PLAN, text: " Våga skjuta " };

  it("keeps the ticked exercises and adds the chosen one, at most five", () => {
    const { body } = call("development-goal-add", {
      ...goal,
      exercise: [id(10)],
      "add-exercise": id(11),
    });
    expect(WriteDevelopmentGoalSchema.parse(body)).toMatchObject({
      text: "Våga skjuta",
      exercises: [id(10), id(11)],
    });
    const many = [20, 21, 22, 23, 24, 25].map(id);
    expect(call("development-goal-add", { ...goal, exercise: many }).body).toMatchObject({
      exercises: many.slice(0, DEVELOPMENT_PLAN_LIMITS.exercisesPerGoal),
    });
  });

  it("says nothing about programmes where the form did not show them", () => {
    const change = { ...goal, goalId: ITEM };
    expect(call("development-goal-update", change).body).not.toHaveProperty("programmes");
    expect(call("development-goal-update", { ...change, programmesShown: "1" }).body).toMatchObject(
      { programmes: [] },
    );
  });

  it("says nothing about works and badges either where the form did not show them", () => {
    expect(call("development-goal-add", goal).body).not.toHaveProperty("works");
    expect(call("development-goal-add", goal).body).not.toHaveProperty("badges");
    const shown = { ...goal, workShown: "1", badgeShown: "1" };
    expect(
      call("development-goal-add", { ...shown, work: [id(30)], "add-work": id(31) }).body,
    ).toMatchObject({ works: [id(30), id(31)], badges: [] });
  });

  it("is a goal or a proposal, and has only the states there are", () => {
    expect(done("development-goal-add", { planId: PLAN, decides: "1" })).toContain("told=goal");
    expect(done("development-goal-add", { planId: PLAN })).toContain("told=proposed");
    const ids = { planId: PLAN, goalId: ITEM };
    expect(call("development-goal-status", { ...ids, status: "reached" })).toMatchObject({
      method: "PUT",
      path: `/api/v1/development-plans/${PLAN}/goals/${ITEM}/status`,
    });
    expect(call("development-goal-status", { ...ids, status: "proposed" })).toBeNull();
  });
});

describe("how it goes", () => {
  it("is given, or kept as the leader's draft", () => {
    const words = { planId: PLAN, text: "Bra i går", day: "2026-12-28" };
    expect(call("development-followup-add", words)).toMatchObject({
      method: "POST",
      path: `/api/v1/development-plans/${PLAN}/followups`,
      body: { text: "Bra i går", goalId: null, day: "2026-12-28" },
    });
    expect(call("development-followup-add", { ...words, as: "draft" })).toEqual({
      method: "PUT",
      path: `/api/v1/development-plans/${PLAN}/draft`,
      body: { text: "Bra i går", goalId: null },
    });
    expect(done("development-followup-add", { ...words, as: "draft" })).toContain("told=draft");
  });
});

describe("the next follow-up and the templates", () => {
  it("has a day, or none", () => {
    const path = `/api/v1/development-plans/${PLAN}/next-followup`;
    expect(call("development-next-followup", { planId: PLAN, day: "2027-02-01" })).toEqual({
      ...{ method: "PUT", path, body: { day: "2027-02-01" } },
    });
    expect(call("development-next-followup", { planId: PLAN, day: "" })).toMatchObject({
      fields: { day: "required" },
    });
    expect(call("development-next-followup-remove", { planId: PLAN })).toMatchObject({
      body: { day: null },
    });
  });

  it("takes a question from each line, and needs a name and a question", () => {
    const words = {
      clubId: CLUB,
      name: " Samtal ",
      questions: " Vad är kul?\r\n\r\nVad vill du?\n",
    };
    const { body } = call("development-template-add", words);
    expect(WriteDevelopmentTemplateSchema.parse(body)).toEqual({
      name: "Samtal",
      questions: ["Vad är kul?", "Vad vill du?"],
    });
    expect(
      call("development-template-add", { clubId: CLUB, name: " ", questions: "\n" }),
    ).toMatchObject({ fields: { name: "required", questions: "required" } });
    const one = `/api/v1/clubs/${CLUB}/development-followup-templates/${ITEM}`;
    expect(call("development-template-update", { ...words, templateId: ITEM }).path).toBe(one);
    expect(call("development-template-remove", { clubId: CLUB, templateId: ITEM })).toMatchObject({
      method: "DELETE",
      path: one,
    });
    expect(done("development-template-remove", { clubId: CLUB })).toBe(
      `/clubs/${CLUB}/development-plans?told=templateRemoved`,
    );
  });
});

describe("the switches", () => {
  it("send a reason only when one was written", () => {
    expect(call("development-club-plans", { clubId: CLUB, on: "true" }).body).toEqual({
      plansOn: true,
    });
    expect(
      call("development-club-plans", { clubId: CLUB, on: "true", withoutAssessment: "Snart" }).body,
    ).toEqual({ plansOn: true, withoutAssessment: { reason: "Snart" } });
    expect(call("development-team-plans", { groupId: GROUP, on: "false" }).body).toEqual({
      plansOn: false,
    });
  });
});

describe("the conversation", () => {
  const talk = `/development-plans/${PLAN}/conversation`;
  const message = { planId: PLAN, messageId: ITEM };

  it("sends a message, about a goal or none, and never without words", () => {
    const add = { planId: PLAN, text: " Hur gör jag? ", goalId: "" };
    expect(call("development-message-add", add)).toEqual({
      path: `/api/v1${talk}/messages`,
      method: "POST",
      body: { text: "Hur gör jag?", goalId: null },
    });
    expect(call("development-message-add", { ...add, goalId: ITEM }).body).toMatchObject({
      goalId: ITEM,
    });
    expect(call("development-message-add", { ...add, text: "  " })).toMatchObject({
      fields: { text: "required" },
    });
    expect(done("development-message-add", add)).toBe(talk);
  });

  it("changes, takes back and reports one of them", () => {
    const path = `/api/v1${talk}/messages/${ITEM}`;
    expect(call("development-message-update", { ...message, text: "Nytt" })).toMatchObject({
      ...{ path, method: "PUT", body: { text: "Nytt" } },
    });
    expect(call("development-message-remove", message)).toMatchObject({ path, method: "DELETE" });
    const report = { ...message, reason: "bullying", note: "" };
    expect(call("development-message-report", report)).toEqual({
      path: `${path}/report`,
      method: "POST",
      body: { reason: "bullying" },
    });
    for (const [name, told] of [
      ["update", "messageChanged"],
      ["remove", "messageRemoved"],
      ["report", "messageReported"],
    ])
      expect(done(`development-message-${name}`, message)).toBe(`${talk}?told=${told}`);
  });
});
