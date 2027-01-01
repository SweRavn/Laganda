// SPDX-License-Identifier: AGPL-3.0-only
// What the forms about programmes between friends send to the API (P3.38 part C).

import {
  AddFriendProgrammeSchema,
  CloseFriendProgrammeReportSchema,
  FRIEND_PROGRAMMES_A_DAY,
  GiveToFriendsSchema,
  ReportFriendProgrammeSchema,
} from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { FORM_ACTIONS } from "./actions.ts";
import type { ApiCall } from "./form-action.ts";
import { FRIEND_PROGRAMME_ACTIONS } from "./friend-programme-actions.ts";

const id = (n: number) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const [PROGRAMME, CLIENT, GIVEN, CLUB, REPORT] = [id(1), id(2), id(3), id(4), id(5)];
const LIST = "/me/training/friends/programmes";

type Values = Record<string, string | string[]>;
const formOf = (values: Values) => {
  const form = new FormData();
  for (const [name, value] of Object.entries(values))
    for (const one of [value].flat()) form.append(name, one);
  return form;
};
const call = (name: string, values: Values = {}) =>
  FRIEND_PROGRAMME_ACTIONS[name]!.call(formOf(values)) as ApiCall;
const done = (name: string, values: Values, result: unknown = null) =>
  FRIEND_PROGRAMME_ACTIONS[name]!.done(formOf(values), result);

it("has names that no other form uses", () => {
  for (const [name, action] of Object.entries(FRIEND_PROGRAMME_ACTIONS))
    expect(FORM_ACTIONS[name], name).toBe(action);
});

describe("giving", () => {
  const values = { programmeId: PROGRAMME, clientId: CLIENT };

  it("sends everybody ticked, each once", () => {
    const { path, method, body } = call("friend-programme-give", {
      ...values,
      friend: [id(10), id(11), id(10), "x"],
    });
    expect([method, path]).toEqual(["POST", `/api/v1/me/training-programmes/${PROGRAMME}/friends`]);
    expect(GiveToFriendsSchema.parse(body)).toEqual({
      clientId: CLIENT,
      personIds: [id(10), id(11)],
    });
  });

  it("asks for a friend, and stops at a day's number", () => {
    expect(call("friend-programme-give", values)).toEqual({ invalid: "friend_needed" });
    const friend = Array.from({ length: FRIEND_PROGRAMMES_A_DAY + 1 }, (_, i) => id(20 + i));
    expect(call("friend-programme-give", { ...values, friend })).toEqual({
      invalid: "friend_programmes_limit",
    });
    expect(call("friend-programme-give", { friend: id(10) })).toBeNull();
  });

  it("says when pictures and films stayed behind", () => {
    const back = `/me/training/programmes/${PROGRAMME}/give`;
    expect(done("friend-programme-give", { back }, { mediaLeftOut: false })).toBe(
      `${back}?added=1`,
    );
    expect(done("friend-programme-give", { back }, { mediaLeftOut: true })).toBe(
      `${back}?added=left`,
    );
    expect(done("friend-programme-newest", { back }, { mediaLeftOut: true })).toBe(
      `${back}?updated=left`,
    );
  });

  it("gives the newest version and takes back", () => {
    expect(call("friend-programme-newest", { friendProgrammeId: GIVEN })).toEqual({
      path: `/api/v1/friend-programmes/${GIVEN}/newest`,
      method: "POST",
    });
    expect(call("friend-programme-take-back", { friendProgrammeId: GIVEN })).toEqual({
      path: `/api/v1/friend-programmes/${GIVEN}`,
      method: "DELETE",
    });
    expect(done("friend-programme-take-back", { next: LIST })).toBe(`${LIST}?removed=1`);
    expect(done("friend-programme-take-back", { next: "https://example.com/" })).toBe(
      `${LIST}?removed=1`,
    );
  });
});

describe("answering", () => {
  it("adds the version that was read, and opens the copy", () => {
    const { path, body } = call("friend-programme-add", {
      friendProgrammeId: GIVEN,
      revision: "3",
    });
    expect(path).toBe(`/api/v1/friend-programmes/${GIVEN}/add`);
    expect(AddFriendProgrammeSchema.parse(body)).toEqual({ revision: 3 });
    expect(call("friend-programme-add", { friendProgrammeId: GIVEN })).toBeNull();
    const copy = `/me/training/programmes/${PROGRAMME}`;
    expect(done("friend-programme-add", {}, { id: PROGRAMME })).toBe(`${copy}?added=1`);
    expect(done("friend-programme-add", { newer: "1" }, { id: PROGRAMME })).toBe(
      `${copy}?updated=1`,
    );
  });

  it("puts aside, for a child's page too", () => {
    expect(call("friend-programme-not-now", { friendProgrammeId: GIVEN }).path).toBe(
      `/api/v1/friend-programmes/${GIVEN}/put-aside`,
    );
    expect(done("friend-programme-not-now", { next: `${LIST}?person=${id(9)}` })).toBe(
      `${LIST}?person=${id(9)}&answered=friend`,
    );
  });

  it("reports what is offered, or the copy", () => {
    const values = { friendProgrammeId: GIVEN, reason: "other", note: " Fel " };
    expect(ReportFriendProgrammeSchema.parse(call("friend-programme-report", values).body)).toEqual(
      { reason: "other", note: "Fel", copy: false },
    );
    expect(call("friend-programme-report", { ...values, copy: "1" }).body).toMatchObject({
      copy: true,
    });
    expect(call("friend-programme-report", { friendProgrammeId: GIVEN })).toEqual({
      invalid: "invalid_input",
      fields: { reason: "required" },
    });
  });
});

describe("closing a report", () => {
  const club = { clubId: CLUB, reportId: REPORT };

  it("asks once more about all but no action", () => {
    for (const name of ["friend-programme-report-close", "ops-friend-programme-report-close"]) {
      expect(call(name, club)).toMatchObject({ invalid: "invalid_input" });
      expect(call(name, { ...club, outcome: "programme_removed" })).toEqual({
        invalid: "sure_needed",
      });
      expect(
        CloseFriendProgrammeReportSchema.parse(call(name, { ...club, outcome: "no_action" }).body),
      ).toEqual({ outcome: "no_action" });
    }
  });

  it("goes to the club, or to the operators", () => {
    const values = { ...club, outcome: "referred", sure: "1", note: "Klart" };
    expect(call("friend-programme-report-close", values)).toEqual({
      path: `/api/v1/clubs/${CLUB}/safeguarding/friend-programmes/${REPORT}/close`,
      method: "POST",
      body: { outcome: "referred", note: "Klart" },
    });
    expect(call("ops-friend-programme-report-close", values).path).toBe(
      `/api/v1/ops/training-friends/programme-reports/${REPORT}/close`,
    );
  });
});
