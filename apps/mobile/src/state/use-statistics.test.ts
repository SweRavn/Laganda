// SPDX-License-Identifier: AGPL-3.0-only
// What the app counts (P3.48 part B, ADR 0109): in memory, sent when the app
// is left, and nothing written to the phone.
import { type CountedUse, PRESS_MS, USE_SEND_MS } from "@laganda/shared/use-counter";
import { readFileSync } from "fs";
import { join } from "path";
import { AppState } from "react-native";

import {
  pressed,
  screenShown,
  somethingHappened,
  startCounting,
  whileWaiting,
} from "./use-statistics.ts";

let sent: CountedUse[];
let stop: () => void;
let changed: (state: string) => void;
const remove = jest.fn();

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(AppState, "addEventListener").mockImplementation((_event, listener) => {
    changed = listener as unknown as typeof changed;
    return { remove };
  });
  sent = [];
  stop = startCounting((use) => sent.push(use));
  screenShown("chat.room", false);
});
afterEach(() => {
  stop();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const press = (control: object, times = 3, testID: string | undefined = "chat-send") => {
  for (let i = 0; i < times; i++) {
    pressed(control, testID);
    jest.advanceTimersByTime(200);
  }
};
const presses = () => {
  jest.advanceTimersByTime(PRESS_MS);
  changed("background");
  return sent.flatMap((use) => use.presses);
};

it("is sent when the app goes to the background, and then forgotten", () => {
  screenShown("schedule.mine", true);
  screenShown(null, true);
  screenShown("schedule.mine", false);
  expect(sent).toEqual([]);
  changed("inactive");
  expect(sent).toEqual([]);
  changed("background");
  expect(sent).toEqual([{ opened: [{ topic: "schedule.mine", times: 1 }], presses: [] }]);
  changed("background");
  expect(sent).toHaveLength(1);
});

it("counts a button that does nothing, by its name in the source", () => {
  press({});
  expect(presses()).toEqual([{ topic: "chat.room", control: "chat-send", times: 1 }]);
});

it("counts no button when something was drawn, opened, asked for or waited for", async () => {
  for (const something of [
    somethingHappened,
    () => screenShown("chat.mine", true),
    () => void whileWaiting(() => Promise.resolve()),
    () => changed("active"),
  ]) {
    const control = {};
    press(control, 2);
    something();
    press(control, 2);
    jest.advanceTimersByTime(PRESS_MS);
    screenShown("chat.room", false);
  }
  await Promise.resolve();
  // A request that began before the presses and has not been answered: a slow network.
  let answer = () => undefined as void;
  const slow = whileWaiting(() => new Promise<void>((resolve) => (answer = resolve)));
  press({});
  jest.advanceTimersByTime(PRESS_MS);
  answer();
  await slow;
  expect(presses()).toEqual([]);
});

it("counts nothing after it has stopped, as when somebody logs out", () => {
  screenShown("schedule.mine", true);
  press({});
  stop();
  expect(remove).toHaveBeenCalled();
  screenShown("schedule.mine", true);
  press({});
  jest.advanceTimersByTime(10 * USE_SEND_MS);
  expect(sent).toEqual([]);
});

it("has no store, no identifier and no queue", () => {
  for (const file of ["use-statistics.ts", "../components/count-use.tsx"]) {
    const source = readFileSync(join(__dirname, file), "utf8");
    const imports = [...source.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
    expect(
      imports.filter((i) => /storage|mmkv|sqlite|secure|cache|outbox|crypto/i.test(i!)),
    ).toEqual([]);
  }
});
