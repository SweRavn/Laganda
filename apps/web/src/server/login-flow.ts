// SPDX-License-Identifier: AGPL-3.0-only
// A login on its way (ADR 0005): what it was for waits in Valkey under its
// state, and a cookie says which ones this browser started. Several at a time:
// whoever has two tabs open finishes both, and lands where each was going.

import { valkey } from "./valkey.ts";

export interface LoginFlow {
  verifier: string;
  nonce: string;
  returnTo: string;
  invitation: string | null;
  /** Started by itself after one that could not be finished: not a third time. */
  again?: boolean;
}

export const flowKey = (state: string) => `bff:auth-flow:${state}`;

/** So many logins at a time in one browser; the oldest is forgotten first. */
const MOST_FLOWS = 5;

/** The states in the cookie, the newest first. */
export const flowStates = (cookie: string | undefined): string[] =>
  (cookie ?? "").split(".").filter((state) => /^[A-Za-z0-9_-]{1,100}$/.test(state));

export const withFlow = (cookie: string | undefined, state: string): string =>
  [state, ...flowStates(cookie)].slice(0, MOST_FLOWS).join(".");

/** What is left in the cookie when a login is over; "" when nothing is. */
export const withoutFlow = (cookie: string | undefined, state: string | null): string =>
  flowStates(cookie)
    .filter((other) => other !== state)
    .join(".");

/** The login this browser started last and has not finished. Nothing is taken away. */
export async function newestFlow(cookie: string | undefined): Promise<LoginFlow | null> {
  const states = flowStates(cookie);
  if (states.length === 0) return null;
  const found = (await valkey().mget(states.map(flowKey))).find((raw) => raw !== null);
  return found ? (JSON.parse(found) as LoginFlow) : null;
}

type Going = Pick<LoginFlow, "returnTo" | "invitation">;

const going = (flow: Going | null | undefined): Record<string, string> => ({
  ...(flow ? { returnTo: flow.returnTo } : {}),
  ...(flow?.invitation ? { invitation: flow.invitation } : {}),
});

const path = (page: string, query: Record<string, string>): string =>
  Object.keys(query).length > 0 ? `${page}?${new URLSearchParams(query)}` : page;

/** Starts a login for the same thing; `byItself` when nobody pressed anything. */
export const startAgainPath = (flow: Going | null | undefined, byItself = false): string =>
  path("/auth/login/start", { ...going(flow), ...(byItself ? { again: "1" } : {}) });

/** Our login page with a message (login-message.ts), still knowing where the person was going. */
export const loginPagePath = (
  message: { error: string } | { notice: string },
  flow?: Going | null,
): string => path("/login", { ...message, ...going(flow) });
