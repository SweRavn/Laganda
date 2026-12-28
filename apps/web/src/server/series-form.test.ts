// SPDX-License-Identifier: AGPL-3.0-only
// A series' weekdays from its form: each with a place of its own, all of it
// or a part of a bookable one (P3.15).
import { expect, it } from "vitest";

import { slotsFrom } from "./series-form.ts";

const PLACE = "0199a000-0000-7000-8010-000000000001";
const SPACE = "0199a000-0000-7000-8012-000000000001";

it("reads each weekday's own place", () => {
  const values: Record<string, string> = {};
  ["", PLACE, `${PLACE}:${SPACE}`, "nonsense"].forEach((place, n) => {
    values[`weekday.${n}`] = String(n + 1);
    values[`startTime.${n}`] = "18:00";
    values[`slotLocation.${n}`] = place;
  });
  const slot = (weekday: number) => ({ weekday, startTime: "18:00", durationMinutes: 90 });
  expect(slotsFrom((name) => values[name] ?? "")).toEqual([
    slot(1),
    { ...slot(2), locationId: PLACE, spaceId: null },
    { ...slot(3), locationId: PLACE, spaceId: SPACE },
    slot(4),
  ]);
});
