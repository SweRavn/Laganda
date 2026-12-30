// SPDX-License-Identifier: AGPL-3.0-only
// A team's matches from a calendar link (P3.43 part A). The list is cached
// like the rest; the link itself goes out once, in a request, and is kept
// nowhere on the phone.
import type { ConnectMatchCalendarInput, DecideMatchEntryInput } from "@laganda/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useSession } from "../state/session.tsx";
import { data, useActivityRefresh, useScope } from "./queries.ts";

const PATH = "/api/v1/groups/{groupId}/match-calendars";

export function useMatchCalendars(groupId: string, enabled = true) {
  const { api } = useSession();
  return useQuery({
    queryKey: ["matchCalendars", groupId, ...useScope()],
    enabled,
    queryFn: async () => data(await api.GET(PATH, { params: { path: { groupId } } })),
  });
}

/** What a calendar holds; stores nothing, here or there. */
export function usePreviewMatchCalendar(groupId: string) {
  const { api } = useSession();
  return useMutation({
    mutationFn: async (body: { address: string } | { token: string; teamName: string }) =>
      data(await api.POST(`${PATH}/preview`, { params: { path: { groupId } }, body })),
    gcTime: 0,
  });
}

/** What a leader does with the team's links: `kind` says which. */
export type MatchCalendarChange =
  | ({ kind: "connect" } & ConnectMatchCalendarInput)
  | { kind: "check"; calendarId: string }
  | { kind: "decide"; calendarId: string; entryId: string; decision: DecideMatchEntryInput }
  | { kind: "remove"; calendarId: string; matches: "keep" | "remove" };

export function useChangeMatchCalendar(groupId: string) {
  const { api } = useSession();
  const client = useQueryClient();
  const refresh = useActivityRefresh();
  return useMutation({
    mutationFn: async (change: MatchCalendarChange) => {
      if (change.kind === "connect") {
        const { kind: _, ...rest } = change;
        await api.POST(PATH, {
          params: { path: { groupId } },
          body: { ...rest, leaveOut: rest.leaveOut ?? [] },
        });
        return;
      }
      const path = { groupId, calendarId: change.calendarId };
      if (change.kind === "check") {
        await api.POST(`${PATH}/{calendarId}/check`, { params: { path } });
      } else if (change.kind === "decide") {
        await api.POST(`${PATH}/{calendarId}/entries/{entryId}/decision`, {
          params: { path: { ...path, entryId: change.entryId } },
          body: change.decision,
        });
      } else {
        await api.DELETE(`${PATH}/{calendarId}`, {
          params: { path, query: { matches: change.matches } },
        });
      }
    },
    // Also after a refusal: what the screen shows had changed meanwhile.
    onSettled: () => {
      refresh();
      return client.invalidateQueries({ queryKey: ["matchCalendars", groupId] });
    },
  });
}
