// SPDX-License-Identifier: AGPL-3.0-only
// TanStack Query for the app: cached data is shown at once and refreshed in
// the background; requests pause while offline (NetInfo) and refetch when the
// app comes back to the foreground. A 429 is retried after its Retry-After;
// other client errors are not retried.

import { ApiError } from "@laganda/api-client";
import NetInfo, { NetInfoStateType } from "@react-native-community/netinfo";
import {
  focusManager,
  MutationCache,
  onlineManager,
  type Query,
  QueryCache,
  QueryClient,
} from "@tanstack/react-query";
import { AppState, type AppStateStatus } from "react-native";

import { BUILD_VARIANT } from "../config.ts";
import { DEVELOPMENT } from "./development-outbox.ts";
import { MATCH_MOVES } from "./match-moves-cache.ts";
import { noteResult } from "./server-status.ts";

let wired = false;
function wireOnlineAndFocus() {
  if (wired) return;
  wired = true;
  onlineManager.setEventListener((setOnline) =>
    NetInfo.addEventListener((state) => {
      // Offline is no network. Android's "internet reachable" check fails
      // behind proxies, VPNs and emulators while the network works; whether
      // Laganda's server answers is told apart (server-status.ts).
      setOnline(state.isConnected !== false && state.type !== NetInfoStateType.none);
    }),
  );
  focusManager.setEventListener((handleFocus) => {
    const subscription = AppState.addEventListener("change", (state: AppStateStatus) => {
      handleFocus(state === "active");
    });
    return () => subscription.remove();
  });
}

/** "Name: message" of an error, for diagnostics in development builds. */
export function errorSummary(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError) {
    if (error.status === 429) return failureCount < 3;
    if (error.status < 500) return false;
  }
  return failureCount < 2;
}

export function retryDelay(attempt: number, error: unknown): number {
  if (error instanceof ApiError && error.status === 429 && error.retryAfter) {
    return error.retryAfter * 1000;
  }
  return Math.min(1000 * 2 ** attempt, 15_000);
}

/** The first part of the keys of others' workouts, as a leader gets them (workout-sharing.ts). */
export const SHARED_WITH_ME = "sharedWorkouts";

/** The first part of the keys of what a leader reads and writes of given programmes (given-programmes.ts). */
export const GIVEN_PROGRAMMES = "givenProgrammes";

/**
 * The first part of the keys of what friends in "Min träning" show and write
 * (training-friends.ts, P3.25 part E). Here, as the app's start needs only the name.
 */
export const TRAINING_FRIENDS = "trainingFriends";

/** An answer that there is nothing, alone or as the first page, or an empty list. */
const isNothing = (data: unknown): boolean =>
  data === null ||
  (Array.isArray(data) && data.length === 0) ||
  (data as { pages?: unknown[] }).pages?.[0] === null;

/**
 * What a guardian reads of a friend's programme that a child has added (P3.38
 * part C): the child's own phone has it, not the guardian's.
 */
const isWardsFromFriend = ({ queryKey, state }: Pick<Query, "queryKey" | "state">): boolean => {
  const [area, what, of, me] = queryKey;
  if (area !== "myTraining") return false;
  if (what === "programme") {
    const programme = state.data as { personId: string; fromFriend?: unknown } | null | undefined;
    return !!programme?.fromFriend && programme.personId !== me;
  }
  return (
    what === "programmes" &&
    of !== me &&
    !!(state.data as { items?: { fromFriend?: unknown }[] } | undefined)?.items?.some(
      (i) => i.fromFriend,
    )
  );
};

/** Which answers are written to the account's cache on the phone. */
export const keptOnPhone = (query: Pick<Query, "queryKey" | "state">): boolean =>
  query.state.status === "success" &&
  // Kept by itself, for every account (cache/help.ts).
  query.queryKey[0] !== "help" &&
  // Others' workouts are there only while a leader looks (P3.25 part D).
  query.queryKey[0] !== SHARED_WITH_ME &&
  // So are friends' workouts, what the two write (part E) and programmes given (P3.38 part C).
  query.queryKey[0] !== TRAINING_FRIENDS &&
  !isWardsFromFriend(query) &&
  // So is what a leader reads of a programme for one person (P3.38 part B).
  query.queryKey[0] !== GIVEN_PROGRAMMES &&
  // A leader's draft in a development plan is on the server, for its 14 days (P3.41).
  !(query.queryKey[0] === DEVELOPMENT && query.queryKey[1] === "draft") &&
  // What somebody has searched for in the forum, or is about to ask (P3.42).
  !(query.queryKey[0] === "forum" && query.queryKey[1] === "search") &&
  // That a forum, or something in it, is not there for one any more.
  !(query.queryKey[0] === "forum" && isNothing(query.state.data)) &&
  // What a leader looks up while asking to move a match, and that a request is not there.
  !(
    query.queryKey[0] === MATCH_MOVES &&
    (query.queryKey[1] === "check" || query.queryKey[1] === "search" || isNothing(query.state.data))
  ) &&
  // An invitation's lookup has its secret in the key (P3.2): never stored.
  !(query.queryKey[0] === "joining" && query.queryKey[1] === "invitation");

export function createQueryClient(): QueryClient {
  wireOnlineAndFocus();
  return new QueryClient({
    // Development and preview builds: why a request failed, in logcat / the
    // console (error name and message, never response data).
    queryCache: new QueryCache({
      onSuccess: () => noteResult(null),
      onError: (error, query) => {
        noteResult(error);
        if (BUILD_VARIANT === "production") return;
        console.warn(`Laganda: query ${String(query.queryKey[0])} failed: ${errorSummary(error)}`);
      },
    }),
    mutationCache: new MutationCache({
      onSuccess: () => noteResult(null),
      onError: (error) => noteResult(error),
    }),
    defaultOptions: {
      queries: {
        staleTime: 60_000,
        // Keep cached data for offline use as long as the persisted cache lives.
        gcTime: 30 * 24 * 60 * 60 * 1000,
        retry: shouldRetry,
        retryDelay,
        networkMode: "offlineFirst",
      },
    },
  });
}
