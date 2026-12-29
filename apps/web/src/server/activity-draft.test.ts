// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { FORM_ACTIONS } from "./actions.ts";
import { activityValuesOfDraft, queryOfDraft } from "./activity-draft.ts";

const ALVA = "0199a000-0000-7000-8000-000000000008";
const ELSA = "0199a000-0000-7000-8000-000000000003";
const GUEST = "0199a000-0000-7000-8000-000000000099";
const GROUP = "0199a000-0000-7000-8002-000000000001";
const SERIES = "0199a000-0000-7000-8014-000000000001";

const form = (fields: readonly (readonly [string, string])[]) => {
  const data = new FormData();
  for (const [name, value] of fields) data.append(name, value);
  return data;
};
const bodyOf = (action: string, fields: readonly (readonly [string, string])[]) => {
  const call = FORM_ACTIONS[action]!.call(form(fields));
  return (call && "body" in call ? call.body : call) as Record<string, unknown>;
};
const activity = [
  ["groupId", GROUP],
  ["timeZone", "Europe/Stockholm"],
  ["kind", "training"],
  ["title", "Träning"],
  ["date", "2027-01-12"],
  ["startTime", "17:00"],
  ["endTime", "18:00"],
  ["callUpCandidate", `${ALVA},${ELSA}`],
  ["callUp", ALVA],
] as const;

describe("the form of a new activity that comes back from a search", () => {
  it("has what was typed", () => {
    const draft = new Map([
      ["kind", ["match"]],
      ["title", ["Final"]],
      ["date", ["2027-01-12"]],
      ["requestKind", ["hours"]],
      ["requestHours", ["24"]],
      ["carpoolReturnMinutes", ["30"]],
    ]);
    expect(activityValuesOfDraft(draft)).toMatchObject({
      kind: "match",
      title: "Final",
      date: "2027-01-12",
      requestLead: { kind: "hours", hours: 24 },
      carpoolReturnMinutes: 30,
    });
    expect(queryOfDraft(draft)).toMatchObject({ title: "Final", requestHours: "24" });
  });
});

describe("who is called up (ADR 0101)", () => {
  it("a new activity names those left out, the guests ticked, and only-those-picked", () => {
    expect(bodyOf("create-activity", activity)).toMatchObject({ notCalledUp: [ELSA] });
    expect(bodyOf("create-activity", activity)).not.toHaveProperty("alsoCalledUp");
    expect(
      bodyOf("create-activity", [...activity, ["alsoCallUp", GUEST], ["callUpMode", "picked"]]),
    ).toMatchObject({ notCalledUp: [ELSA], alsoCalledUp: [GUEST], followsGroups: false });
  });

  it("a series' page changes the standing call-up, all of it or one person", () => {
    expect(
      bodyOf("set-series-invitees", [
        ["seriesId", SERIES],
        ["invite", ALVA],
        ["callUpMode", "follows"],
      ]),
    ).toEqual({ inviteesOnly: true, followsGroups: true, personIds: [ALVA] });
    expect(
      FORM_ACTIONS["set-series-invitee"]!.call(
        form([
          ["seriesId", SERIES],
          ["personId", GUEST],
          ["calledUp", "true"],
        ]),
      ),
    ).toMatchObject({
      path: `/api/v1/activity-series/${SERIES}/invitees/${GUEST}`,
      body: { calledUp: true },
    });
  });
});
