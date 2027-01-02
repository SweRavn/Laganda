// SPDX-License-Identifier: AGPL-3.0-only
// What the app and the page drop (ADR 0088, the web view's rule 5).
import { describe, expect, it } from "vitest";

import {
  type AppMessage,
  AppMessageSchema,
  IMAGE_MAX,
  PageMessageSchema,
  readMessage,
} from "./messages.ts";

const ID = "0199a000-0000-7000-8000-000000000001";
const START: Extract<AppMessage, { type: "start" }> = {
  type: "start",
  text: "Hej",
  maxLength: 100,
  headings: true,
  pictures: true,
  locale: "sv",
  label: "Text",
  noAlt: "Bild utan beskrivning",
  focus: false,
  look: {
    dark: false,
    size: 16,
    fg: "#1d1626",
    bg: "#ffffff",
    muted: "#5b5366",
    border: "#dcd5e5",
    accent: "#7f5bb5",
    accentSoft: "#eee8f6",
  },
  images: [{ id: ID, alt: "Två lag", src: "data:image/jpeg;base64,AAAA" }],
};
const toPage = (message: unknown) => readMessage(AppMessageSchema, JSON.stringify(message));
const toApp = (message: unknown) => readMessage(PageMessageSchema, JSON.stringify(message));

describe("to the page", () => {
  it("reads what the app says", () => {
    expect(toPage(START)).toEqual(START);
    expect(toPage({ type: "run", tool: "strong" })).not.toBeNull();
    expect(toPage({ type: "link", href: "https://example.org/a", text: "a" })).not.toBeNull();
    expect(toPage({ type: "link", href: null, text: "" })).not.toBeNull();
  });
  it("drops anything that is not in the list, whole", () => {
    for (const extra of [{ token: "x" }, { clubId: ID }, { personId: ID }, { name: "Anna" }])
      expect(toPage({ ...START, ...extra })).toBeNull();
    expect(toPage({ type: "run", tool: "eval" })).toBeNull();
    expect(toPage({ type: "navigate", href: "https://example.org" })).toBeNull();
    expect(readMessage(AppMessageSchema, "{")).toBeNull();
    expect(readMessage(AppMessageSchema, { type: "close" })).toBeNull();
  });
  it("takes pictures as small data and never as an address", () => {
    const withSrc = (src: string | null) =>
      toPage({ type: "images", images: [{ ...START.images[0], src }] });
    expect(withSrc(null)).not.toBeNull();
    for (const src of [
      "https://files.example/a.webp",
      "file:///data/a.webp",
      "data:image/svg+xml;base64,AAAA",
      "data:text/html;base64,AAAA",
      `data:image/jpeg;base64,${"A".repeat(IMAGE_MAX)}`,
    ])
      expect(withSrc(src), src.slice(0, 40)).toBeNull();
  });
  it("has links to https and mailto only", () => {
    const link = (href: string) => toPage({ type: "link", href, text: "a" });
    expect(link("mailto:a@example.org")).not.toBeNull();
    for (const href of ["http://example.org", "javascript:alert(1)", "file:///a", "intent://a"])
      expect(link(href), href).toBeNull();
  });
});

describe("to the app", () => {
  it("reads what the page says", () => {
    expect(toApp({ type: "text", text: "Hej" })).toEqual({ type: "text", text: "Hej" });
    expect(toApp({ type: "status", pressed: { strong: true }, disabled: {} })).not.toBeNull();
  });
  it("drops anything else", () => {
    for (const message of [
      { type: "text" },
      { type: "text", text: "a", to: "b" },
      { type: "text", text: "a".repeat(200_001) },
      { type: "height", height: -1 },
      { type: "open", url: "https://example.org" },
      null,
    ])
      expect(toApp(message)).toBeNull();
  });
});
