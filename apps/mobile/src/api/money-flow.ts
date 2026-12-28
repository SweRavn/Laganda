// SPDX-License-Identifier: AGPL-3.0-only
// Where the money goes in the club (D.2, ADR 0083). Kept on the phone like
// the rest, per person and whom one acts for; what a member may see is the
// server's answer, so when the club limits the page the figures that were
// kept go with the next answer.

import { useQuery } from "@tanstack/react-query";

import { useSession } from "../state/session.tsx";
import { data, type Schemas, useEntitlements, useMyClubs, useScope } from "./queries.ts";

export type MoneyFlow = Schemas["MoneyFlow"];
export type MoneyFlowPart = Schemas["MoneyFlowPart"];

/** An older server does not know the permission, so there is nothing to open. */
export function useHasMoneyFlow(clubId: string): boolean {
  const clubs = useMyClubs();
  const mine = clubs.data?.clubs.find((c) => c.club.id === clubId);
  const permissions: readonly string[] = mine?.permissions ?? [];
  const may = permissions.includes("club.money_flow.read");
  return useEntitlements(clubId, may).data?.features.finance === true && may;
}

export function useMoneyFlow(clubId: string, year: string | null, undivided: boolean) {
  const { api, personId } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: ["money-flow", clubId, ...scope, year ?? "latest", undivided],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/money-flow", {
          params: {
            path: { clubId },
            query: { ...(year ? { year } : {}), ...(undivided ? { undivided: "true" } : {}) },
          },
        }),
      ),
    // Another year or way: what is shown stays until its figures are there,
    // never what the club or somebody else was shown.
    placeholderData: (before, query) =>
      [clubId, ...scope].every((part, i) => query?.queryKey[i + 1] === part) ? before : undefined,
    enabled: personId !== null,
  });
}
