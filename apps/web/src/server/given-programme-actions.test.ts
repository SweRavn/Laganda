// SPDX-License-Identifier: AGPL-3.0-only
import {
  AddGivenProgrammeSchema,
  CloseGivenProgrammeReportSchema,
  GivePersonProgrammeSchema,
  GiveProgrammeSchema,
  ReportGivenProgrammeSchema,
  UpdateGivenProgrammeSchema,
} from "@laganda/shared";
import { describe, expect, it } from "vitest";

import type { ApiCall, InvalidForm } from "./form-action.ts";
import { GIVEN_PROGRAMME_ACTIONS } from "./given-programme-actions.ts";

const id = (n: number) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const [CLUB, GROUP, PROGRAMME, PERSON, CLIENT] = [id(1), id(2), id(3), id(4), id(5)];
const formOf = (values: Record<string, string>) => {
  const form = new FormData();
  for (const [name, value] of Object.entries(values)) form.append(name, value);
  return form;
};
const call = (action: string, values: Record<string, string>) =>
  GIVEN_PROGRAMME_ACTIONS[action]!.call(formOf(values)) as (ApiCall & InvalidForm) | null;
const done = (action: string, values: Record<string, string>, result: unknown = null) =>
  GIVEN_PROGRAMME_ACTIONS[action]!.done(formOf(values), result);

const WRITTEN = { title: "Hemma", "s.0.id": id(9), "s.0.title": "Ben", "s.0.form": "run" };

describe("a leader's programme", () => {
  it("is given to the group, or to the one that was chosen", () => {
    const form = { ...WRITTEN, clientId: CLIENT, groupId: GROUP };
    const group = call("given-programme-give", form)!;
    expect(group.path).toBe(`/api/v1/groups/${GROUP}/given-programmes`);
    expect(GiveProgrammeSchema.parse(group.body).content.title).toBe("Hemma");

    const one = call("given-programme-give", { ...form, to: "one", personId: PERSON })!;
    expect(one.path).toBe(`/api/v1/groups/${GROUP}/person-programmes`);
    expect(GivePersonProgrammeSchema.parse(one.body).personId).toBe(PERSON);
  });

  it("is never given to the whole group when nobody was chosen", () => {
    const form = { ...WRITTEN, clientId: CLIENT, groupId: GROUP, to: "one", personId: "" };
    expect(call("given-programme-give", form)).toEqual({
      invalid: "invalid_input",
      fields: { personId: "required" },
    });
    expect(call("given-programme-give", { ...form, title: "" })!.fields).toEqual({
      personId: "required",
      title: "required",
    });
  });

  it("is saved over another's change only by the button that says so", () => {
    const form = { ...WRITTEN, programmeId: PROGRAMME, revision: "2" };
    const saved = call("given-programme-save", form)!;
    expect(saved).toMatchObject({ method: "PUT", path: `/api/v1/given-programmes/${PROGRAMME}` });
    expect(UpdateGivenProgrammeSchema.parse(saved.body).revision).toBe(2);
    expect(call("given-programme-save", { ...form, replace: "4" })!.body).toMatchObject({
      revision: 4,
    });
    expect(done("given-programme-save", form, { groupId: GROUP })).toBe(
      `/groups/${GROUP}/given-programmes/${PROGRAMME}?saved=1`,
    );
  });
});

describe("whoever gets it", () => {
  const form = { programmeId: PROGRAMME, personId: PERSON, revision: "3" };

  it("adds a group's as it was read", () => {
    const added = call("given-programme-add", form)!;
    expect(added.path).toBe(`/api/v1/given-programmes/${PROGRAMME}/add`);
    expect(AddGivenProgrammeSchema.parse(added.body)).toEqual({ personId: PERSON, revision: 3 });
    expect(done("given-programme-add", form, { id: id(8) })).toBe(
      `/me/training/programmes/${id(8)}?added=1`,
    );
  });

  it("adds one for them alone only with a yes to the text", () => {
    const one = { ...form, textVersion: "1" };
    expect(call("given-programme-add", one)).toEqual({ invalid: "consent_needed" });
    expect(call("given-programme-add", { ...one, yes: "1" })!.body).toEqual({
      personId: PERSON,
      revision: 3,
      textVersion: 1,
    });
  });

  it("puts it aside, and is sent nowhere else than on this site", () => {
    expect(call("given-programme-not-now", form)!.path).toBe(
      `/api/v1/given-programmes/${PROGRAMME}/put-aside?personId=${PERSON}`,
    );
    expect(done("given-programme-not-now", { next: `/me/training?person=${PERSON}` })).toBe(
      `/me/training?person=${PERSON}&answered=1`,
    );
    expect(done("given-programme-not-now", { next: "https://example.com/" })).toBe(
      "/me/training?answered=1",
    );
  });

  it("reports the leader's, or the copy when that is gone, with a reason", () => {
    const why = { reason: "shows_person", note: " Jag syns " };
    const leaders = call("given-programme-report", { programmeId: PROGRAMME, ...why })!;
    expect(leaders.path).toBe(`/api/v1/given-programmes/${PROGRAMME}/report`);
    expect(ReportGivenProgrammeSchema.parse(leaders.body).note).toBe("Jag syns");
    expect(call("given-programme-report", { copyId: id(8), ...why })!.path).toBe(
      `/api/v1/me/training-programmes/${id(8)}/report`,
    );
    expect(call("given-programme-report", { copyId: id(8) })!.fields).toEqual({
      reason: "required",
    });
  });
});

describe("the club", () => {
  it("turns programmes to one person on without touching the sharing of workouts", () => {
    const form = { clubId: CLUB, on: "true", withoutAssessment: "Nästa vecka" };
    expect(call("person-programmes-on", form)!.body).toEqual({
      personProgrammesOn: true,
      withoutAssessment: { reason: "Nästa vecka" },
    });
  });

  it("asks once more before anything is taken away", () => {
    const form = { clubId: CLUB, reportId: id(7) };
    for (const outcome of ["media_removed", "programme_removed", "referred"]) {
      expect(call("given-report-close", { ...form, outcome })).toEqual({ invalid: "sure_needed" });
      const sure = call("given-report-close", { ...form, outcome, sure: "1" })!;
      expect(CloseGivenProgrammeReportSchema.parse(sure.body).outcome).toBe(outcome);
    }
    expect(call("given-report-close", { ...form, outcome: "no_action" })!.body).toEqual({
      outcome: "no_action",
    });
    expect(call("given-report-close", form)!.fields).toEqual({ outcome: "required" });
  });
});
