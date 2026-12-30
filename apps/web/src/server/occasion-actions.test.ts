// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import type { ApiCall, InvalidForm } from "./form-action.ts";
import { OCCASION_ACTIONS } from "./occasion-actions.ts";

const CLUB = "01a2c43d-0000-7000-8000-000000000001";
const CUP = "01a2c43d-0000-7000-8000-000000000002";
const TEAM = "01a2c43d-0000-7000-8000-000000000003";
const OTHER = "01a2c43d-0000-7000-8000-000000000004";

const formOf = (values: Record<string, string | string[]>) => {
  const form = new FormData();
  for (const [key, value] of Object.entries(values))
    for (const v of [value].flat()) form.append(key, v);
  return form;
};
const call = (action: string, values: Record<string, string | string[]>) =>
  OCCASION_ACTIONS[action]!.call(formOf(values)) as (ApiCall & InvalidForm) | null;
const done = (action: string, values: Record<string, string>, result: unknown = null) =>
  OCCASION_ACTIONS[action]!.done(formOf(values), result);

describe("occasion actions", () => {
  it("makes one with the ticked teams, and opens its page", () => {
    const values = { clubId: CLUB, name: " Cupen ", lastDay: "2027-02-11" };
    expect(call("occasion-create", { ...values, memberGroupId: [TEAM, OTHER, "x"] })).toEqual({
      path: `/api/v1/clubs/${CLUB}/occasions`,
      method: "POST",
      body: { name: "Cupen", lastDay: "2027-02-11", groupIds: [TEAM, OTHER] },
    });
    expect(done("occasion-create", values, { groupId: CUP })).toBe(
      `/groups/${CUP}/occasion?created=1`,
    );
  });

  it("says which fields are missing", () => {
    expect(call("occasion-create", { clubId: CLUB })).toEqual({
      invalid: "invalid_input",
      fields: { name: "required", lastDay: "required" },
    });
    expect(call("occasion-last-day", { groupId: CUP, lastDay: "soon" })?.fields).toEqual({
      lastDay: "required",
    });
    expect(call("occasion-add-groups", { groupId: CUP })).toBeNull();
  });

  it("moves the last day, and changes nothing but the name", () => {
    expect(call("occasion-last-day", { groupId: CUP, lastDay: "2027-02-12" })).toEqual({
      path: `/api/v1/groups/${CUP}/occasion`,
      method: "PATCH",
      body: { lastDay: "2027-02-12" },
    });
    expect(call("occasion-rename", { groupId: CUP, name: "Ny", capacity: "4" })?.body).toEqual({
      name: "Ny",
    });
  });

  it("asks, takes out and takes back", () => {
    expect(call("occasion-add-groups", { groupId: CUP, memberGroupId: OTHER })?.body).toEqual({
      groupIds: [OTHER],
    });
    const team = { groupId: CUP, memberGroupId: TEAM };
    expect(call("occasion-remove-group", team)).toEqual({
      path: `/api/v1/groups/${CUP}/occasion/groups/${TEAM}`,
      method: "DELETE",
    });
    expect(done("occasion-remove-group", team)).toContain("?removed=1");
    expect(done("occasion-remove-group", { ...team, asked: "1" })).toContain("?withdrawn=1");
  });

  it("answers and leaves for the team, back on the team's page", () => {
    const values = { teamId: TEAM, occasionId: CUP };
    expect(call("occasion-answer", { ...values, answer: "yes" })).toEqual({
      path: `/api/v1/groups/${TEAM}/occasions/${CUP}`,
      method: "PUT",
      body: { answer: "yes" },
    });
    expect(call("occasion-answer", { ...values, answer: "maybe" })).toBeNull();
    expect(done("occasion-answer", { ...values, answer: "no" })).toBe(
      `/groups/${TEAM}/occasions?answered=no`,
    );
    expect(call("occasion-leave", values)?.method).toBe("DELETE");
    expect(done("occasion-leave", values)).toBe(`/groups/${TEAM}/occasions?ended=1`);
  });
});
