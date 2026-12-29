// SPDX-License-Identifier: AGPL-3.0-only
// A group's attendance as a grid (P3.40, ADR 0102), kept with the rest of the
// account's cache: without coverage the last one read is shown.

import type { ApiClient } from "@laganda/api-client";
import { onlineManager, useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { PREFETCH_FRESH_MS } from "../state/prefetch.ts";
import { useSession } from "../state/session.tsx";
import { type Schemas, type Scope, useScope } from "./queries.ts";
import { data } from "./response.ts";
import { serverNow } from "./server-clock.ts";

/** How far back the attendance grid looks, as the web does from the start. */
export const ATTENDANCE_GRID_DAYS = 90;

/** The group's attendance as a grid (P3.40): people by sessions; kept for reading offline. */
const attendanceGridQuery = (api: ApiClient, scope: Scope, groupId: string) => ({
  queryKey: ["attendance", "grid", groupId, ...scope] as const,
  queryFn: async ({ pageParam }: { pageParam: string | null }) => {
    const now = serverNow();
    return data(
      await api.GET("/api/v1/groups/{groupId}/attendance/grid", {
        params: {
          path: { groupId },
          query: {
            from: new Date(now - ATTENDANCE_GRID_DAYS * 86_400_000).toISOString(),
            to: new Date(now).toISOString(),
            ...(pageParam ? { cursor: pageParam } : {}),
          },
        },
      }),
    );
  },
  initialPageParam: null as string | null,
  getNextPageParam: (last: Schemas["AttendanceGrid"]) => last.nextCursor,
});
export type AttendanceGridPage = Schemas["AttendanceGrid"];

export function useAttendanceGrid(groupId: string) {
  const { api, personId } = useSession();
  return useInfiniteQuery({
    ...attendanceGridQuery(api, useScope(), groupId),
    enabled: personId !== null,
  });
}

/** From the group's attendance the grid is one tap away: it opens at once. */
export function usePrefetchAttendanceGrid(groupId: string | null) {
  const client = useQueryClient();
  const { api } = useSession();
  const [personId, viewing] = useScope();
  useEffect(() => {
    if (!groupId || !personId || !onlineManager.isOnline()) return;
    void client.prefetchInfiniteQuery({
      ...attendanceGridQuery(api, [personId, viewing], groupId),
      staleTime: PREFETCH_FRESH_MS,
    });
  }, [api, client, groupId, personId, viewing]);
}
