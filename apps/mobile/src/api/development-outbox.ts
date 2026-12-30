// SPDX-License-Identifier: AGPL-3.0-only
// A follow-up in somebody's development plan (P3.41, ADR 0103) on its way out
// of the outbox (outbox.ts). Its `clientId` is chosen here, so what was written
// without coverage can be sent twice and is there once. One that the server
// refuses goes back to the field it was written in: nobody has to write it
// again. When the plan is not there for the writer any more, nothing is kept.

import { type ApiClient, ApiError } from "@laganda/api-client";
import type { QueryClient } from "@tanstack/react-query";

export interface FollowupWrite {
  kind: "developmentFollowup";
  planId: string;
  followup: {
    /** UUIDv7 (chat-ids.ts). */
    clientId: string;
    text: string;
    /** The day it is about: it may be sent on another. */
    day: string;
    goalId: string | null;
  };
}

/** The words of a follow-up that was refused, until they are sent or thrown away. */
export interface RefusedFollowup {
  text: string;
  goalId: string | null;
}

/** The first part of the keys of everything about development plans. */
export const DEVELOPMENT = "development";
export const refusedKey = (planId: string) => [DEVELOPMENT, "refused", planId] as const;

export async function sendFollowup(
  api: ApiClient,
  { planId, followup, key }: FollowupWrite & { key: string },
): Promise<unknown> {
  const sent = await api.POST("/api/v1/development-plans/{planId}/followups", {
    params: { path: { planId } },
    headers: { "idempotency-key": key },
    body: followup,
  });
  return sent.data;
}

export function keepRefused(client: QueryClient, write: FollowupWrite, error: unknown): void {
  if (error instanceof ApiError && error.status === 404) return;
  const { text, goalId } = write.followup;
  client.setQueryData<RefusedFollowup>(refusedKey(write.planId), { text, goalId });
}
