// SPDX-License-Identifier: AGPL-3.0-only
// Use per day (P3.48 part B, ADR 0109), counted in this process's memory as
// the requests are (platform/http/request-counts.ts): what somebody sends is
// added here and forgotten, and the sums go to the database about once a
// minute. A topic that is not in the list is dropped, a control that is not in
// it becomes "other", so nothing that a client made up is kept or stored.
import {
  type CountUseInput,
  OTHER_CONTROL,
  USE_PLATFORMS,
  type UsePlatform,
} from "@laganda/shared";

import { USE_CONTROLS, USE_TOPICS } from "./use-names.ts";

const TOPICS = new Set(USE_TOPICS);
const CONTROLS = new Set(USE_CONTROLS);
/** Sums kept until the next minute; more kinds than this are not counted. */
export const MOST_SUMS = 5000;

export interface OpenedSum {
  /** UTC. */
  day: string;
  platform: UsePlatform;
  topic: string;
  times: number;
}
export interface PressSum extends OpenedSum {
  control: string;
}
export interface UseSums {
  opened: OpenedSum[];
  presses: PressSum[];
}

let opened = new Map<string, number>();
let presses = new Map<string, number>();

function add(sums: Map<string, number>, key: string, times: number): void {
  const before = sums.get(key);
  if (before === undefined && sums.size >= MOST_SUMS) return;
  sums.set(key, (before ?? 0) + times);
}

/** `platform` is the header's; from anything but the web and the app nothing is counted. */
export function countUse(
  platform: string | string[] | undefined,
  use: CountUseInput,
  now = Date.now(),
): void {
  if (!(USE_PLATFORMS as readonly unknown[]).includes(platform)) return;
  const from = `${new Date(now).toISOString().slice(0, 10)} ${platform as UsePlatform}`;
  for (const { topic, times } of use.opened) {
    if (TOPICS.has(topic)) add(opened, `${from} ${topic}`, times);
  }
  for (const { topic, control, times } of use.presses) {
    if (!TOPICS.has(topic)) continue;
    add(presses, `${from} ${topic} ${CONTROLS.has(control) ? control : OTHER_CONTROL}`, times);
  }
}

/** What has been counted since the last time, which is then forgotten. */
export function takeUse(): UseSums {
  const taken = { opened, presses };
  opened = new Map();
  presses = new Map();
  const row = ([key, times]: [string, number]) => {
    const [day = "", platform, topic = "", control = ""] = key.split(" ");
    return { day, platform: platform as UsePlatform, topic, control, times };
  };
  return {
    opened: [...taken.opened].map((sum) => {
      const { day, platform, topic, times } = row(sum);
      return { day, platform, topic, times };
    }),
    presses: [...taken.presses].map(row),
  };
}

/** Puts back what could not be written, to try once more. */
export function returnUse(use: UseSums): void {
  for (const { day, platform, topic, times } of use.opened)
    add(opened, `${day} ${platform} ${topic}`, times);
  for (const { day, platform, topic, control, times } of use.presses)
    add(presses, `${day} ${platform} ${topic} ${control}`, times);
}
