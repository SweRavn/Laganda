// SPDX-License-Identifier: AGPL-3.0-only
// The forms of the forums on any subject (P3.42 part C1): nothing is sent
// without real IDs, why somebody is taken away is never in an address, and
// whoever leaves a forum lands where they may be.
import { describe, expect, it } from "vitest";

import { FORUMS_ACTIONS } from "./forums-actions.ts";

const FORUM = "0199a000-0000-7000-8001-000000000001";
const CLUB = "0199a000-0000-7000-8004-000000000001";
const PERSON = "0199a000-0000-7000-8000-000000000001";
const ROW = "0199a000-0000-7000-8007-000000000001";
const BACK = `/forums/${FORUM}/moderate/members?cursor=${ROW}`;
const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.append(name, value);
  return data;
};
const action = (name: string) => FORUMS_ACTIONS[name]!;
const ABOUT = { name: " Cuper ", description: "Vi delar tips", activity: "", district: "" };

describe("starting a forum", () => {
  it("sends what is chosen, and nothing for what is left empty", () => {
    const start = action("forums-start");
    const sent = { ...ABOUT, clubId: CLUB, entry: "approval", moderatorPersonId: "" };
    const body = {
      name: "Cuper",
      description: "Vi delar tips",
      activity: null,
      district: null,
      entry: "approval",
    };
    const path = `/api/v1/clubs/${CLUB}/forums`;
    expect(start.call(form(sent))).toEqual({ path, method: "POST", body });
    expect(start.call(form({ ...sent, moderatorPersonId: PERSON }))).toEqual({
      path,
      method: "POST",
      body: { ...body, moderatorPersonId: PERSON },
    });
    expect(start.call(form({ ...sent, entry: "everyone" }))).toBeNull();
    expect(start.done(form(sent), { id: FORUM })).toBe(`/forums/${FORUM}?done=started`);
    expect(start.done(form(sent), { id: "../x" })).toBe("/forums?done=started");
  });
});

describe("being in a forum", () => {
  it("says whether one is in it or has asked", () => {
    const join = action("forums-join");
    const sent = form({ forumId: FORUM, clubId: CLUB });
    expect(join.call(sent)).toEqual({
      path: `/api/v1/forums/${FORUM}/membership`,
      method: "PUT",
      body: { clubId: CLUB },
    });
    expect(join.done(sent, { result: "member" })).toBe(`/forums/${FORUM}?done=joined`);
    expect(join.done(sent, { result: "asked" })).toBe(`/forums/${FORUM}?done=requested`);
  });

  it("goes back to the list when the forum may not be there any more", () => {
    const sent = form({ forumId: FORUM, back: `/forums/${FORUM}` });
    expect(action("forums-leave").done(sent, null)).toBe("/forums?done=left");
    expect(action("forums-delete").done(sent, null)).toBe("/forums?done=forumDeleted");
    const answer = action("forums-answer-naming");
    expect(answer.done(form({ forumId: FORUM, accept: "0" }), null)).toBe("/forums?done=saidNo");
    expect(answer.done(form({ forumId: FORUM, accept: "1" }), null)).toBe(
      `/forums/${FORUM}?done=moderating`,
    );
    expect(answer.call(form({ forumId: FORUM, accept: "0" }))).toMatchObject({
      body: { accept: false },
    });
    expect(answer.call(form({ forumId: FORUM }))).toBeNull();
  });
});

describe("the chat for a forum's members", () => {
  const chat = `/forums/${FORUM}/chat`;

  it("is joined, left, read and turned on and off, and nothing by accident", () => {
    const sent = form({ forumId: FORUM, back: chat });
    expect(action("forums-chat-join").call(sent)).toEqual({
      path: `/api/v1/forums/${FORUM}/chat/membership`,
      method: "PUT",
    });
    expect(action("forums-chat-join").done(sent, null)).toBe(`${chat}?done=chatJoined`);
    // The forum is still there: one leaves the chat only.
    expect(action("forums-chat-leave").done(sent, null)).toBe(`/forums/${FORUM}?done=chatLeft`);
    expect(action("forums-chat-read").call(form({ forumId: FORUM, messageId: ROW }))).toEqual({
      path: `/api/v1/forums/${FORUM}/chat/read`,
      method: "PUT",
      body: { messageId: ROW },
    });
    for (const name of ["forums-chat-turn", "forums-chat-notices"]) {
      expect(action(name).call(form({ forumId: FORUM, on: "1" })), name).toMatchObject({
        body: { on: true },
      });
      expect(action(name).call(form({ forumId: FORUM, on: "0" })), name).toMatchObject({
        body: { on: false },
      });
      expect(action(name).call(form({ forumId: FORUM })), name).toBeNull();
    }
  });

  it("calls a hidden message a message", () => {
    const hide = action("forums-hide");
    const sent = { forumId: FORUM, postId: ROW, ground: "spam", reason: "x", back: BACK };
    expect(hide.done(form(sent), null)).toBe(`${BACK}&done=postHidden`);
    expect(hide.done(form({ ...sent, chat: "1" }), null)).toBe(`${BACK}&done=messageHidden`);
  });
});

describe("looking after a forum", () => {
  it("stays on the page, and keeps what was written out of the address", () => {
    const takeAway = action("forums-take-away");
    const sent = form({
      forumId: FORUM,
      memberId: ROW,
      ground: "person",
      reason: "Hemligt",
      back: BACK,
    });
    expect(takeAway.call(sent)).toEqual({
      path: `/api/v1/forums/${FORUM}/members/${ROW}/take-away`,
      method: "POST",
      body: { ground: "person", reason: "Hemligt" },
    });
    expect(takeAway.done(sent, null)).toBe(`${BACK}&done=takenAway`);
  });

  it("changes the way in alone, and never by accident", () => {
    const entry = action("forums-entry");
    expect(entry.call(form({ forumId: FORUM, entry: "invitation" }))).toMatchObject({
      body: { entry: "invitation" },
    });
    expect(entry.call(form({ forumId: FORUM }))).toBeNull();
  });

  it("asks a member or somebody in a club to moderate", () => {
    const ask = action("forums-ask-moderator");
    expect(ask.call(form({ forumId: FORUM, memberId: ROW }))).toMatchObject({
      body: { memberId: ROW },
    });
    expect(ask.call(form({ forumId: FORUM, clubId: CLUB, personId: PERSON }))).toMatchObject({
      body: { clubId: CLUB, personId: PERSON },
    });
    expect(ask.call(form({ forumId: FORUM, clubId: CLUB }))).toBeNull();
  });

  it("sends nothing without real IDs, and goes nowhere else", () => {
    for (const [name, one] of Object.entries(FORUMS_ACTIONS)) {
      expect(one.call(form({})), name).toBeNull();
      expect(one.done(form({ back: "https://example.org/" }), null), name).toMatch(/^\/forums/);
    }
  });
});
