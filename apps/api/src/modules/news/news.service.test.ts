// SPDX-License-Identifier: AGPL-3.0-only
// What is new in the product (P3.49, ADR 0112): whom a news is for, which are
// left out, and what counts as new, with texts of the test's own.

import { setProductName } from "@laganda/i18n";
import { uuidv7 } from "@laganda/shared";
import { afterEach, describe, expect, it } from "vitest";

import { actorOf, relationships } from "../../testing/authorization.ts";
import { Actor } from "../authorization/index.ts";
import { NewsService } from "./news.service.ts";

type Source = ConstructorParameters<typeof NewsService>[1];
type Entry = ReturnType<NonNullable<Source>>["en"][number];

const entry = (number: number, over: Partial<Entry> = {}): Entry => ({
  id: `news-${number}`,
  number,
  date: `2026-12-${String(number).padStart(2, "0")}`,
  title: `Title ${number}`,
  text: `Text ${number} in {product}`,
  audience: ["everyone"],
  feature: null,
  help: null,
  ...over,
});
const ENTRIES = [
  entry(6, { audience: ["operators"] }),
  entry(5, { audience: ["leaders", "administrators"] }),
  entry(4, { audience: ["administrators"] }),
  entry(3, { audience: ["leaders"], help: { page: "take-attendance", section: "mark" } }),
  entry(2, { feature: "chat" }),
  entry(1),
];
const source = () => ({ sv: ENTRIES, en: ENTRIES, nb: ENTRIES });
const service = (off: string[] = [], from: Source = source) =>
  new NewsService({ isOn: (feature) => !off.includes(feature) }, from);

const club = uuidv7();
const member = actorOf(relationships());
const coach = actorOf(
  relationships({ groups: [{ clubId: club, groupId: uuidv7(), function: "head_coach" }] }),
);
const manager = actorOf(relationships({ roles: [{ clubId: club, role: "club_manager" }] }));
const operator = actorOf(relationships({ operator: true }));
const old = { seen: 0, since: new Date("2026-01-01T00:00:00Z") };
const numbers = (actor: Actor, off: string[] = []) =>
  service(off)
    .list(actor, "sv", old)
    .map((item) => item.number);

afterEach(() => setProductName("Laganda"));

describe("what is new", () => {
  it("is chosen by what the reader may do", () => {
    expect(numbers(member)).toEqual([2, 1]);
    expect(numbers(coach)).toEqual([5, 3, 2, 1]);
    expect(numbers(manager)).toEqual(expect.arrayContaining([5, 4, 2, 1]));
    expect(numbers(manager)).not.toContain(6);
    // An operator is not thereby anybody in a club.
    expect(numbers(operator)).toEqual([6, 2, 1]);
  });

  it("counts whoever owns a group among the leaders", () => {
    const owner = actorOf(relationships({ ownedGroups: [{ clubId: club, groupId: uuidv7() }] }));
    expect(numbers(owner)).toEqual([5, 3, 2, 1]);
  });

  it("shows a guardian who acts for a child only what is for everyone", () => {
    const child = uuidv7();
    const guardian = relationships({
      groups: [{ clubId: club, groupId: uuidv7(), function: "head_coach" }],
      wards: [{ personId: child, kind: "parent", rights: ["act_on_behalf"] }],
    });
    const acting = Actor.onBehalfOf(guardian, child, {
      principalPersonId: guardian.personId,
      mfa: false,
    })!;
    expect(numbers(acting)).toEqual([2, 1]);
  });

  it("leaves out a news of a function that is off, and does not count it", () => {
    expect(numbers(member, ["chat"])).toEqual([1]);
    expect(service(["chat"]).unseen(member, old)).toBe(1);
    expect(service().unseen(member, old)).toBe(2);
  });

  it("marks as new what the reader has not seen", () => {
    const items = service().list(coach, "sv", { ...old, seen: 2 });
    expect(items.map((item) => [item.number, item.new])).toEqual([
      [5, true],
      [3, true],
      [2, false],
      [1, false],
    ]);
    expect(service().unseen(coach, { ...old, seen: 2 })).toBe(2);
    expect(service().unseen(coach, { ...old, seen: 6 })).toBe(0);
  });

  it("never marks as new what came the day the account was made, or before", () => {
    // 2026-12-03, late in the evening in UTC.
    const reader = { seen: 0, since: new Date("2026-12-03T23:30:00Z") };
    const items = service().list(coach, "sv", reader);
    expect(items.filter((item) => item.new).map((item) => item.number)).toEqual([5]);
    expect(service().unseen(coach, reader)).toBe(1);
  });

  it("marks nothing for a person without an account", () => {
    expect(
      service()
        .list(member, "sv", null)
        .some((item) => item.new),
    ).toBe(false);
    expect(service().unseen(member, null)).toBe(0);
  });

  it("gives the ten newest, with the name this installation has", () => {
    const many = Array.from({ length: 14 }, (_, i) => entry(14 - i));
    const all = service([], () => ({ sv: many, en: many, nb: many }));
    setProductName("Klubbhuset");
    const items = all.list(member, "sv", old);
    expect(items.map((item) => item.number)).toEqual([14, 13, 12, 11, 10, 9, 8, 7, 6, 5]);
    expect(items[0]!.text).toBe("Text 14 in Klubbhuset");
    // Ten are shown, so ten is the most the icon says.
    expect(all.unseen(member, old)).toBe(10);
    expect(all.latest()).toBe(14);
  });

  it("gives the help page of a news that has one", () => {
    const items = service().list(coach, "sv", old);
    expect(items.find((item) => item.number === 3)!.help).toEqual({
      page: "take-attendance",
      section: "mark",
    });
    expect(items.find((item) => item.number === 1)!.help).toBeNull();
  });
});
