// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { countUse, MOST_SUMS, returnUse, takeUse } from "./use-counts.ts";
import { USE_CONTROLS, USE_TOPICS } from "./use-names.ts";

const DAY = Date.UTC(2027, 0, 1, 23, 59, 59);
const nothing = { opened: [], presses: [] };

describe("use counted in memory", () => {
  it("is a day, a platform, known names and a sum", () => {
    countUse(
      "web",
      {
        opened: [
          { topic: "chat.mine", times: 2 },
          { topic: "nobody.knows", times: 2 },
        ],
        presses: [
          { topic: "chat.mine", control: "chat-send", times: 1 },
          { topic: "chat.mine", control: "call-maja-lind", times: 1 },
          { topic: "chat.mine", control: "other", times: 1 },
          { topic: "nobody.knows", control: "chat-send", times: 1 },
        ],
      },
      DAY,
    );
    countUse("web", { ...nothing, opened: [{ topic: "chat.mine", times: 1 }] }, DAY + 2000);
    expect(takeUse()).toEqual({
      opened: [
        { day: "2027-01-01", platform: "web", topic: "chat.mine", times: 2 },
        { day: "2027-01-02", platform: "web", topic: "chat.mine", times: 1 },
      ],
      presses: [
        {
          day: "2027-01-01",
          platform: "web",
          topic: "chat.mine",
          control: "chat-send",
          times: 1,
        },
        { day: "2027-01-01", platform: "web", topic: "chat.mine", control: "other", times: 2 },
      ],
    });
    expect(takeUse()).toEqual(nothing);
  });

  it("is nothing from anything but the web and the app", () => {
    for (const platform of [undefined, "other", "Pixel 8", ["web", "ios"]]) {
      countUse(platform, { ...nothing, opened: [{ topic: "chat.mine", times: 1 }] }, DAY);
    }
    expect(takeUse()).toEqual(nothing);
  });

  it("is added to again when it is handed back", () => {
    const row = { day: "2027-01-01", platform: "ios" as const, topic: "chat.mine" };
    countUse("ios", { ...nothing, opened: [{ topic: "chat.mine", times: 1 }] }, DAY);
    returnUse({
      opened: [{ ...row, times: 4 }],
      presses: [{ ...row, control: "other", times: 1 }],
    });
    expect(takeUse()).toEqual({
      opened: [{ ...row, times: 5 }],
      presses: [{ ...row, control: "other", times: 1 }],
    });
  });

  it("takes a bounded room, whatever is sent", () => {
    for (const control of USE_CONTROLS) {
      for (const topic of USE_TOPICS.slice(0, 2)) {
        countUse("web", { ...nothing, presses: [{ topic, control, times: 1 }] }, DAY);
      }
    }
    expect(takeUse().presses).toHaveLength(MOST_SUMS);
  });
});
