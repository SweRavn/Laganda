// SPDX-License-Identifier: AGPL-3.0-only
// Help pages kept on the phone (P3.14), so that they open without coverage.
// They are public and the same for everyone, so they are kept apart from an
// account's encrypted cache: a login or an update of the app keeps them.

import { createMMKV, type MMKV } from "react-native-mmkv";

import { named } from "../server.ts";

let storage: MMKV | undefined;
const kept = () => (storage ??= createMMKV({ id: named("help") }));

export interface KeptHelp {
  /** When it was fetched (ms). */
  at: number;
  content: unknown;
}

export function readKeptHelp(key: string): KeptHelp | null {
  const text = kept().getString(key);
  if (!text) return null;
  try {
    const { at, content } = JSON.parse(text) as Partial<KeptHelp>;
    return typeof at === "number" ? { at, content } : null;
  } catch {
    return null;
  }
}

let version = 0;
/** Another number when something has been kept since. */
export const keptVersion = (): number => version;

export function keepHelp(key: string, help: KeptHelp): void {
  version += 1;
  kept().set(key, JSON.stringify(help));
}
