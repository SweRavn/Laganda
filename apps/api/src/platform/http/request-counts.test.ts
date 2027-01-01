// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { countRequest, returnRequestCounts, takeRequestCounts } from "./request-counts.ts";

const DAY = Date.UTC(2027, 0, 1, 23, 59, 59);

describe("requests counted in memory", () => {
  it("are sums per day (UTC) and platform; what is not a known platform is other", () => {
    takeRequestCounts();
    countRequest("web", DAY);
    countRequest("web", DAY);
    countRequest("ios", DAY);
    countRequest(["android", "ios"], DAY);
    countRequest(undefined, DAY);
    countRequest("Pixel 8; 00000000-0000-7000-8000-000000000001", DAY);
    countRequest("web", DAY + 2000);
    expect(takeRequestCounts()).toEqual([
      { day: "2027-01-01", platform: "web", requests: 2 },
      { day: "2027-01-01", platform: "ios", requests: 1 },
      { day: "2027-01-01", platform: "android", requests: 1 },
      { day: "2027-01-01", platform: "other", requests: 2 },
      { day: "2027-01-02", platform: "web", requests: 1 },
    ]);
  });

  it("are forgotten when taken, and added to again when handed back", () => {
    expect(takeRequestCounts()).toEqual([]);
    countRequest("web", DAY);
    returnRequestCounts([{ day: "2027-01-01", platform: "web", requests: 4 }]);
    expect(takeRequestCounts()).toEqual([{ day: "2027-01-01", platform: "web", requests: 5 }]);
  });
});
