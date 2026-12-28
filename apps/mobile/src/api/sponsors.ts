// SPDX-License-Identifier: AGPL-3.0-only
// The sponsors on a club's or a group's page (P3.12). Who is shown them is the
// server's answer: none for a child, for a person of unknown age and while
// acting for a child. Kept as the page is, per person and whom one acts for.

import { useQuery } from "@tanstack/react-query";

import { useSession } from "../state/session.tsx";
import { data, type Schemas, useScope } from "./queries.ts";

export type ShownSponsor = Schemas["ShownSponsors"]["items"][number];

/** Asked for once the page is there, so it never competes with it. */
export function useShownSponsors(clubId: string | undefined, groupId?: string) {
  const { api, personId } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: ["sponsors", clubId, groupId ?? "club", ...scope],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/sponsors/shown", {
          params: { path: { clubId: clubId! }, query: groupId ? { groupId } : {} },
        }),
      ),
    enabled: personId !== null && clubId !== undefined,
  });
}
