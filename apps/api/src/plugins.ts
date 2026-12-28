// SPDX-License-Identifier: AGPL-3.0-only
// The plugins bundled with this installation (P2.7, ADR 0051). The
// configuration's PLUGINS lists which of them are installed (empty: all);
// each club then enables the ones it wants: Sweden's LOK-stöd and Norway's
// samordnet rapportering, the basis of LAM (P2.7 part B); the background
// checks of Sweden and Norway (P2.8), on by default in their country; Swish
// Handel with the club's own agreement (P3.6); the news of
// Riksidrottsförbundet and Norges idrettsforbund, whose sites have no feed
// (P3.19; global sources, not enabled per club); the fake payment provider
// (P3.6) and the fake booking system (P3.15) only outside production.

import type { Plugin } from "@laganda/plugin-api";
import { FAKE_BOOKING_SUFFIX, fakeBooking, FakeBookingSystem } from "@laganda/plugin-fake-booking";
import { fakePayments } from "@laganda/plugin-fake-payments";
import { noBackgroundCheck } from "@laganda/plugin-no-background-check";
import { noLam } from "@laganda/plugin-no-lam";
import { noNifNews } from "@laganda/plugin-no-nif-news";
import { seBackgroundCheck } from "@laganda/plugin-se-background-check";
import { seLok } from "@laganda/plugin-se-lok";
import { seRfNews } from "@laganda/plugin-se-rf-news";
import { seSwish } from "@laganda/plugin-se-swish";

export const BUNDLED_PLUGINS: readonly Plugin[] = [
  seLok,
  noLam,
  seBackgroundCheck,
  noBackgroundCheck,
  seSwish,
  seRfNews,
  noNifNews,
];

/** The plugins of an installation: the fake ones never in production. */
export function bundledPlugins(production: boolean): readonly Plugin[] {
  return production ? BUNDLED_PLUGINS : [...BUNDLED_PLUGINS, fakePayments, fakeBooking];
}

/** A system answered for in this process instead of being called: development's fakes. */
export interface LocalSystem {
  suffix: string;
  /** The system behind one host. */
  handle: (
    host: string,
    request: {
      method: string;
      path: string;
      headers: Readonly<Record<string, string>>;
      body: string;
    },
  ) => Promise<{ status: number; headers: Record<string, string>; body: string }>;
}

/** Hosts under the fake booking system's suffix, at most; each remembers its bookings. */
const FAKE_HOSTS = 50;

const fakes = new Map<string, FakeBookingSystem>();

/** The fake booking system behind a host; the demo data answers in it (seed/steps/bookings.ts). */
export function fakeBookingAt(host: string): FakeBookingSystem {
  let system = fakes.get(host);
  if (!system) {
    if (fakes.size >= FAKE_HOSTS) fakes.clear();
    system = new FakeBookingSystem({ decideAfterMs: 60_000 });
    system.fillWithSchool(120);
    fakes.set(host, system);
  }
  return system;
}

/** The systems this process plays itself: never in production. */
export function localSystems(production: boolean): readonly LocalSystem[] {
  if (production) return [];
  return [
    {
      suffix: FAKE_BOOKING_SUFFIX,
      handle: (host, request) => fakeBookingAt(host).handle(request),
    },
  ];
}
