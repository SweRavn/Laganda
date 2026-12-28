// SPDX-License-Identifier: AGPL-3.0-only
import { changeBox } from "@laganda/shared/masks";
import { describe, expect, it } from "vitest";

import type { ApiCall } from "./form-action.ts";
import { pictureAnswers, PUBLIC_POST_ACTIONS } from "./public-post-actions.ts";

const id = (n: number) => `01900000-0000-7000-8000-00000000000${n}`;
const [post, group, picture, person, match] = [id(1), id(2), id(3), id(4), id(5)];
const form = (entries: [string, string][]) => {
  const f = new FormData();
  for (const [k, v] of entries) f.append(k, v);
  return f;
};
const call = (name: string, entries: [string, string][]) =>
  PUBLIC_POST_ACTIONS[name]!.call(form([["postId", post], ...entries]));

describe("writing a post", () => {
  const written: [string, string][] = [
    ["groupId", group],
    ["kind", "blog"],
    ["title", " Vi vann "],
    ["body", "@Alva Berg var bäst"],
    [`m.${person}`, "Alva Berg"],
  ];

  it("keeps people as their IDs, never their names", () => {
    expect(call("public-post-save", written)).toEqual({
      path: `/api/v1/groups/${group}/public-posts/${post}`,
      method: "PUT",
      body: {
        kind: "blog",
        title: "Vi vann",
        body: `@{${person}} var bäst`,
        activityId: null,
        announcementId: null,
      },
    });
  });

  it("saves what stands in the fields before it is sent in", () => {
    const calls = call("public-post-save", [...written, ["send", "true"]]);
    expect(calls).toMatchObject([
      { method: "PUT" },
      { method: "POST", path: `/api/v1/public-posts/${post}/submit` },
    ]);
  });

  it("says which text and pictures somebody had read", () => {
    const seen: [string, string][] = [
      ["seenPicture", `${picture}:3`],
      ["seenPicture", "x:1"],
      ["seenPicture", picture],
    ];
    expect(call("public-post-approve", [["revision", "7"], ...seen])).toMatchObject({
      body: { revision: 7, pictures: [{ id: picture, revision: 3 }], confirmedPictureIds: [] },
    });
    // Sent in after it is saved: the text is the one the save answered with.
    const calls = call("public-post-save", [...written, ["send", "true"], ...seen]);
    const submit = (calls as ApiCall[])[1]!;
    expect(submit.bodyFrom!({ revision: 8 })).toEqual({
      revision: 8,
      pictures: [{ id: picture, revision: 3 }],
    });
    expect(
      call("public-picture-review", [
        ["pictureId", picture],
        ["show", "true"],
        ["revision", "4"],
      ]),
    ).toMatchObject({ body: { show: true, revision: 4 } });
  });

  it("asks for the match of a report, and a report has it", () => {
    const report: [string, string][] = [
      ["groupId", group],
      ["kind", "match_report"],
      ["title", "x"],
      ["body", "y"],
    ];
    expect(call("public-post-save", report)).toMatchObject({ invalid: "match_report_match" });
    expect(call("public-post-save", [...report, ["activityId", match]])).toMatchObject({
      body: { activityId: match },
    });
  });

  it("sends a post back only with a word about what to change", () => {
    expect(call("public-post-return", [["message", "  "]])).toMatchObject({
      invalid: "invalid_input",
    });
  });
});

describe("a picture's answers", () => {
  const answers: [string, string][] = [
    ["pictureId", picture],
    ["alt", "Laget jublar"],
    ["recognisable", "picked"],
    ["personId", person],
  ];

  it("add hidden faces to those there are, and take none away", () => {
    const [old, fresh] = [
      { x: 0, y: 0, width: 0.1, height: 0.1 },
      { x: 0.5, y: 0.5, width: 0.2, height: 0.2 },
    ];
    const sent = call("public-picture-answers", [
      ...answers,
      ["masks", JSON.stringify([old])],
      ["newMasks", JSON.stringify([fresh])],
    ]);
    expect(sent).toMatchObject({ body: { masks: [old, fresh], personIds: [person] } });
  });

  it("are refused with masks nobody can read, rather than sent without them", () => {
    expect(pictureAnswers(form([...answers, ["masks", "[{"]]))).toBeNull();
    expect(
      pictureAnswers(form([...answers, ["masks", '[{"x":2,"y":0,"width":1,"height":1}]']])),
    ).toBeNull();
  });

  it("name nobody when the answer is not somebody in the team", () => {
    const other = answers.map(([k, v]): [string, string] => [
      k,
      k === "recognisable" ? "others" : v,
    ]);
    expect(pictureAnswers(form(other))).toMatchObject({ recognisable: "others", personIds: [] });
    // No answer is no answer: the API asks for one.
    expect(pictureAnswers(form([["alt", "x"]]))).toMatchObject({ recognisable: null });
  });
});

describe("a box over a face", () => {
  const box = { x: 0.4, y: 0.4, width: 0.2, height: 0.2 };
  it("moves and changes size, and never leaves the picture", () => {
    expect(changeBox(box, -1, 1, false)).toEqual({ x: 0, y: 0.8, width: 0.2, height: 0.2 });
    expect(changeBox(box, 1, -1, true)).toEqual({ x: 0.4, y: 0.4, width: 0.6, height: 0.03 });
  });
});

describe("the blog inside the club (P3.29)", () => {
  it("sends who is to read it, and nothing where the page gave no choice", () => {
    const written: [string, string][] = [
      ["groupId", group],
      ["kind", "blog"],
      ["title", "x"],
      ["body", "y"],
    ];
    expect(call("public-post-save", [...written, ["reach", "group"]])).toMatchObject({
      body: { reach: "group" },
    });
    for (const more of [[], [["reach", "everybody"]]] as [string, string][][]) {
      const { body } = call("public-post-save", [...written, ...more]) as ApiCall;
      // Left out of the JSON: the API then keeps the one it has.
      expect(JSON.parse(JSON.stringify(body))).not.toHaveProperty("reach");
    }
  });

  it("changes who reads it only when that is confirmed, with what was on the page", () => {
    const wider: [string, string][] = [
      ["reach", "club"],
      ["revision", "3"],
      ["seenPicture", `${picture}:2`],
    ];
    expect(call("post-reach", wider)).toMatchObject({ invalid: "invalid_input" });
    expect(call("post-reach", [...wider, ["confirm", "true"]])).toEqual({
      path: `/api/v1/posts/${post}/reach`,
      method: "PUT",
      body: { reach: "club", revision: 3, pictures: [{ id: picture, revision: 2 }] },
    });
    expect(call("post-reach", [["confirm", "true"]])).toBeNull();
  });

  it("reports the text or a picture, and saves a switch with one tap", () => {
    expect(
      call("post-report", [
        ["reason", "other"],
        ["pictureId", ""],
      ]),
    ).toMatchObject({
      path: `/api/v1/posts/${post}/reports`,
      body: { reason: "other", pictureId: null, message: null },
    });
    expect(
      call("post-notices", [
        ["groupId", group],
        ["on", "true"],
      ]),
    ).toMatchObject({
      path: `/api/v1/groups/${group}/posts/notices`,
      body: { notify: true },
    });
    expect(
      call("post-members", [
        ["groupId", group],
        ["on", "false"],
      ]),
    ).toMatchObject({
      body: { memberPosts: false },
    });
  });
});
