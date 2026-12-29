// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { uuidv7 } from "../ids/uuidv7.ts";
import {
  DEFAULT_SHARE_KINDS,
  PutTrainingShareSchema,
  sharedKinds,
  type ShareFacts,
} from "./workout-sharing.ts";

const DAY = 86_400_000;
const since = new Date("2026-12-29T00:00:00Z");
const facts = (more: Partial<ShareFacts> = {}): ShareFacts => ({
  share: { scope: "all", kinds: ["basic", "sets"], since, byGuardian: false },
  choice: null,
  guardianDecides: false,
  startedAt: new Date(since.getTime() + DAY),
  otherClub: false,
  ...more,
});
const share = (more: Partial<NonNullable<ShareFacts["share"]>>) => ({
  ...facts().share!,
  ...more,
});

describe("what a team gets of a workout", () => {
  it("is nothing of a session with another club, whatever was chosen", () => {
    expect(sharedKinds(facts({ otherClub: true }))).toBeNull();
    const choice = { shared: true, kinds: null, byGuardian: false };
    expect(sharedKinds(facts({ otherClub: true, choice }))).toBeNull();
  });

  it("is nothing without a share", () => {
    expect(sharedKinds(facts({ share: null }))).toBeNull();
    expect(
      sharedKinds(facts({ share: null, choice: { shared: true, kinds: null, byGuardian: false } })),
    ).toBeNull();
  });

  it("is every workout from the day it was chosen, older ones only by the extra choice", () => {
    const older = new Date(since.getTime() - 1);
    expect(sharedKinds(facts())).toEqual(["basic", "sets"]);
    expect(sharedKinds(facts({ startedAt: since }))).toEqual(["basic", "sets"]);
    expect(sharedKinds(facts({ startedAt: older }))).toBeNull();
    expect(sharedKinds(facts({ startedAt: older, share: share({ since: null }) }))).toEqual([
      "basic",
      "sets",
    ]);
  });

  it("follows the choice for one workout before the team's", () => {
    const chosen = share({ scope: "chosen", since: null });
    expect(sharedKinds(facts({ share: chosen }))).toBeNull();
    const yes = { shared: true, kinds: null, byGuardian: false };
    expect(sharedKinds(facts({ share: chosen, choice: yes }))).toEqual(["basic", "sets"]);
    expect(sharedKinds(facts({ choice: { ...yes, kinds: ["basic", "pulse"] } }))).toEqual([
      "basic",
      "pulse",
    ]);
    expect(sharedKinds(facts({ choice: { ...yes, shared: false } }))).toBeNull();
  });

  it("no longer counts a guardian's choices from 13, but keeps what was left out", () => {
    const guardian = share({ byGuardian: true });
    expect(sharedKinds(facts({ share: guardian, guardianDecides: true }))).not.toBeNull();
    expect(sharedKinds(facts({ share: guardian }))).toBeNull();
    const choice = { shared: true, kinds: null, byGuardian: true };
    expect(sharedKinds(facts({ share: share({ scope: "chosen" }), choice }))).toBeNull();
    expect(sharedKinds(facts({ choice: { ...choice, shared: false } }))).toBeNull();
  });
});

describe("choosing kinds", () => {
  it("always has the basic ones, each once and in order", () => {
    const parse = (kinds: string[]) =>
      PutTrainingShareSchema.parse({ personId: uuidv7(), scope: "all", kinds }).kinds;
    expect(parse([])).toEqual(["basic"]);
    expect(parse(["feeling", "sets", "sets"])).toEqual(["basic", "sets", "feeling"]);
    expect(() => parse(["route"])).toThrow();
    expect(DEFAULT_SHARE_KINDS).toEqual(["basic", "sets"]);
  });
});
