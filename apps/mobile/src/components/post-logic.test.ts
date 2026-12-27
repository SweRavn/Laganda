// SPDX-License-Identifier: AGPL-3.0-only
import { withFallback } from "@laganda/i18n";
import type { Post } from "@laganda/shared";
import { createTranslator } from "use-intl";

import type { UnsentPost } from "../api/public-posts-outbox.ts";
import type { AppTranslator } from "../i18n/types.ts";
import { localStatus, missingIn, postStatus, reportOffered } from "./post-logic.ts";
import { yesesOf } from "./public-presence.tsx";

jest.mock("../state/session.tsx", () => ({ useSession: () => ({}) }));
jest.mock("expo-file-system", () => ({}));
jest.mock("expo-image-manipulator", () => ({}));
jest.mock("expo-crypto", () => ({}));

const t = createTranslator({
  locale: "sv",
  messages: withFallback("sv"),
}) as unknown as AppTranslator;

const match = {
  kind: "match",
  status: "scheduled",
  startsAt: "2026-12-20T13:00:00.000Z",
  endsAt: "2026-12-20T14:00:00.000Z",
};
it("offers the report from the match's start until seven days after it", () => {
  const at = (iso: string, activity = match) => reportOffered(activity, Date.parse(iso));
  expect(at("2026-12-20T12:59:00.000Z")).toBe(false);
  expect(at("2026-12-20T13:00:00.000Z")).toBe(true);
  expect(at("2026-12-27T14:00:00.000Z")).toBe(true);
  expect(at("2026-12-27T14:01:00.000Z")).toBe(false);
  expect(at("2026-12-20T13:30:00.000Z", { ...match, status: "cancelled" })).toBe(false);
  expect(at("2026-12-20T13:30:00.000Z", { ...match, kind: "training" })).toBe(false);
});

describe("the status line", () => {
  const local = (over: Partial<UnsentPost>) =>
    ({ ready: true, refused: null, ...over }) as UnsentPost;
  it("says how it is on the phone", () => {
    expect(localStatus(t, local({ ready: false }), true)).toBe("Utkast på den här telefonen");
    expect(localStatus(t, local({}), false)).toBe("Skickas när du har nät");
    expect(localStatus(t, local({}), true)).toBe("Skickas…");
    expect(localStatus(t, local({ refused: "match_report_exists" }), true)).toBe(
      "Inte skickat, det ligger kvar på telefonen. Matchen har redan ett referat på webbsidan.",
    );
  });

  const post = (over: Partial<Post>) =>
    ({ status: "published", pending: null, pictures: [], waitingReason: null, ...over }) as Post;
  it("says how it is on the server", () => {
    expect(postStatus(t, post({}))).toBe("Publicerat");
    expect(postStatus(t, post({ status: "waiting", waitingReason: "minor_author" }))).toBe(
      "Väntar på godkännande",
    );
    expect(postStatus(t, post({ status: "waiting", waitingReason: "match_not_over" }))).toBe(
      "Det publiceras när matchen är slut.",
    );
    expect(postStatus(t, post({ status: "returned", returnedMessage: "Rätta målen" }))).toBe(
      "Skickades tillbaka: Rätta målen",
    );
  });
  it("says why a picture waits, and what to do", () => {
    const held = { status: "ready", visibility: "held", heldReason: "others_recognisable" };
    expect(postStatus(t, post({ pictures: [held] as Post["pictures"] }))).toBe(
      "Publicerat. Bilden väntar. Någon som får publicera behöver titta på bilden först.",
    );
  });
});

it("needs the text, and answers about every picture", () => {
  const picture = {
    recognisable: null,
    personIds: [],
    alt: " ",
  } as unknown as UnsentPost["pictures"][number];
  expect(missingIn({ title: "Match", text: "Vi vann", pictures: [] })).toEqual([]);
  expect(missingIn({ title: "", text: " ", pictures: [picture] })).toEqual([
    "title",
    "text",
    "who",
    "alt",
  ]);
  expect(
    missingIn({
      title: "Match",
      text: "Vi vann",
      pictures: [{ ...picture, recognisable: "picked", alt: "Laget" }],
    }),
  ).toEqual(["who"]);
});

describe("the child's and the guardian's yes", () => {
  const consent = (source: "self" | "guardian") =>
    ({ source }) as Parameters<typeof yesesOf>[0]["consent"];
  it.each([
    ["none", { consent: null }, { person: null, guardian: null }],
    [
      "an adult's own",
      { consent: consent("self"), waitingFor: null },
      { person: true, guardian: null },
    ],
    [
      "a young child's",
      { consent: consent("guardian"), waitingFor: null },
      { person: null, guardian: true },
    ],
    [
      "the child waits for a guardian",
      { consent: consent("self"), waitingFor: "guardian" as const },
      { person: true, guardian: false },
    ],
    [
      "the guardian waits for the child",
      { consent: consent("guardian"), waitingFor: "person" as const },
      { person: false, guardian: true },
    ],
    [
      "both",
      { consent: consent("self"), waitingFor: null, guardianConfirmed: true },
      { person: true, guardian: true },
    ],
  ])("%s", (_name, status, expected) => {
    expect(yesesOf(status)).toEqual(expected);
  });
});
