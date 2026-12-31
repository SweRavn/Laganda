// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import {
  type FriendShareFacts,
  type FriendshipFacts,
  friendshipKind,
  shownToFriends,
} from "./training-friends.ts";

const facts = (more: Partial<FriendshipFacts> = {}): FriendshipFacts => ({
  ages: [30, 40],
  protectedIdentity: false,
  byCode: false,
  teamInCommon: true,
  bothAgreed: true,
  ...more,
});

describe("friendshipKind", () => {
  it("is never between somebody under 18 and an adult, whichever is which and however made", () => {
    for (let child = 0; child < 18; child++) {
      for (const adult of [18, 19, 40, 90]) {
        for (const byCode of [false, true]) {
          expect(friendshipKind(facts({ ages: [child, adult], byCode }))).toBeNull();
          expect(friendshipKind(facts({ ages: [adult, child], byCode }))).toBeNull();
        }
      }
    }
  });
  it("is from 13, and under 18 only within a team in common, also with a code", () => {
    expect(friendshipKind(facts({ ages: [12, 13] }))).toBeNull();
    expect(friendshipKind(facts({ ages: [13, 17] }))).toBe("young");
    expect(friendshipKind(facts({ ages: [13, 17], teamInCommon: false }))).toBeNull();
    expect(friendshipKind(facts({ ages: [13, 17], teamInCommon: false, byCode: true }))).toBeNull();
    expect(friendshipKind(facts({ ages: [18, 18], teamInCommon: false }))).toBe("adult");
  });
  it("needs both birth dates and both consents, and a code with a protected identity", () => {
    expect(friendshipKind(facts({ ages: [null, 30] }))).toBeNull();
    expect(friendshipKind(facts({ ages: [30, null] }))).toBeNull();
    expect(friendshipKind(facts({ bothAgreed: false }))).toBeNull();
    expect(friendshipKind(facts({ protectedIdentity: true }))).toBeNull();
    expect(friendshipKind(facts({ protectedIdentity: true, byCode: true }))).toBe("adult");
  });
});

describe("shownToFriends", () => {
  const since = new Date("2026-05-01T00:00:00Z");
  const share = (more: Partial<FriendShareFacts> = {}): FriendShareFacts => ({
    scope: "all",
    since,
    choice: null,
    startedAt: since,
    clubSession: false,
    ...more,
  });
  it("shows nothing before something is chosen, and never a session with a club", () => {
    expect(shownToFriends(share({ scope: "none", choice: "shared" }))).toBe(false);
    expect(shownToFriends(share({ scope: "chosen" }))).toBe(false);
    expect(shownToFriends(share({ clubSession: true, choice: "shared" }))).toBe(false);
  });
  it("shows the chosen, and all from the day, but for those left out", () => {
    expect(shownToFriends(share({ scope: "chosen", choice: "shared" }))).toBe(true);
    expect(shownToFriends(share())).toBe(true);
    expect(shownToFriends(share({ startedAt: new Date(since.getTime() - 1) }))).toBe(false);
    expect(shownToFriends(share({ choice: "left_out" }))).toBe(false);
  });
});
