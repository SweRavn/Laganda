// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CountUseSchema, STATISTICS_CONTROL } from "./statistics.ts";
import { type CountedUse, PRESS_MS, USE_LIMITS, USE_SEND_MS, UseCounter } from "./use-counter.ts";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2027, 0, 1, 12));
});
afterEach(() => {
  vi.useRealTimers();
});

function counting() {
  const sent: CountedUse[] = [];
  const watching = { now: 0, ever: 0 };
  const counter = new UseCounter(
    (use) => sent.push(use),
    () => {
      watching.now += 1;
      watching.ever += 1;
      return () => void (watching.now -= 1);
    },
  );
  /** Presses `control` so many times, `apart` milliseconds between them. */
  const press = (control: object, times: number, apart = 200, name = "chat-send") => {
    for (let i = 0; i < times; i++) {
      if (i > 0) vi.advanceTimersByTime(apart);
      counter.press(control, name, "chat.room");
    }
  };
  const presses = () => {
    vi.advanceTimersByTime(PRESS_MS);
    counter.flush();
    return sent.flatMap((use) => use.presses);
  };
  return { counter, sent, press, presses, watching };
}
const one = [{ topic: "chat.room", control: "chat-send", times: 1 }];

describe("presses again and again", () => {
  it("are three on the same control in a moment, with nothing happening", () => {
    const { press, presses, watching } = counting();
    press({}, 3);
    expect(watching.now).toBe(1);
    expect(presses()).toEqual(one);
    expect(watching.now).toBe(0);
  });

  it("are one time, however many presses there are", () => {
    const { press, presses } = counting();
    press({}, 9);
    expect(presses()).toEqual(one);
  });

  it("are not a double click, nor slow presses, nor presses on different controls", () => {
    const double = counting();
    double.press({}, 2, 100);
    expect(double.presses()).toEqual([]);
    const slow = counting();
    slow.press({}, 5, PRESS_MS / 2 + 100);
    expect(slow.presses()).toEqual([]);
    const several = counting();
    for (let i = 0; i < 5; i++) several.press({}, 2, 100);
    expect(several.presses()).toEqual([]);
  });

  it("are not a stepper: something happens at each press", () => {
    const { counter, press, presses, watching } = counting();
    const plus = {};
    for (let i = 0; i < 6; i++) {
      press(plus, 1);
      vi.advanceTimersByTime(20);
      counter.somethingHappened();
      vi.advanceTimersByTime(150);
    }
    expect(presses()).toEqual([]);
    // It stopped looking at the first thing that happened.
    expect(watching).toEqual({ now: 0, ever: 1 });
  });

  it("are not a slow page: something that happens late still happened", () => {
    const { counter, press, presses } = counting();
    press({}, 4);
    vi.advanceTimersByTime(PRESS_MS - 50);
    counter.somethingHappened();
    expect(presses()).toEqual([]);
  });

  it("are not counted when the page is left in the middle of it", () => {
    const { counter, sent, press } = counting();
    press({}, 3);
    counter.flush();
    vi.advanceTimersByTime(USE_SEND_MS);
    expect(sent).toEqual([]);
  });

  it("can be counted again after something has happened and the presses are over", () => {
    const { counter, press, presses } = counting();
    const control = {};
    press(control, 3);
    counter.somethingHappened();
    vi.advanceTimersByTime(PRESS_MS);
    press(control, 3);
    expect(presses()).toEqual(one);
  });

  it("say `other` of a control whose name is not one from the source", () => {
    for (const name of [
      undefined,
      "",
      "Ring Maja",
      "row-019b0000-0000-7000-8000-000000000001",
      "maja@example.org",
      "a".repeat(61),
    ]) {
      const { press, presses } = counting();
      press({}, 3, 200, name);
      const [row] = presses();
      expect(row, name).toMatchObject({ control: name === undefined ? "chat-send" : "other" });
      expect(row!.control).toMatch(STATISTICS_CONTROL);
    }
  });
});

describe("what is counted", () => {
  it("is sent as sums about once a minute, in the order of the names, and then forgotten", () => {
    const { counter, sent } = counting();
    counter.open("schedule.mine");
    counter.open("chat.mine");
    counter.open("schedule.mine");
    counter.open(null);
    counter.open(undefined);
    vi.advanceTimersByTime(USE_SEND_MS - 1);
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(sent).toEqual([
      {
        opened: [
          { topic: "chat.mine", times: 1 },
          { topic: "schedule.mine", times: 2 },
        ],
        presses: [],
      },
    ]);
    counter.flush();
    vi.advanceTimersByTime(10 * USE_SEND_MS);
    expect(sent).toHaveLength(1);
  });

  it("is never more than the API takes", () => {
    const { counter, sent, press } = counting();
    const letters = "abcdefghijklmnopqrstuvwxyz";
    for (let i = 0; i < 80; i++) {
      counter.open(`chat.${letters[i % 26]}${letters[Math.floor(i / 26)]}`);
      if (i < 30) {
        press({}, 3, 1, `control-${letters[i % 26]}${letters[Math.floor(i / 26)]}`);
        vi.advanceTimersByTime(PRESS_MS);
      }
    }
    expect(sent.length).toBeLessThanOrEqual(1);
    counter.flush();
    for (const use of sent) {
      expect(CountUseSchema.safeParse(use).success).toBe(true);
      expect(use.opened.length).toBeLessThanOrEqual(USE_LIMITS.openedRows);
      expect(use.presses.length).toBeLessThanOrEqual(USE_LIMITS.pressRows);
    }
  });

  it("is forgotten, not sent, when the counting stops", () => {
    const { counter, sent, press } = counting();
    counter.open("chat.mine");
    press({}, 3);
    counter.stop();
    vi.advanceTimersByTime(10 * USE_SEND_MS);
    counter.flush();
    expect(sent).toEqual([]);
  });
});
