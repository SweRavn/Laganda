// SPDX-License-Identifier: AGPL-3.0-only
// Whom the club asks a group's leaders about (P3.40 B, ADR 0102): are they
// still there? An answer needs the network, as the club waits for it.

import type { MemberQuestionAnswer } from "@laganda/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useSession } from "../state/session.tsx";
import { type Schemas, useScope } from "./queries.ts";
import { data } from "./response.ts";

const key = (groupId: string) => ["memberQuestions", groupId] as const;

export function useMemberQuestions(clubId: string | null, groupId: string) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: [...key(groupId), ...useScope()],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/groups/{groupId}/member-questions", {
          params: { path: { clubId: clubId!, groupId }, query: { limit: 100 } },
        }),
      ),
    enabled: clubId !== null && personId !== null,
  });
}

/** The answer shows at once; the list is read again afterwards. */
export function useAnswerMemberQuestion(clubId: string, groupId: string) {
  const { api } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, answer }: { id: string; answer: MemberQuestionAnswer }) => {
      await api.PUT("/api/v1/clubs/{clubId}/groups/{groupId}/member-questions/{questionId}", {
        params: { path: { clubId, groupId, questionId: id } },
        body: { answer },
      });
    },
    onMutate: ({ id, answer }) => {
      client.setQueriesData<Schemas["MemberQuestionPage"]>({ queryKey: key(groupId) }, (page) =>
        page
          ? { ...page, items: page.items.map((q) => (q.id === id ? { ...q, answer } : q)) }
          : page,
      );
    },
    onSettled: () => client.invalidateQueries({ queryKey: key(groupId) }),
  });
}
