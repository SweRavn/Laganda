// SPDX-License-Identifier: AGPL-3.0-only
// Clubs with the same activity nearby (P3.42 part A, ADR 0104): a page at a
// time, kept on the phone like the rest.

import type { NEARBY_WITHIN } from "@laganda/shared";
import { useInfiniteQuery } from "@tanstack/react-query";

import { hasFeature } from "../state/client-info.ts";
import { useSession } from "../state/session.tsx";
import { data, type Schemas, useClientInfo, useScope } from "./queries.ts";

export type NearbyClub = Schemas["NearbyClub"];
export type NearbyWithin = (typeof NEARBY_WITHIN)[number];

/** An older server has no such list, so there is nothing to open. */
export const useHasNearbyClubs = () => hasFeature(useClientInfo().data, "clubs.nearby");

export function useNearbyClubs(clubId: string, activity: string | null, within: NearbyWithin) {
  const { api, personId } = useSession();
  const scope = useScope();
  return useInfiniteQuery({
    queryKey: ["nearby-clubs", clubId, ...scope, activity ?? "first", within],
    queryFn: async ({ pageParam }) =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/nearby-clubs", {
          params: {
            path: { clubId },
            query: {
              within: String(within) as `${NearbyWithin}`,
              ...(activity ? { activity } : {}),
              ...(pageParam ? { cursor: pageParam } : {}),
            },
          },
        }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    // Another activity or distance: the choices stay while the answer comes,
    // never another club's or person's.
    placeholderData: (before, query) =>
      [clubId, ...scope].every((part, i) => query?.queryKey[i + 1] === part) ? before : undefined,
    enabled: personId !== null,
  });
}
