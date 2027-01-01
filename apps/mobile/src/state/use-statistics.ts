// SPDX-License-Identifier: AGPL-3.0-only
// What the app counts for the statistics of use (P3.48 part B, ADR 0109):
// which functions are opened, by the screen's help topic, and where the same
// button is pressed again and again without anything happening. In memory only,
// and only while the installation has it on: nothing is written to the phone,
// there is no identifier, and what cannot be sent at once is gone.
//
// Presses are counted in the shared buttons (`Button` and `LinkButton` in
// components/ui.tsx) and nowhere else. "Nothing happened" is that, until a
// moment after the last press, no shared part of a screen was drawn again, no
// screen opened, no request began or was waited for, nothing was put in the
// queue and the app stayed in front. Rows, choices, switches and controls that
// a screen draws itself are left out: they may change something that cannot be
// seen from here.
import { type CountedUse, UseCounter } from "@laganda/shared/use-counter";
import { AppState } from "react-native";

let counter: UseCounter | null = null;
let topic: string | null = null;
let waiting = 0;

/** Something is drawn, opened, asked for or changed. */
export function somethingHappened(): void {
  counter?.somethingHappened();
}

/** A shared button was pressed. `control` tells it from others and is never sent. */
export function pressed(control: object, testID: string | undefined): void {
  if (!counter) return;
  counter.press(control, testID, topic);
  if (waiting > 0) counter.somethingHappened();
}

/** Every request of the app goes through this (api/client.ts). */
export async function whileWaiting<T>(request: () => Promise<T>): Promise<T> {
  waiting += 1;
  somethingHappened();
  try {
    return await request();
  } finally {
    waiting -= 1;
  }
}

/** The screen in front; `opened`: it was opened, not gone back to. */
export function screenShown(of: string | null, opened: boolean): void {
  topic = of;
  somethingHappened();
  if (opened) counter?.open(of);
}

/** Counts until the function it gives is called, and sends when the app is left. */
export function startCounting(send: (use: CountedUse) => void): () => void {
  const mine = new UseCounter(send);
  counter = mine;
  const app = AppState.addEventListener("change", (state) => {
    mine.somethingHappened();
    if (state === "background") mine.flush();
  });
  return () => {
    app.remove();
    mine.stop();
    if (counter === mine) counter = null;
  };
}
