// SPDX-License-Identifier: AGPL-3.0-only
// Planned sets as people write them (P3.38), and the same again when they are
// shown: what is saved can be opened and saved without being changed.
import { withFallback } from "@laganda/i18n";
import { renderHook } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { IntlProvider } from "use-intl";

import { readPlannedSets, usePlannedSets } from "./planned-sets.ts";

const set = (more: object) => ({
  reps: null,
  weightG: null,
  seconds: null,
  distanceM: null,
  ...more,
});
const times = (count: number, more: object) => Array.from({ length: count }, () => set(more));

it.each([
  ["3 × 10, 20 kg", times(3, { reps: 10, weightG: 20_000 })],
  ["3x10 22,5kg", times(3, { reps: 10, weightG: 22_500 })],
  ["3*10*20 kg", times(3, { reps: 10, weightG: 20_000 })],
  ["10", times(1, { reps: 10 })],
  ["4 x 30 s", times(4, { seconds: 30 })],
  ["2 × 1:30 min", times(2, { seconds: 90 })],
  ["6 x 400 m", times(6, { distanceM: 400 })],
  ["1,5 km", times(1, { distanceM: 1500 })],
  ["3 set om 8", times(3, { reps: 8 })],
  [
    "10, 20 kg\n\n 2 × 8, 25 kg ",
    [...times(1, { reps: 10, weightG: 20_000 }), ...times(2, { reps: 8, weightG: 25_000 })],
  ],
  ["3 × 10; 5", [...times(3, { reps: 10 }), ...times(1, { reps: 5 })]],
  ["", []],
])("reads %j", (text, sets) => expect(readPlannedSets(text)).toEqual(sets));

it.each([
  "tungt",
  "3 ×",
  "10 20",
  "3 × 10, 20 pounds",
  "31 × 5",
  "0 × 5",
  "3 × 5,5",
  "20 kg 30 kg",
])("does not guess at %j", (text) => expect(readPlannedSets(text)).toBe("invalid"));

it.each(["sv", "en", "nb"] as const)("reads what it has written in %s", (locale) => {
  const { result } = renderHook(() => usePlannedSets(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <IntlProvider locale={locale} timeZone="Europe/Stockholm" messages={withFallback(locale)}>
        {children}
      </IntlProvider>
    ),
  });
  const sets = [
    ...times(3, { reps: 10, weightG: 22_500 }),
    ...times(1, { reps: 5, weightG: 1_000_000 }),
    ...times(2, { seconds: 45 }),
    ...times(1, { seconds: 5400 }),
    ...times(4, { distanceM: 1200, seconds: 330 }),
    ...times(1, { reps: 12 }),
  ];
  expect(readPlannedSets(result.current.typed(sets))).toEqual(sets);
  if (locale === "sv") expect(result.current.text(sets.slice(0, 3))).toBe("3 × 10, 22,5 kg");
});
