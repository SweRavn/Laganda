// SPDX-License-Identifier: AGPL-3.0-only
// What is the same for the whole installation: who hosts it and where its
// source code is (every page's footer), and its map file. The server keeps
// it: a page view costs no request to the API. After half a minute the kept
// answer is still used while a new one is read, so no page ever waits for
// it except the very first. Null while the API has never answered: the page
// still renders.
import {
  type CurrentMap,
  CurrentMapSchema,
  type HostingOrganization,
  HostingOrganizationSchema,
  type SourceResponse,
  SourceResponseSchema,
  type z,
} from "@laganda/shared";

import { apiFetch } from "./api.ts";

export const KEEP_MS = 30_000;

export interface Kept<T> {
  get(): Promise<T | null>;
  /** The next page reads it again (and waits for it). */
  clear(): void;
}

export function keep<T>(load: () => Promise<T | null>, now: () => number = Date.now): Kept<T> {
  let value: T | null = null;
  let until = 0;
  let running: Promise<T | null> | null = null;
  /** Raised by clear(): an answer asked for before it is not kept. */
  let version = 0;
  const read = (): Promise<T | null> => {
    if (running) return running;
    const at = version;
    const reading: Promise<T | null> = load()
      .catch(() => null)
      .then((found) => {
        if (at !== version) return found;
        running = null;
        // Without an answer the last one stays, and is asked for again later.
        value = found ?? value;
        until = now() + KEEP_MS;
        return value;
      });
    running = reading;
    return reading;
  };
  return {
    get() {
      if (value === null && until <= now()) return read();
      if (until <= now()) void read();
      return Promise.resolve(value);
    },
    clear() {
      version += 1;
      value = null;
      until = 0;
      running = null;
    },
  };
}

async function publicMeta<S extends z.ZodType>(
  path: string,
  schema: S,
): Promise<z.infer<S> | null> {
  const res = await apiFetch(path, null);
  return res.ok ? schema.parse(await res.json()) : null;
}

// One for the process: pages and form actions are separate bundles.
const holder = globalThis as {
  __lagandaInstallation?: {
    hosting: Kept<HostingOrganization>;
    source: Kept<SourceResponse>;
    map: Kept<CurrentMap>;
  };
};
const installation = () =>
  (holder.__lagandaInstallation ??= {
    hosting: keep(() => publicMeta("/api/v1/meta/hosting", HostingOrganizationSchema)),
    source: keep(() => publicMeta("/api/v1/meta/source", SourceResponseSchema)),
    map: keep(() => publicMeta("/api/v1/maps/current", CurrentMapSchema)),
  });

export const getHosting = (): Promise<HostingOrganization | null> => installation().hosting.get();
export const getSource = (): Promise<SourceResponse | null> => installation().source.get();
/** The map file that is served now (P3.30), read only by pages with a place. */
export const getCurrentMap = (): Promise<CurrentMap | null> => installation().map.get();
/** After the operators changed it here. */
export const forgetHosting = (): void => installation().hosting.clear();
