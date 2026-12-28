// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { MONEY_FLOW_ACTIONS, typedShares } from "./money-flow-actions.ts";

const CLUB = "0199a000-0000-7000-8001-000000000001";
const GROUP = "0199a000-0000-7000-8002-000000000001";
const OTHER = "0199a000-0000-7000-8002-000000000002";
const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries({ clubId: CLUB, ...fields })) data.set(name, value);
  return data;
};
const call = (action: string, fields: Record<string, string>) =>
  MONEY_FLOW_ACTIONS[action]!.call(form(fields));

describe("the settings of where the money goes", () => {
  it("reads whole shares, and leaves out what is empty or no share", () => {
    expect(
      typedShares([
        [`share.${GROUP}`, " 2 "],
        [`share.${OTHER}`, ""],
        ["share.x", "3"],
        ["sharing", "shares"],
      ]),
    ).toEqual([[GROUP, 2]]);
    for (const value of ["0", "1001", "1.5", "-1", "två"]) {
      expect(typedShares([[`share.${GROUP}`, value]]), value).toEqual([]);
    }
    expect(typedShares([["sharing", "shares"]])).toBeNull();
  });

  it("saves one choice at a time", () => {
    const path = `/api/v1/clubs/${CLUB}/money-flow/settings`;
    expect(call("money-flow-audience", { audience: "board" })).toEqual({
      path,
      method: "PUT",
      body: { audience: "board" },
    });
    expect(call("money-flow-sharing", { sharing: "hours" })).toMatchObject({
      body: { sharing: "hours" },
    });
    expect(
      call("money-flow-sharing", { sharing: "shares", [`share.${GROUP}`]: "3" }),
    ).toMatchObject({ body: { sharing: "shares", shares: [{ groupId: GROUP, share: 3 }] } });
    expect(call("money-flow-comment-save", { comment: "  " })).toMatchObject({
      body: { comment: null },
    });
    expect(call("money-flow-audience", { audience: "everybody" })).toBeNull();
    expect(call("money-flow-sharing", { sharing: "hours", clubId: "x" })).toBeNull();
    expect(MONEY_FLOW_ACTIONS["money-flow-audience"]!.done(form({}), null)).toBe(
      `/clubs/${CLUB}/money/settings?saved=1`,
    );
  });
});
