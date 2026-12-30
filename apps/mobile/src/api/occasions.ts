// SPDX-License-Identifier: AGPL-3.0-only
// Temporary groups (P3.39 part C, ADR 0101): a group's teams and last day, and
// a team's questions about being in one. Reads are cached; every change needs
// the network, as others wait for it, and its answer is what is shown next.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useSession } from "../state/session.tsx";
import { type Schemas, useScope } from "./queries.ts";
import { data } from "./response.ts";

type Occasion = Schemas["Occasion"];

const occasionKey = (groupId: string) => ["group", groupId, "occasion"] as const;
const teamKey = (teamId: string) => ["group", teamId, "occasions"] as const;

/** The teams in it and its last day; only for those who see its activities. */
export function useOccasion(groupId: string, enabled = true) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: [...occasionKey(groupId), ...useScope()],
    queryFn: async () =>
      data(await api.GET("/api/v1/groups/{groupId}/occasion", { params: { path: { groupId } } })),
    enabled: enabled && personId !== null,
  });
}

/** What a team is in or asked to be in, for its leaders. */
export function useGroupOccasions(teamId: string, enabled = true) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: [...teamKey(teamId), ...useScope()],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/groups/{groupId}/occasions", {
          params: { path: { groupId: teamId } },
        }),
      ),
    enabled: enabled && personId !== null,
  });
}

/** The lists where a temporary group comes or goes. */
function useListsChanged() {
  const client = useQueryClient();
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: ["groups"] }),
      client.invalidateQueries({ queryKey: ["club"] }),
      client.invalidateQueries({ queryKey: ["schedule"] }),
      client.invalidateQueries({ queryKey: ["group"] }),
    ]);
}

export function useCreateOccasion(clubId: string) {
  const { api } = useSession();
  const changed = useListsChanged();
  return useMutation({
    mutationFn: async (body: { name: string; lastDay: string; groupIds: string[] }) =>
      data(
        await api.POST("/api/v1/clubs/{clubId}/occasions", { params: { path: { clubId } }, body }),
      ),
    onSuccess: changed,
  });
}

export type OccasionChange =
  | { kind: "lastDay"; lastDay: string }
  | { kind: "add"; groupIds: string[] }
  | { kind: "remove"; memberGroupId: string };

/** Its last day and its teams, for those who manage it. */
export function useChangeOccasion(groupId: string) {
  const { api } = useSession();
  const client = useQueryClient();
  const changed = useListsChanged();
  return useMutation({
    mutationFn: async (change: OccasionChange): Promise<Occasion> => {
      if (change.kind === "lastDay")
        return data(
          await api.PATCH("/api/v1/groups/{groupId}/occasion", {
            params: { path: { groupId } },
            body: { lastDay: change.lastDay },
          }),
        );
      if (change.kind === "add")
        return data(
          await api.POST("/api/v1/groups/{groupId}/occasion/groups", {
            params: { path: { groupId } },
            body: { groupIds: change.groupIds },
          }),
        );
      return data(
        await api.DELETE("/api/v1/groups/{groupId}/occasion/groups/{memberGroupId}", {
          params: { path: { groupId, memberGroupId: change.memberGroupId } },
        }),
      );
    },
    onSuccess: (now) => {
      client.setQueriesData<Occasion>({ queryKey: occasionKey(groupId) }, (old) =>
        old ? now : old,
      );
      return changed();
    },
  });
}

/** A team's yes or no, or that it leaves. */
export function useAnswerOccasion(teamId: string) {
  const { api } = useSession();
  const client = useQueryClient();
  const changed = useListsChanged();
  return useMutation({
    mutationFn: async ({
      occasionId,
      answer,
    }: {
      occasionId: string;
      answer: "yes" | "no" | "leave";
    }) => {
      const params = { path: { groupId: teamId, occasionId } };
      const path = "/api/v1/groups/{groupId}/occasions/{occasionId}";
      return answer === "leave"
        ? data(await api.DELETE(path, { params }))
        : data(await api.PUT(path, { params, body: { answer } }));
    },
    onSuccess: (now) => {
      client.setQueriesData<typeof now>({ queryKey: teamKey(teamId) }, (old) => (old ? now : old));
      return changed();
    },
    // A question that is gone (taken back, too old): read what there is now.
    onError: () => client.invalidateQueries({ queryKey: teamKey(teamId) }),
  });
}
