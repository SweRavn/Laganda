// SPDX-License-Identifier: AGPL-3.0-only
// What the phone keeps of requests to move a match (P3.42 part D), and how it
// goes. A leader's own words may say something about a person (R1 of
// docs/dpia-moving-matches.md): they are here only while the request runs, in
// the account's encrypted cache. Used at the app's start, so it stays small.
import type { AskedMatchMove, MatchMove, MatchMoveStatus } from "@laganda/shared";
import type { QueryClient } from "@tanstack/react-query";

import { dropOldMatchMoveDrafts } from "../cache/account-cache.ts";

export const MATCH_MOVES = "matchMoves";
type Scope = readonly [string | null, string];

export const moveKeys = {
  /** Asking about a match of one's own team: a MatchMoveStatus. */
  status: (scope: Scope, activityId: string) =>
    [MATCH_MOVES, "status", activityId, ...scope] as const,
  /** What a team is asked, and one of them. */
  list: (scope: Scope, groupId: string) => [MATCH_MOVES, "list", groupId, ...scope] as const,
  asked: (scope: Scope, askId: string) => [MATCH_MOVES, "asked", askId, ...scope] as const,
  /** Looked up while asking, and not kept on the phone. */
  check: (scope: Scope, activityId: string, startsAt: string) =>
    [MATCH_MOVES, "check", activityId, startsAt, ...scope] as const,
  search: (scope: Scope, activityId: string, q: string) =>
    [MATCH_MOVES, "search", activityId, q, ...scope] as const,
};

/** Agreed on or still answered: the server says the same when it has closed it. */
export const isRunning = (
  move: Pick<MatchMove, "state" | "expiresAt">,
  now = Date.now(),
): boolean =>
  (move.state === "open" || move.state === "applying") && Date.parse(move.expiresAt) > now;

export const isOpen = (move: Pick<MatchMove, "state" | "expiresAt">, now = Date.now()): boolean =>
  move.state === "open" && isRunning(move, now);

/** Without the words, once they have done what they were for. */
export const withoutOldWords = <T extends Pick<MatchMove, "state" | "expiresAt" | "words">>(
  move: T,
  now = Date.now(),
): T => (move.words !== null && !isRunning(move, now) ? { ...move, words: null } : move);

/** As it is kept: a link is shown once, by the screen that made it, and never stored. */
export const asKept = (status: MatchMoveStatus, now = Date.now()): MatchMoveStatus => ({
  ...status,
  move: status.move && {
    ...withoutOldWords(status.move, now),
    teams: status.move.teams.map((team) => (team.link ? { ...team, link: null } : team)),
  },
});

/** At the start and whenever the app is opened: words and drafts whose time has passed. */
export function forgetWhatIsOver(client: QueryClient, now = Date.now()): void {
  const kept = { queryKey: [MATCH_MOVES] };
  for (const { queryKey, state } of client.getQueryCache().findAll(kept)) {
    const set = (data: unknown) =>
      // As old as it was: only something has been taken away.
      client.setQueryData(queryKey, data, { updatedAt: state.dataUpdatedAt });
    if (queryKey[1] === "status") {
      const status = state.data as MatchMoveStatus | undefined;
      const move = status?.move && withoutOldWords(status.move, now);
      if (move && move !== status.move) set({ ...status, move });
    } else if (queryKey[1] === "asked") {
      const asked = state.data as AskedMatchMove | null | undefined;
      const left = asked && withoutOldWords(asked, now);
      if (left && left !== asked) set(left);
    }
  }
  dropOldMatchMoveDrafts(now);
}

/** Of requests that are over, or that may be: they are read again when opened. */
export function forgetWords(client: QueryClient, askId: string): void {
  client.setQueriesData<AskedMatchMove | null>(
    { queryKey: [MATCH_MOVES, "asked", askId] },
    (asked) => asked && { ...asked, words: null },
  );
}

/** A notice has come: what it is about is read again, and a match may have moved. */
export function noteMatchMove(client: QueryClient, link: string): void {
  const about =
    /^\/(?:activities\/[0-9a-f-]{36}\/move|groups\/[0-9a-f-]{36}\/match-moves\/([0-9a-f-]{36}))(?:\?|$)/.exec(
      link,
    );
  if (!about) return;
  const askId = about[1];
  if (askId) {
    const shown = client
      .getQueryCache()
      .findAll({ queryKey: [MATCH_MOVES, "asked", askId], type: "active" });
    // The request may be over, and nobody is looking at it.
    if (shown.length === 0) forgetWords(client, askId);
  }
  for (const key of [MATCH_MOVES, "activity", "group"])
    void client.invalidateQueries({ queryKey: [key] });
}
