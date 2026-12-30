// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { peopleToOpen } from "./chat.ts";

describe("whose page a name in a chat leads to (P3.44)", () => {
  const members = (
    [
      ["player", "group"],
      ["parent", "guardian_auto"],
      ["joined", "guardian_joined"],
      ["leader", "group_leader"],
      ["writer", "creator"],
    ] as const
  ).map(([personId, reason]) => ({ personId, reason, status: "active" as const }));

  it("those in the group, never guardians, the writer to the leaders or a direct chat", () => {
    const of = (kind: "channel" | "direct", leadersOfGroupId?: string) =>
      peopleToOpen({ chat: { kind, ...(leadersOfGroupId ? { leadersOfGroupId } : {}) }, members });
    expect(of("channel")).toEqual(["player", "leader", "writer"]);
    expect(of("channel", "g")).toEqual(["leader"]);
    expect(of("direct")).toEqual([]);
  });
});
