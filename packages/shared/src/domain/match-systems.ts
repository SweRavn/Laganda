// SPDX-License-Identifier: AGPL-3.0-only
// The systems in which federations plan their series, recognised by the
// address of the calendar somebody pastes (ADR 0105 decision 2). A calendar
// from anywhere else works all the same, without a guide of its own.
//
// This is the only place in the code where such a system is named. Another
// one is an entry here, and its guide in the messages
// (`matchCalendar.guides.<key>`, written with `steps`).

export interface MatchSystem {
  key: string;
  /** As it calls itself, in every language. */
  name: string;
  /** Its calendars come from these domains, or from hosts below them. */
  domains: readonly string[];
  /** How many steps its guide has: `matchCalendar.guides.<key>.<n>`, from 1. */
  steps: number;
}

export const MATCH_SYSTEMS: readonly MatchSystem[] = [
  { key: "profixio", name: "Profixio", domains: ["profixio.com"], steps: 4 },
];

/** The system a calendar on this host comes from, or null: some other calendar. */
export function matchSystemOf(host: string): MatchSystem | null {
  const at = host.toLowerCase();
  return MATCH_SYSTEMS.find((s) => s.domains.some((d) => at === d || at.endsWith(`.${d}`))) ?? null;
}

/** What to call where the matches come from: the system's name, else the host. */
export const matchSystemName = (host: string): string => matchSystemOf(host)?.name ?? host;
