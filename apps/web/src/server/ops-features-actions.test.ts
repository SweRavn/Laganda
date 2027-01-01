// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { OPS_FEATURES_ACTIONS } from "./ops-features-actions.ts";

const action = OPS_FEATURES_ACTIONS["ops-feature-choice"]!;
const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.append(name, value);
  return data;
};

describe("a function of the installation", () => {
  it("is chosen with one press, and with the confirmation where it is ticked", () => {
    const path = "/api/v1/ops/features/forum";
    expect(action.call(form({ feature: "forum", choice: "off" }))).toEqual({
      path,
      method: "PUT",
      body: { choice: "off", confirmed: false },
    });
    expect(action.call(form({ feature: "forum", choice: "on", confirmed: "on" }))).toMatchObject({
      path,
      body: { choice: "on", confirmed: true },
    });
    expect(action.done(form({ feature: "forum" }), null)).toBe("/ops/features?saved=forum#forum");
  });

  it("is one there is, and a choice there is", () => {
    expect(action.call(form({ feature: "../clubs", choice: "on" }))).toBeNull();
    expect(action.call(form({ feature: "forum", choice: "maybe" }))).toBeNull();
  });
});
