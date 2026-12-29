// SPDX-License-Identifier: AGPL-3.0-only
import { ProgrammeContentSchema } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { programmeOf, TRAINING_PROGRAMME_ACTIONS } from "./training-programme-actions.ts";

const id = (n: number) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const formOf = (values: Record<string, string | string[]>) => {
  const form = new FormData();
  for (const [name, value] of Object.entries(values))
    for (const one of [value].flat()) form.append(name, one);
  return form;
};
const GYM = {
  title: "Efter knäet",
  text: "",
  "s.3.id": id(1),
  "s.3.title": "Ben",
  "s.3.form": "gym",
  "s.3.week": "2",
  "s.3.weekday": "",
  "s.3.ex.0.id": id(2),
  "s.3.ex.0.name": "Knäböj",
  "s.3.ex.0.g.0.count": "3",
  "s.3.ex.0.g.0.reps": "10",
  "s.3.ex.0.g.0.weight": "22,5",
};
const contentOf = (values: Record<string, string | string[]>) => {
  const read = programmeOf(formOf(values));
  if ("invalid" in read) throw new Error(JSON.stringify(read.fields));
  return ProgrammeContentSchema.parse(read.content);
};
const wrongIn = (values: Record<string, string | string[]>) => {
  const read = programmeOf(formOf(values));
  return "invalid" in read ? read.fields : null;
};

describe("a training programme's form", () => {
  it("is the programme: a row of sets is every set, empty rows are not there", () => {
    const content = contentOf({
      ...GYM,
      "s.3.ex.0.g.1.count": "",
      "s.3.ex.0.g.1.seconds": "45",
      "s.3.ex.0.g.2.reps": "",
      "s.3.ex.0.text": "Långsamt\r\nned",
      "s.3.ex.0.media": [id(8), "not an id"],
      [`s.3.ex.0.alt.${id(8)}`]: "Fötterna brett",
      "s.3.ex.0.link.0.url": "https://film.example/a",
      "s.3.ex.0.link.0.caption": "",
      "s.3.ex.0.link.1.url": "",
      "s.3.ex.1.name": "",
      "s.4.title": "",
      "s.4.form": "gym",
    });
    expect(content.sessions).toHaveLength(1);
    const [session] = content.sessions;
    expect(session).toMatchObject({ id: id(1), title: "Ben", week: 2, weekday: null });
    expect(session!.exercises).toHaveLength(1);
    const set = { reps: 10, weightG: 22_500, seconds: null, distanceM: null };
    expect(session!.exercises[0]).toEqual({
      id: id(2),
      name: "Knäböj",
      library: null,
      text: "Långsamt\nned",
      sets: [set, set, set, { reps: null, weightG: null, seconds: 45, distanceM: null }],
      media: [{ mediaId: id(8), alt: "Fötterna brett" }],
      links: [{ url: "https://film.example/a", caption: null }],
    });
  });

  it("keeps the order in which the rows stand, whatever their numbers", () => {
    const content = contentOf({
      ...GYM,
      "s.1.title": "Rygg",
      "s.1.form": "gym",
      "s.3.ex.7.name": "Utfall",
      "s.3.ex.5.name": "Tåhävning",
    });
    expect(content.sessions.map((s) => s.title)).toEqual(["Ben", "Rygg"]);
    expect(content.sessions[0]!.exercises.map((e) => e.name)).toEqual([
      "Knäböj",
      "Utfall",
      "Tåhävning",
    ]);
  });

  it("leaves out what is taken away without JavaScript, and a run's exercises", () => {
    expect(contentOf({ ...GYM, "s.3.remove": "1" }).sessions).toEqual([]);
    expect(contentOf({ ...GYM, "s.3.ex.0.remove": "1" }).sessions[0]!.exercises).toEqual([]);
    const run = contentOf({ ...GYM, "s.3.form": "run", "s.3.ex.0.g.0.reps": "många" });
    expect(run.sessions[0]).toMatchObject({ form: "run", exercises: [] });
  });

  it("says what is wrong by its field", () => {
    expect(
      wrongIn({
        ...GYM,
        title: " ",
        "s.3.title": "",
        "s.3.ex.0.g.0.reps": "tio",
        "s.3.ex.0.link.0.url": "http://film.example",
        "s.3.ex.1.name": "",
        "s.3.ex.1.text": "Så här",
        "s.3.ex.2.name": "Plankan",
        "s.3.ex.2.g.0.count": "3",
        "s.3.ex.3.name": "För många",
        "s.3.ex.3.g.0.count": "30",
        "s.3.ex.3.g.0.reps": "1",
        "s.3.ex.3.g.1.reps": "1",
      }),
    ).toEqual({
      title: "required",
      "s.3.title": "required",
      "s.3.ex.0.g.0.reps": "invalid",
      "s.3.ex.0.link.0.url": "invalid_format",
      "s.3.ex.1.name": "required",
      "s.3.ex.2.g.0.reps": "required",
      "s.3.ex.3.g.1.count": "too_big",
    });
  });
});

describe("its actions", () => {
  const { "training-programme-add": add, "training-programme-save": save } =
    TRAINING_PROGRAMME_ACTIONS;
  it("add it once, for whoever it is for, and open it", () => {
    const form = formOf({ ...GYM, clientId: id(5), personId: id(6) });
    expect(add!.call(form)).toMatchObject({
      path: "/api/v1/me/training-programmes",
      method: "POST",
      body: { clientId: id(5), personId: id(6), content: { title: "Efter knäet" } },
    });
    expect(add!.call(formOf(GYM))).toBeNull();
    expect(add!.done(form, { id: id(9) })).toBe(`/me/training/programmes/${id(9)}?saved=1`);
  });

  it("save it as changed from what was opened, or over what is there when that is asked", () => {
    const opened = { ...GYM, programmeId: id(9), revision: "4" };
    expect(save!.call(formOf(opened))).toMatchObject({
      path: `/api/v1/me/training-programmes/${id(9)}`,
      method: "PUT",
      body: { revision: 4 },
    });
    expect(save!.call(formOf({ ...opened, replace: "6" }))).toMatchObject({
      body: { revision: 6 },
    });
    expect(save!.call(formOf({ ...opened, revision: "x" }))).toBeNull();
  });
});
