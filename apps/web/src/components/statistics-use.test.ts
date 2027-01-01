// SPDX-License-Identifier: AGPL-3.0-only
import type { HelpPage } from "@laganda/help";
import type { UsedFunction } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { functionNames, mostAndLeast, USED_ROWS } from "./statistics-use.ts";

const heading = (section: string, text: string) => ({
  type: "heading",
  level: 2,
  section,
  children: [{ type: "text", text }],
});
const pages = {
  "answer-activity": { title: "Svara", blocks: [heading("answer", "Kommer du?")] },
  "call-up": { title: "Kalla spelare", blocks: [] },
  chat: { title: "Chatt", blocks: [heading("officers", "Förtroendevalda")] },
} as unknown as Record<string, HelpPage>;

describe("functions on the statistics page", () => {
  it("have the names of the help, told apart where two lead to the same place", () => {
    const nameOf = functionNames((id) => pages[id] ?? null);
    expect(nameOf("activities.callup")).toBe("Kalla spelare");
    expect(nameOf("activities.answer")).toBe("Svara: Kommer du?");
    expect(nameOf("chat.mine")).toBe("Chatt (chat.mine)");
    expect(nameOf("chat.room")).toBe("Chatt (chat.room)");
    // No page for it, and a topic of a newer server.
    expect(nameOf("activities.series")).toBe("activities.series");
    expect(nameOf("toString.call")).toBe("toString.call");
  });

  it("are the most and the least opened of those with a number; the rest are only counted", () => {
    const functions: UsedFunction[] = Array.from({ length: 30 }, (_, i) => ({
      topic: `a.${i}`,
      web: i < 25 ? 200 - i * 5 : "few",
      ios: "few",
      android: "few",
    }));
    const { most, least, few } = mostAndLeast(functions);
    expect(most.map((f) => f.topic)).toEqual(Array.from({ length: USED_ROWS }, (_, i) => `a.${i}`));
    expect(least[0]!.topic).toBe("a.24");
    expect(least).toHaveLength(USED_ROWS);
    expect(few).toBe(5);
    // None is both, and nothing opened leaves both empty.
    expect(mostAndLeast(functions.slice(0, 7)).least.map((f) => f.topic)).toEqual(["a.6", "a.5"]);
    expect(mostAndLeast(functions.slice(25))).toEqual({ most: [], least: [], few: 5 });
  });
});
