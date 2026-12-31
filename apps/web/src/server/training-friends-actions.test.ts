// SPDX-License-Identifier: AGPL-3.0-only
// What the forms about friends in "Min träning" send to the API (P3.25 part E).

import {
  AnswerFriendCommentSchema,
  AnswerTrainingFriendSchema,
  AskTrainingFriendSchema,
  CloseFriendCommentReportSchema,
  PutFriendSharingSchema,
  PutWorkoutFriendsSchema,
  ReportFriendCommentSchema,
  TRAINING_FRIENDS_TEXT_VERSION,
  UseTrainingFriendCodeSchema,
  WriteFriendCommentSchema,
} from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { FORM_ACTIONS } from "./actions.ts";
import type { ApiCall } from "./form-action.ts";
import { codeOf, TRAINING_FRIENDS_ACTIONS } from "./training-friends-actions.ts";

const id = (n: number) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const [WORKOUT, COMMENT, FRIEND, CLUB, REPORT] = [id(1), id(2), id(3), id(4), id(5)];
const FRIENDS = "/api/v1/me/training/friends";
const PAGE = "/me/training/friends";

type Values = Record<string, string>;
const formOf = (values: Values) => {
  const form = new FormData();
  for (const [name, value] of Object.entries(values)) form.append(name, value);
  return form;
};
const call = (name: string, values: Values = {}) =>
  TRAINING_FRIENDS_ACTIONS[name]!.call(formOf(values)) as ApiCall;
const done = (name: string, values: Values, result: unknown = null) =>
  TRAINING_FRIENDS_ACTIONS[name]!.done(formOf(values), result);

it("has names that no other form uses", () => {
  for (const [name, action] of Object.entries(TRAINING_FRIENDS_ACTIONS)) {
    expect(FORM_ACTIONS[name], name).toBe(action);
  }
});

describe("the consent and what friends get", () => {
  it("shares nothing with the yes, and says which text was read", () => {
    const { path, method, body } = call("friends-consent", { scope: "none", textVersion: "1" });
    expect([method, path]).toEqual(["PUT", `${FRIENDS}/sharing`]);
    expect(PutFriendSharingSchema.parse(body)).toEqual({ scope: "none", textVersion: 1 });
    // No version: never the one that counts.
    expect(call("friends-consent").body).toEqual({
      scope: "none",
      textVersion: TRAINING_FRIENDS_TEXT_VERSION + 1,
    });
  });

  it("is chosen with one tap, for a day that begins where one is", () => {
    const { body } = call("friends-share", { scope: "all", timeZone: "Europe/Stockholm" });
    expect(PutFriendSharingSchema.parse(body)).toEqual({
      scope: "all",
      timeZone: "Europe/Stockholm",
    });
    expect(call("friends-share", { scope: "everybody" })).toBeNull();
    expect(done("friends-share", { back: PAGE })).toBe(PAGE);
  });

  it("is taken back", () => {
    expect(call("friends-withdraw")).toEqual({ path: `${FRIENDS}/sharing`, method: "DELETE" });
  });
});

describe("becoming friends and ending it", () => {
  it("asks, and says when the other had asked already", () => {
    const { path, body } = call("friend-ask", { personId: FRIEND });
    expect(path).toBe(`${FRIENDS}/questions`);
    expect(AskTrainingFriendSchema.parse(body)).toEqual({ personId: FRIEND });
    const back = `${PAGE}/ask?group=${CLUB}`;
    expect(done("friend-ask", { back }, { status: "asked" })).toBe(`${back}&requested=1`);
    expect(done("friend-ask", { back }, { status: "friends" })).toBe(`${back}&accepted=1`);
  });

  it("answers yes or no, never without one", () => {
    const { path, body } = call("friend-answer", { questionId: REPORT, answer: "no" });
    expect(path).toBe(`${FRIENDS}/questions/${REPORT}/answer`);
    expect(AnswerTrainingFriendSchema.parse(body)).toEqual({ accept: false });
    expect(call("friend-answer", { questionId: REPORT, answer: "yes" }).body).toEqual({
      accept: true,
    });
    expect(call("friend-answer", { questionId: REPORT })).toBeNull();
  });

  it("ends a friendship, or takes a question back", () => {
    expect(call("friend-end", { personId: FRIEND })).toEqual({
      path: `${FRIENDS}/${FRIEND}`,
      method: "DELETE",
    });
    expect(done("friend-end", { back: PAGE })).toBe(`${PAGE}?ended=1`);
    expect(done("friend-end", { back: PAGE, asked: "1" })).toBe(`${PAGE}?answered=1`);
  });

  it("uses a code, as it is or as its link, and never has it in an address", () => {
    const code = "abc_DEF-123";
    for (const typed of [code, ` ${code}\n`, `https://example.org${PAGE}/code#${code}`]) {
      expect(codeOf(typed)).toBe(code);
      const { path, body } = call("friend-code-use", { code: typed });
      expect(path).toBe(`${FRIENDS}/code/use`);
      expect(UseTrainingFriendCodeSchema.parse(body)).toEqual({ code });
    }
    expect(done("friend-code-use", { code })).toBe(`${PAGE}?accepted=1`);
    expect(call("friend-code-use", { code: " " })).toEqual({
      invalid: "invalid_input",
      fields: { code: "required" },
    });
  });
});

describe("a friend's workout and one's own", () => {
  it("cheers, and takes it back", () => {
    const path = `/api/v1/friend-workouts/${WORKOUT}/cheer`;
    expect(call("friend-cheer", { workoutId: WORKOUT, cheer: "true" })).toEqual({
      path,
      method: "PUT",
    });
    expect(call("friend-cheer", { workoutId: WORKOUT, cheer: "false" })).toEqual({
      path,
      method: "DELETE",
    });
  });

  it("writes to whoever did it, or answers one friend about one's own", () => {
    const said = { workoutId: WORKOUT, friendId: FRIEND, text: "Bra!" };
    const theirs = call("friend-comment", said);
    expect(theirs.path).toBe(`/api/v1/friend-workouts/${WORKOUT}/comments`);
    expect(WriteFriendCommentSchema.parse(theirs.body)).toEqual({ text: "Bra!" });
    const own = call("friend-comment", { ...said, own: "1" });
    expect(own.path).toBe(`/api/v1/me/workouts/${WORKOUT}/friends/comments`);
    expect(AnswerFriendCommentSchema.parse(own.body)).toEqual({ friendId: FRIEND, text: "Bra!" });
    expect(call("friend-comment", { workoutId: WORKOUT, own: "1", text: "Bra!" })).toBeNull();
  });

  it("removes what stands on one's own workout, or what one has written", () => {
    expect(call("friend-comment-remove", { commentId: COMMENT }).path).toBe(
      `${FRIENDS}/comments/${COMMENT}`,
    );
    expect(call("friend-comment-remove", { commentId: COMMENT, workoutId: WORKOUT }).path).toBe(
      `/api/v1/me/workouts/${WORKOUT}/friends/comments/${COMMENT}`,
    );
  });

  it("reports with a reason, a guardian for the child", () => {
    const about = { workoutId: WORKOUT, commentId: COMMENT };
    expect(call("friend-comment-report", about)).toEqual({
      invalid: "invalid_input",
      fields: { reason: "required" },
    });
    const report = { ...about, reason: "bullying", note: " " };
    const { path, body } = call("friend-comment-report", report);
    expect(path).toBe(`/api/v1/friend-workouts/${WORKOUT}/comments/${COMMENT}/report`);
    expect(ReportFriendCommentSchema.parse(body)).toEqual({ reason: "bullying" });
    expect(call("friend-comment-report", { ...report, personId: FRIEND }).path).toBe(
      `${path}?personId=${FRIEND}`,
    );
    expect(call("friend-comment-report", { ...report, personId: FRIEND, own: "1" }).path).toBe(
      `/api/v1/me/workouts/${WORKOUT}/friends/comments/${COMMENT}/report`,
    );
  });

  it("is shown to friends or not", () => {
    for (const choice of ["shared", "left_out", "default"]) {
      const { path, body } = call("workout-friends", { workoutId: WORKOUT, choice });
      expect(path).toBe(`/api/v1/me/workouts/${WORKOUT}/friends`);
      expect(PutWorkoutFriendsSchema.parse(body)).toEqual({ choice });
    }
    expect(call("workout-friends", { workoutId: WORKOUT, choice: "x" })).toBeNull();
  });
});

it("closes a report, in the club or for the server", () => {
  const closed = { reportId: REPORT, outcome: "referred", note: "Ringt." };
  const club = call("friend-report-close", { ...closed, clubId: CLUB });
  expect(club.path).toBe(`/api/v1/clubs/${CLUB}/safeguarding/friend-comments/${REPORT}/close`);
  expect(CloseFriendCommentReportSchema.parse(club.body)).toEqual({
    outcome: "referred",
    note: "Ringt.",
  });
  expect(call("friend-report-close", closed)).toBeNull();
  const ops = call("ops-friend-report-close", closed);
  expect(ops.path).toBe(`/api/v1/ops/training-friends/reports/${REPORT}/close`);
  expect(call("ops-friend-report-close", { reportId: REPORT })).toBeNull();
});
