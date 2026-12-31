// SPDX-License-Identifier: AGPL-3.0-only
// The forum's forms (P3.42 part B): only the pictures the text shows are
// sent, nothing that was written ends up in an address, and nothing is sent
// without real IDs.
import { FORUM_RULES_VERSION } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { FORUM_ACTIONS, OPS_FORUM_ACTIONS } from "./forum-actions.ts";

const FORUM = "0199a000-0000-7000-8001-000000000001";
const THREAD = "0199a000-0000-7000-8002-000000000001";
const POST = "0199a000-0000-7000-8003-000000000001";
const CLUB = "0199a000-0000-7000-8004-000000000001";
const CLIENT = "0199a000-0000-4000-8005-000000000001";
const PICTURE = "0199a000-0000-7000-8006-000000000001";
const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.append(name, value);
  return data;
};
const ASKED = {
  forumId: FORUM,
  clientId: CLIENT,
  clubId: CLUB,
  kind: "question",
  title: "Hemlig rubrik",
  body: `Så här:\n\n![Knappen](picture:${PICTURE})`,
};

describe("writing in the forum", () => {
  it("sends the text with the pictures it shows, and the rules when they are accepted", () => {
    const ask = FORUM_ACTIONS["forum-ask"]!;
    expect(ask.call(form(ASKED))).toEqual({
      path: `/api/v1/forums/${FORUM}/threads`,
      method: "POST",
      body: {
        clientId: CLIENT,
        clubId: CLUB,
        kind: "question",
        title: ASKED.title,
        body: ASKED.body,
        pictures: [{ id: PICTURE, alt: "Knappen" }],
      },
    });
    expect(ask.call(form({ ...ASKED, acceptRules: "1" }))).toMatchObject({
      body: { acceptRules: FORUM_RULES_VERSION },
    });
    expect(ask.done(form(ASKED), { id: POST, threadId: THREAD })).toBe(
      `/forum/${THREAD}?done=asked`,
    );
    expect(ask.done(form({ ...ASKED, kind: "conversation" }), { threadId: THREAD })).toBe(
      `/forum/${THREAD}?done=written`,
    );
    expect(ask.done(form(ASKED), { threadId: "../x" })).toBe("/forum?done=asked");
  });

  it("sends nothing without real IDs", () => {
    for (const field of ["forumId", "clientId", "clubId"]) {
      expect(FORUM_ACTIONS["forum-ask"]!.call(form({ ...ASKED, [field]: "x" })), field).toBeNull();
    }
    for (const [name, action] of Object.entries({ ...FORUM_ACTIONS, ...OPS_FORUM_ACTIONS })) {
      if (name !== "ops-forum-reach") expect(action.call(form({})), name).toBeNull();
    }
  });

  it("keeps the reader on the page of answers they were on", () => {
    const back = `/forum/${THREAD}?cursor=${POST}`;
    const values = { threadId: THREAD, postId: POST, back };
    expect(FORUM_ACTIONS["forum-helped"]!.done(form(values), null)).toBe(back);
    expect(FORUM_ACTIONS["forum-report"]!.done(form(values), null)).toBe(`${back}&done=reported`);
    expect(
      FORUM_ACTIONS["forum-report"]!.done(form({ ...values, back: "https://x.example/" }), null),
    ).toBe(`/forum/${THREAD}?done=reported`);
  });

  it("reports with one tap, for one of the grounds", () => {
    const report = FORUM_ACTIONS["forum-report"]!;
    expect(report.call(form({ postId: POST, ground: "child" }))).toEqual({
      path: `/api/v1/forum-posts/${POST}/reports`,
      method: "POST",
      body: { ground: "child", body: null },
    });
    expect(report.call(form({ postId: POST, ground: "dull" }))).toBeNull();
  });
});

describe("a message in a forum's chat", () => {
  it("is text: what looks like a picture is not one", () => {
    const text = `![x](picture:${PICTURE})`;
    const change = FORUM_ACTIONS["forum-post-update"]!;
    expect(change.call(form({ postId: POST, chat: "1", body: text }))).toMatchObject({
      body: { body: text, pictures: [] },
    });
    const send = FORUM_ACTIONS["forum-chat-send"]!;
    const values = { forumId: FORUM, clientId: CLIENT, body: ` ${text} ` };
    expect(send.call(form(values))).toEqual({
      path: `/api/v1/forums/${FORUM}/chat/messages`,
      method: "POST",
      body: { clientId: CLIENT, body: text },
    });
    expect(send.call(form({ ...values, acceptRules: "1" }))).toMatchObject({
      body: { acceptRules: FORUM_RULES_VERSION },
    });
    expect(send.done(form(values), null)).toBe(`/forums/${FORUM}/chat`);
  });

  it("is changed and taken back where the reader was", () => {
    const own = { postId: POST, chat: "1" };
    const change = FORUM_ACTIONS["forum-post-update"]!;
    expect(change.done(form({ ...own, chatForumId: FORUM }), null)).toBe(
      `/forums/${FORUM}/chat?done=messageChanged`,
    );
    expect(change.done(form(own), null)).toBe("/forum/mine?done=messageChanged");
    const remove = FORUM_ACTIONS["forum-post-delete"]!;
    const back = `/forums/${FORUM}/chat?cursor=${POST}`;
    expect(remove.done(form({ ...own, back }), null)).toBe(`${back}&done=messageDeleted`);
    expect(remove.done(form({ postId: POST, back }), null)).toBe("/forum/mine?done=deleted");
  });
});

describe("moderating", () => {
  it("shuts out for the days that were chosen, or until further notice", () => {
    const shut = OPS_FORUM_ACTIONS["ops-forum-shut-out"]!;
    const why = { postId: POST, ground: "spam", reason: "Reklam" };
    expect(shut.call(form({ ...why, days: "30" }))).toMatchObject({ body: { days: 30 } });
    expect(shut.call(form({ ...why, days: "0" }))).toMatchObject({ body: { days: null } });
  });

  it("writes news with a heading, and an answer without one", () => {
    const write = OPS_FORUM_ACTIONS["ops-forum-write"]!;
    const values = { clientId: CLIENT, title: "Nytt", body: "Text" };
    expect(write.call(form(values))).toMatchObject({
      body: { clientId: CLIENT, title: "Nytt", body: "Text", pictures: [] },
    });
    const answer = write.call(form({ ...values, threadId: THREAD })) as { body: object };
    expect(answer.body).toEqual({ clientId: CLIENT, threadId: THREAD, body: "Text", pictures: [] });
  });
});
