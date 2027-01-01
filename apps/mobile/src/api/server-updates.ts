// SPDX-License-Identifier: AGPL-3.0-only
// Updates of the server (P3.26 part E, ADR 0084), for its operators. While
// one is under way the server is asked every few seconds, also when it does
// not answer: it is away for a moment when the new version starts.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { testServerUrl } from "../server.ts";
import { useSession } from "../state/session.tsx";
import { data } from "./queries.ts";

const EVERY_MS = 5_000;

export function useServerUpdates() {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["server-updates", personId],
    queryFn: async () => data(await api.GET("/api/v1/ops/server-updates")),
    enabled: personId !== null,
    refetchInterval: (query) => {
      const request = query.state.data?.request;
      return request && request.finishedAt === null ? EVERY_MS : false;
    },
  });
}

/**
 * The rest of the server (part E2): whether its services and its machine wait
 * for something. The app shows it and the web does it. Asked again every few
 * seconds while something is under way, as the versions are.
 */
export function useServerMaintenance() {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["server-maintenance", personId],
    queryFn: async () => data(await api.GET("/api/v1/ops/server-maintenance")),
    enabled: personId !== null,
    refetchInterval: (query) => {
      const request = query.state.data?.request;
      return request && request.finishedAt === null ? EVERY_MS : false;
    },
  });
}

/**
 * What the test server runs right now, from itself: a public question without
 * a login. Null when the app has no address of one; it does not answer: false.
 */
export function useTestServerVersion() {
  const { personId } = useSession();
  return useQuery({
    queryKey: ["test-server-version"],
    queryFn: () => (testServerUrl ? askTestServer(testServerUrl) : null),
    enabled: personId !== null,
    staleTime: 30_000,
  });
}

async function askTestServer(url: string): Promise<{ version: string } | false> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 10_000);
  try {
    const response = await fetch(`${url}/api/v1/meta/test-server`, {
      credentials: "omit",
      signal: stop.signal,
    });
    if (!response.ok) return false;
    const answer = (await response.json()) as { version?: unknown };
    return typeof answer.version === "string" ? { version: answer.version.slice(0, 60) } : false;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function useRequestServerUpdate() {
  const { api, personId } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (body: { version: string; urgent: boolean; reason: string }) =>
      data(await api.POST("/api/v1/ops/server-updates", { body })),
    // Also when it was refused: something has changed since the list was read.
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: ["server-updates", personId] }),
        client.invalidateQueries({ queryKey: ["server-maintenance", personId] }),
      ]),
  });
}
