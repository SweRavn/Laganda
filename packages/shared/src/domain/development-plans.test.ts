// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { uuidv7 } from "../ids/uuidv7.ts";
import {
  DEVELOPMENT_PLAN_LIMITS,
  developmentConversationClosed,
  developmentPlanWaitsFor,
  StartDevelopmentPlanSchema,
  withDevelopmentTemplate,
  WriteDevelopmentFollowupSchema,
  WriteDevelopmentGoalSchema,
  WriteDevelopmentTemplateSchema,
} from "./development-plans.ts";

describe("whose yes a plan waits for", () => {
  const NOBODY = { person: false, guardian: false };

  it("is a guardian's under 13, both from 13, and the person's alone from 16", () => {
    expect(developmentPlanWaitsFor(12, NOBODY)).toEqual(["guardian"]);
    expect(developmentPlanWaitsFor(13, NOBODY)).toEqual(["person", "guardian"]);
    expect(developmentPlanWaitsFor(15, NOBODY)).toEqual(["person", "guardian"]);
    expect(developmentPlanWaitsFor(16, NOBODY)).toEqual(["person"]);
  });

  it("is nobody's before there is a birth date, whoever has said yes", () => {
    for (const yes of [NOBODY, { person: true, guardian: true }]) {
      expect(developmentPlanWaitsFor(null, yes)).toEqual(["birth_date"]);
    }
  });

  it("asks somebody who has turned 13 for a yes of their own", () => {
    const guardian = { person: false, guardian: true };
    expect(developmentPlanWaitsFor(12, guardian)).toEqual([]);
    expect(developmentPlanWaitsFor(13, guardian)).toEqual(["person"]);
    expect(developmentPlanWaitsFor(15, { person: true, guardian: true })).toEqual([]);
    expect(developmentPlanWaitsFor(16, { person: true, guardian: false })).toEqual([]);
  });
});

describe("whether the conversation can be written in", () => {
  const open = {
    ...{ age: 14, yes: { person: true, guardian: true }, closed: false },
    ...{ guardians: 1, teams: 1 },
  };

  it("can while somebody at the club and, under 18, a guardian reads it", () => {
    expect(developmentConversationClosed(open)).toBeNull();
    expect(developmentConversationClosed({ ...open, guardians: 0 })).toBe("no_guardian");
    expect(developmentConversationClosed({ ...open, age: 17, guardians: 0 })).toBe("no_guardian");
    expect(developmentConversationClosed({ ...open, age: 18, guardians: 0 })).toBeNull();
    expect(developmentConversationClosed({ ...open, teams: 0 })).toBe("no_team");
  });

  it("cannot when the plan is closed or waits for an answer", () => {
    const yes = { person: false, guardian: true };
    expect(developmentConversationClosed({ ...open, yes })).toBe("waiting");
    expect(developmentConversationClosed({ ...open, age: null })).toBe("waiting");
    expect(developmentConversationClosed({ ...open, closed: true, guardians: 0 })).toBe("closed");
  });
});

describe("what is sent", () => {
  it("says nothing about the child having been asked unless it was", () => {
    const ids = { clubId: uuidv7(), groupId: uuidv7(), textVersion: 1 };
    expect(StartDevelopmentPlanSchema.parse(ids).childAsked).toBe(false);
  });

  it("has words, and within the limits", () => {
    const { goalText, followup } = DEVELOPMENT_PLAN_LIMITS;
    expect(WriteDevelopmentGoalSchema.parse({ text: " Skott " })).toEqual({
      text: "Skott",
      practice: "",
      exercises: [],
    });
    expect(WriteDevelopmentGoalSchema.safeParse({ text: "a".repeat(goalText + 1) }).success).toBe(
      false,
    );
    expect(WriteDevelopmentFollowupSchema.safeParse({ text: "  " }).success).toBe(false);
    expect(
      WriteDevelopmentFollowupSchema.safeParse({ text: "a".repeat(followup + 1) }).success,
    ).toBe(false);
  });
});

describe("a template for a follow-up", () => {
  const template = { questions: ["Vad har gått bra?", "Vad vill du öva på?"] };

  it("is copied after what is written, which stays as it is", () => {
    const copy = "Vad har gått bra?\n\nVad vill du öva på?\n";
    expect(withDevelopmentTemplate("", template)).toBe(copy);
    expect(withDevelopmentTemplate(" \n", template)).toBe(copy);
    expect(withDevelopmentTemplate("Bra vecka\n", template)).toBe(`Bra vecka\n\n${copy}`);
  });

  it("fits in a follow-up however long it is", () => {
    const { followup, templateQuestion, templateQuestions } = DEVELOPMENT_PLAN_LIMITS;
    const longest = {
      questions: Array.from({ length: templateQuestions }, () => "x".repeat(templateQuestion)),
    };
    expect(withDevelopmentTemplate("", longest).length).toBeLessThanOrEqual(followup);
  });

  it("has a name and one to ten questions of one line", () => {
    const name = "Samtal";
    const good = { name, ...template };
    expect(WriteDevelopmentTemplateSchema.parse(good)).toEqual(good);
    for (const bad of [
      { name: " ", ...template },
      { name, questions: [] },
      { name, questions: Array(DEVELOPMENT_PLAN_LIMITS.templateQuestions + 1).fill("Hur?") },
      { name, questions: ["Hur?", " "] },
    ])
      expect(WriteDevelopmentTemplateSchema.safeParse(bad).success).toBe(false);
  });
});
