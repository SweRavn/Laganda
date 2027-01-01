// SPDX-License-Identifier: AGPL-3.0-only
// What the web and the app count for the statistics of use (P3.48 part B, ADR
// 0109), in memory only: which functions were opened, and where the same
// control was pressed again and again without anything happening. An entry of
// its own (@laganda/shared/use-counter) without imports, as the browser
// fetches it. Nothing here makes an identifier, keeps an order or a time of
// day, writes to the device or tries again: what cannot be sent is gone.

/** The most one call may hold; more than that in a minute is not counted. */
export const USE_LIMITS = {
  openedRows: 30,
  /** Functions opened, all together. */
  opened: 30,
  pressRows: 10,
  /** Repeated presses, all together. */
  presses: 10,
  /** In one row. */
  times: 30,
} as const;

/** How long the counted is kept before it is sent. */
export const USE_SEND_MS = 60_000;
/** So many presses within PRESS_MS, with nothing happening before PRESS_MS after the last. */
export const PRESSES = 3;
export const PRESS_MS = 1500;

export interface CountedUse {
  opened: { topic: string; times: number }[];
  presses: { topic: string; control: string; times: number }[];
}

/** One control being pressed: until PRESS_MS has passed without another press. */
interface Burst {
  control: object;
  topic: string;
  name: string;
  /** The last presses, at most PRESSES of them. */
  at: number[];
  repeated: boolean;
  happened: boolean;
  timer: ReturnType<typeof setTimeout>;
  /** Stops looking for something that happens. */
  ignore: (() => void) | undefined;
}

/** A name from the source has small letters only; anything else may come from data and is not sent. */
const nameOf = (name: string | null | undefined): string =>
  name && name.length <= 60 && /^[a-z]+(-[a-z]+)*$/.test(name) ? name : "other";

export class UseCounter {
  private readonly send: (use: CountedUse) => void;
  private readonly watch: ((control: object) => () => void) | undefined;
  private openedBy = new Map<string, number>();
  private pressesBy = new Map<string, number>();
  private opened = 0;
  private presses = 0;
  private burst: Burst | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;

  /**
   * `watch` starts looking for anything that happens (then `somethingHappened`)
   * and gives what stops it; it runs from the first press only.
   */
  constructor(send: (use: CountedUse) => void, watch?: (control: object) => () => void) {
    this.send = send;
    this.watch = watch;
  }

  /** A function was opened; none for a page without a topic. */
  open(topic: string | null | undefined): void {
    if (!topic || this.opened >= USE_LIMITS.opened) return;
    this.opened += 1;
    this.openedBy.set(topic, (this.openedBy.get(topic) ?? 0) + 1);
    this.sendLater();
  }

  /** A control was pressed. `control` is what tells it from others and is never sent. */
  press(
    control: object,
    name: string | null | undefined,
    topic: string | null | undefined,
    now = Date.now(),
  ): void {
    if (!topic) return;
    if (this.burst && this.burst.control !== control) this.forgetBurst();
    let burst = this.burst;
    if (burst) clearTimeout(burst.timer);
    else {
      burst = {
        control,
        topic,
        name: nameOf(name),
        at: [],
        repeated: false,
        happened: false,
        timer: 0 as unknown as Burst["timer"],
        ignore: undefined,
      };
      this.burst = burst;
      burst.ignore = this.watch?.(control);
    }
    burst.at = [...burst.at, now].slice(-PRESSES);
    if (burst.at.length === PRESSES && now - burst.at[0]! <= PRESS_MS) burst.repeated = true;
    burst.timer = setTimeout(() => this.judge(), PRESS_MS);
  }

  /** Anything at all: a page opens, something is shown, a request begins. */
  somethingHappened(): void {
    if (!this.burst || this.burst.happened) return;
    this.burst.happened = true;
    this.burst.ignore?.();
    this.burst.ignore = undefined;
  }

  /** Sends what is counted, now: the page or the app is being left. */
  flush(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    // Left in the middle of it: nobody can say whether something would have happened.
    this.forgetBurst();
    if (this.opened + this.presses === 0) return;
    const use = this.take();
    this.send(use);
  }

  /** Forgets everything, and sends nothing. */
  stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.forgetBurst();
    this.take();
  }

  private judge(): void {
    const { burst } = this;
    this.forgetBurst();
    if (!burst?.repeated || burst.happened || this.presses >= USE_LIMITS.presses) return;
    this.presses += 1;
    const key = `${burst.topic} ${burst.name}`;
    this.pressesBy.set(key, (this.pressesBy.get(key) ?? 0) + 1);
    this.sendLater();
  }

  private forgetBurst(): void {
    if (!this.burst) return;
    clearTimeout(this.burst.timer);
    this.burst.ignore?.();
    this.burst = undefined;
  }

  private sendLater(): void {
    this.timer ??= setTimeout(() => this.flush(), USE_SEND_MS);
  }

  /** The sums, in alphabetical order: not the order in which anything was done. */
  private take(): CountedUse {
    const sorted = (sums: Map<string, number>) =>
      [...sums].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const use: CountedUse = {
      opened: sorted(this.openedBy).map(([topic, times]) => ({ topic, times })),
      presses: sorted(this.pressesBy).map(([key, times]) => {
        const [topic = "", control = ""] = key.split(" ");
        return { topic, control, times };
      }),
    };
    this.openedBy = new Map();
    this.pressesBy = new Map();
    this.opened = 0;
    this.presses = 0;
    return use;
  }
}
