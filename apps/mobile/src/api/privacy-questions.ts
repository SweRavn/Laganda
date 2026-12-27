// SPDX-License-Identifier: AGPL-3.0-only
// Questions to a club about one's personal data (P3.31, ADR 0091): the
// person's own, the conversation, a new one and more to write. Reads are
// cached like the rest (ADR 0040); asking needs a connection.
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useSession } from "../state/session.tsx";
import { data, type Schemas } from "./queries.ts";

type Items<Q extends () => { data?: { pages: { items: unknown[] }[] } | undefined }> = NonNullable<
  ReturnType<Q>["data"]
>["pages"][number]["items"][number];
// As the endpoints answer: the named schemas have the person as a reference
// the generated types cannot read.
export type MyQuestion = Items<typeof useMyQuestions>;
export type QuestionMessage = Items<() => ReturnType<typeof useQuestionMessages>>;
export type NewQuestion = Schemas["AskPrivacyQuestion"] & { clubId: string };

const key = (personId: string | null) => ["me", personId, "privacy-questions"] as const;

export function useMyQuestions() {
  const { api, personId } = useSession();
  return useInfiniteQuery({
    queryKey: [...key(personId), "list"],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) =>
      data(
        await api.GET("/api/v1/me/privacy-cases", {
          params: { query: pageParam ? { cursor: pageParam } : {} },
        }),
      ),
    getNextPageParam: (page) => page.nextCursor ?? null,
    enabled: personId !== null,
  });
}

export function useMyQuestion(clubId: string, caseId: string) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: [...key(personId), clubId, caseId],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/privacy/my-cases/{caseId}", {
          params: { path: { clubId, caseId } },
        }),
      ),
    enabled: personId !== null,
  });
}

/** The conversation, the latest page first. */
export function useQuestionMessages(clubId: string, caseId: string) {
  const { api, personId } = useSession();
  return useInfiniteQuery({
    queryKey: [...key(personId), clubId, caseId, "messages"],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/privacy/my-cases/{caseId}/messages", {
          params: { path: { clubId, caseId }, query: pageParam ? { cursor: pageParam } : {} },
        }),
      ),
    getNextPageParam: (page) => page.nextCursor ?? null,
    enabled: personId !== null,
  });
}

export function useAskQuestion() {
  const { api, personId } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ clubId, ...body }: NewQuestion) =>
      data(
        await api.POST("/api/v1/clubs/{clubId}/privacy/my-cases", {
          params: { path: { clubId } },
          body,
        }),
      ),
    onSuccess: () => client.invalidateQueries({ queryKey: key(personId) }),
  });
}

export function useWriteAgain(clubId: string, caseId: string) {
  const { api, personId } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (text: string) => {
      await api.POST("/api/v1/clubs/{clubId}/privacy/my-cases/{caseId}/messages", {
        params: { path: { clubId, caseId } },
        body: { text },
      });
    },
    onSuccess: () => client.invalidateQueries({ queryKey: key(personId) }),
  });
}
