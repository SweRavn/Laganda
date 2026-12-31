// SPDX-License-Identifier: AGPL-3.0-only
import { AnswerMatchMoveSchema } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { MATCH_MOVE_ACTIONS } from "./match-move-actions.ts";

const ACTIVITY = "0199a000-0000-7000-8000-000000000001";
const MOVE = "0199a000-0000-7000-8000-000000000002";
const ASK = "0199a000-0000-7000-8000-000000000003";
const GROUP = "0199a000-0000-7000-8000-000000000004";
const [T1, T2] = ["0199a000-0000-7000-8000-000000000005", "0199a000-0000-7000-8000-000000000006"];
const AT = "2027-01-12T17:00:00.000Z";

const call = (name: string, values: Record<string, string | string[]>) => {
  const form = new FormData();
  for (const [key, value] of Object.entries(values)) {
    for (const v of [value].flat()) form.append(key, v);
  }
  return MATCH_MOVE_ACTIONS[name]!.call(form);
};
const own = { activityId: ACTIVITY, moveId: MOVE };
const base = `/api/v1/activities/${ACTIVITY}/moves/${MOVE}`;

describe("form actions of moving a match", () => {
  it("change, take back, choose, confirm and remove within the request", () => {
    expect(call("match-move-words", { ...own, words: " Hallen är stängd " })).toEqual({
      path: `${base}/words`,
      method: "PUT",
      body: { words: "Hallen är stängd" },
    });
    expect(call("match-move-words", { ...own, words: "" })).toMatchObject({
      body: { words: null },
    });
    expect(call("match-move-words", { ...own, words: "x".repeat(301) })).toBeNull();
    expect(call("match-move-withdraw", own)).toEqual({ path: `${base}/withdraw`, method: "POST" });
    expect(call("match-move-choose", { ...own, timeId: T1 })).toEqual({
      path: `${base}/choose`,
      method: "POST",
      body: { timeId: T1 },
    });
    expect(call("match-move-confirm", { ...own, askId: ASK, answeredAt: AT })).toEqual({
      path: `${base}/teams/${ASK}/confirm`,
      method: "POST",
      body: { answeredAt: AT },
    });
    expect(call("match-move-remove-team", { ...own, askId: ASK })).toEqual({
      path: `${base}/teams/${ASK}`,
      method: "DELETE",
    });
    for (const name of Object.keys(MATCH_MOVE_ACTIONS)) expect(call(name, {}), name).toBeNull();
  });

  it("answers every time, and what is said about one's own calendar", () => {
    const answer = {
      groupId: GROUP,
      askId: ASK,
      times: [T1, T2],
      [`can.${T1}`]: "yes",
      [`can.${T2}`]: "no",
    };
    const bodyOf = (more: Record<string, string>) =>
      (call("match-move-answer", { ...answer, ...more }) as { body: unknown }).body;
    const answers = [
      { timeId: T1, can: true },
      { timeId: T2, can: false },
    ];
    expect(bodyOf({})).toEqual({ answers, seenAnsweredAt: null });
    expect(bodyOf({ match: "none", seenAnsweredAt: AT })).toEqual({
      answers,
      seenAnsweredAt: AT,
      activityId: null,
    });
    expect(bodyOf({ match: ACTIVITY })).toMatchObject({ activityId: ACTIVITY });
    expect(AnswerMatchMoveSchema.safeParse(bodyOf({ match: ACTIVITY })).success).toBe(true);
    // Never a part of an answer.
    expect(call("match-move-answer", { ...answer, [`can.${T2}`]: "" })).toBeNull();
  });
});
