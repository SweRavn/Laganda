// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { DATA_PROTECTION_ACTIONS } from "./data-protection-actions.ts";
import { PUBLIC_SITE_ACTIONS } from "./public-site-actions.ts";

const clubId = "01900000-0000-7000-8000-000000000001";
const breachId = "01900000-0000-7000-8000-000000000002";
const form = (fields: [string, string][]) => {
  const f = new FormData();
  f.append("clubId", clubId);
  for (const [k, v] of fields) f.append(k, v);
  return f;
};
const call = (name: string, fields: [string, string][]) =>
  DATA_PROTECTION_ACTIONS[name]!.call(form(fields));

describe("assessments", () => {
  it("advice against needs the reason, and an unknown function is nothing", () => {
    const at: [string, string] = ["writtenAt", "2027-01-01T10:00:00Z"];
    const fn: [string, string] = ["function", "public_page"];
    expect(call("privacy-assessment-advise", [fn, at, ["advice", "advise_against"]])).toEqual({
      invalid: "invalid_input",
      fields: { text: "required" },
    });
    expect(call("privacy-assessment-advise", [fn, at, ["advice", "go_ahead"]])).toMatchObject({
      path: `/api/v1/clubs/${clubId}/privacy/assessments/public_page/advice`,
      body: { advice: "go_ahead", text: null },
    });
    expect(
      call("privacy-assessment-decide", [["function", "x"], at, ["decision", "on"]]),
    ).toBeNull();
  });

  it("the reason to go on without one is sent only when written, and never to turn off", () => {
    const turn = (fields: [string, string][]) =>
      PUBLIC_SITE_ACTIONS["public-site-turn"]!.call(form(fields));
    expect(turn([["on", "true"]])).toMatchObject({ body: {} });
    const reason: [string, string] = ["withoutAssessment", " The cup is tomorrow "];
    expect(turn([["on", "true"], reason])).toMatchObject({
      body: { withoutAssessment: { reason: "The cup is tomorrow" } },
    });
    expect(turn([["on", "false"], reason])).not.toHaveProperty("body");
  });
});

describe("personal data breaches", () => {
  it("times are the club's", () => {
    const body = { what: "A list", knownAt: "2027-01-05T07:30:00.000Z" };
    const what: [string, string] = ["what", "A list"];
    const zone: [string, string] = ["timeZone", "Europe/Stockholm"];
    expect(
      call("privacy-breach-record", [what, zone, ["knownAt", "2027-01-05T08:30"]]),
    ).toMatchObject({ body });
    expect(call("privacy-breach-record", [what, zone])).toMatchObject({
      fields: { knownAt: "invalid_date" },
    });
  });

  it("a time is sent with what was told, not with what was not", () => {
    const at: [string, string][] = [
      ["breachId", breachId],
      ["timeZone", "Europe/Stockholm"],
      ["at", "2027-01-05T08:30"],
      ["who", "authority"],
    ];
    expect(call("privacy-breach-tell", [...at, ["status", "told"]])).toMatchObject({
      body: { at: "2027-01-05T07:30:00.000Z", reason: null },
    });
    expect(
      call("privacy-breach-tell", [...at, ["status", "not_needed"], ["reason", "Low risk"]]),
    ).toMatchObject({ body: { who: "authority", status: "not_needed", reason: "Low risk" } });
  });
});
