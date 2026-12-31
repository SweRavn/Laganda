// SPDX-License-Identifier: AGPL-3.0-only
// The offline outbox (P1.5, ADR 0035): answers, attendance marks and chat
// messages (P2.1) taken without coverage are TanStack Query mutations that
// pause while offline and run when the phone is online again, one after
// another in the order they were made (one mutation scope). Each is written
// to the account's encrypted store at once, by itself, and is there until
// the API has answered; the paused mutations also follow the query cache.
// Attendance marks are collected per activity first (attendance-outbox.ts).
// Each write carries an Idempotency-Key and the time it was made (a mark its
// own): the API's writes are idempotent by content, marks are ordered by
// that time (a newer mark wins), answers by when they arrive. A
// write the API refuses (a closed deadline, a locked list) is kept as a
// failure with its reason until the user dismisses it. A team cash desk's
// deposit or cost (P3.8) is recorded first and its receipt photos, kept on
// the phone until then, are uploaded and attached afterwards; a claim for
// something bought (P3.9) is sent once its receipt photos are uploaded. An own
// workout (P3.25) is sent as it was written, once per clientId; one done from
// a training programme (P3.38) after the programme, if that waits too. So is a
// follow-up or a message in a development plan (P3.41, development-outbox.ts),
// and a message in a forum's chat (P3.42, forum-chat-outbox.ts).

import { type ApiClient, ApiError } from "@laganda/api-client";
import { type QueryClient, useMutation, useMutationState, useQuery } from "@tanstack/react-query";
import { randomUUID } from "expo-crypto";

import { dropWrite, keepWrite, keptWrites } from "../cache/account-cache.ts";
import {
  applyAttendance,
  type AttendanceWrite,
  isStopped,
  noteSentWith,
  OUTBOX_KEY,
  registerAttendance,
  restoreAttendance,
  settleAttendance,
  staysOnPhone,
  useWaitingAttendance,
} from "./attendance-outbox.ts";
import { type CashDeskEntryWrite, sendCashDeskEntry } from "./cash-desk-receipts.ts";
import {
  DEVELOPMENT,
  type FollowupWrite,
  keepRefused,
  type PlanMessageWrite,
  sendFollowup,
  sendPlanMessage,
} from "./development-outbox.ts";
import {
  type ForumChatWrite,
  keepRefusedChatMessage,
  sendForumChatMessage,
  sentForumChatMessage,
  settledForumChatMessage,
} from "./forum-chat-outbox.ts";
import { programmeIdOnServer } from "./programme-outbox.ts";
import { type PurchaseClaimWrite, sendPurchaseClaim } from "./purchase-claims.ts";
import { retryDelay, shouldRetry } from "./query-client.ts";
import { toServerTime } from "./server-clock.ts";
import { sendWorkout, type WorkoutWrite } from "./workout-outbox.ts";

export { OUTBOX_KEY };
const FAILURES_KEY = ["outbox", "failures"] as const;

export type OutboxWrite =
  | {
      kind: "response";
      activityId: string;
      personId: string;
      /** null withdraws the answer. */
      status: "attending" | "not_attending" | null;
      note?: string | null;
      key: string;
      madeAt: string;
    }
  | {
      /** A chat message (P2.1): its UUIDv7 is chosen here, so a resend never doubles it. */
      kind: "chatMessage";
      clubId: string;
      chatId: string;
      messageId: string;
      body: string;
      /** Who is named where in `body` (P3.44); left out by earlier versions. */
      mentions?: { personId: string; start: number; length: number }[];
      replyToId?: string | null;
      key: string;
      madeAt: string;
    }
  | AttendanceWrite
  | (CashDeskEntryWrite & { key: string; madeAt: string })
  | (PurchaseClaimWrite & { key: string; madeAt: string })
  | (WorkoutWrite & { key: string; madeAt: string })
  | (FollowupWrite & { key: string; madeAt: string })
  | (PlanMessageWrite & { key: string; madeAt: string })
  | (ForumChatWrite & { key: string; madeAt: string });

export interface OutboxFailure {
  key: string;
  kind: OutboxWrite["kind"];
  /** The activity, for answers and marks. */
  activityId?: string;
  /** The problem's detail code (translated with joinErrors), or "failed". */
  code: string;
}

/** Writes without key and time, as the screens make them. */
export type NewOutboxWrite =
  | Omit<Extract<OutboxWrite, { kind: "response" }>, "key" | "madeAt">
  | Omit<Extract<OutboxWrite, { kind: "chatMessage" }>, "key" | "madeAt">
  | Omit<Extract<OutboxWrite, { kind: "attendance" }>, "key" | "madeAt">
  | CashDeskEntryWrite
  | PurchaseClaimWrite
  | WorkoutWrite
  | FollowupWrite
  | PlanMessageWrite
  | ForumChatWrite;

/** Somebody named cannot be named in the chat (any more): the text is then sent as words. */
export const isNotInChat = (error: unknown): boolean =>
  error instanceof ApiError && error.problem?.detail === "chat_name_not_in_chat";

/** Sends one write (also when the outbox replays it after a restart). */
export async function sendWrite(api: ApiClient, write: OutboxWrite): Promise<unknown> {
  const headers = { "idempotency-key": write.key };
  if (write.kind === "cashDeskEntry") return sendCashDeskEntry(api, write);
  if (write.kind === "purchaseClaim") return sendPurchaseClaim(api, write);
  if (write.kind === "workout") return sendWorkout(api, write);
  if (write.kind === "developmentFollowup") return sendFollowup(api, write);
  if (write.kind === "developmentMessage") return sendPlanMessage(api, write);
  if (write.kind === "forumChatMessage") return sendForumChatMessage(api, write);
  if (write.kind === "chatMessage") {
    const { clubId, chatId, messageId: id, body, mentions, replyToId } = write;
    const post = (named: typeof mentions) =>
      api.POST("/api/v1/clubs/{clubId}/chats/{chatId}/messages", {
        params: { path: { clubId, chatId } },
        body: {
          id,
          body,
          ...(named?.length ? { mentions: named } : {}),
          ...(replyToId ? { replyToId } : {}),
        },
      });
    try {
      return (await post(mentions)).data;
    } catch (error) {
      if (!isNotInChat(error)) throw error;
      return (await post(undefined)).data;
    }
  }
  if (write.kind === "attendance") {
    const offset = noteSentWith(write);
    const result = await api.PUT("/api/v1/activities/{activityId}/attendance", {
      params: { path: { activityId: write.activityId } },
      // Corrected times are another body.
      headers: offset ? { "idempotency-key": `${write.key}.${offset}` } : headers,
      body: {
        marks: write.marks.map(({ madeAt, ...m }) => ({
          ...m,
          recordedAt: toServerTime(madeAt ?? write.madeAt),
        })),
        ...(write.correctedReason ? { correctedReason: write.correctedReason } : {}),
      },
    });
    return result.data;
  }
  const path = { activityId: write.activityId, personId: write.personId };
  if (write.status === null) {
    const result = await api.DELETE("/api/v1/activities/{activityId}/responses/{personId}", {
      params: { path },
      headers,
    });
    return result.data;
  }
  const result = await api.PUT("/api/v1/activities/{activityId}/responses/{personId}", {
    params: { path },
    headers,
    // A note given (even empty: null clears it) is sent; left out, the current note stays.
    body: { status: write.status, ...(write.note !== undefined ? { note: write.note } : {}) },
  });
  return result.data;
}

/** A workout with the server's ID of the programme it was done from. */
async function withProgramme(
  client: QueryClient,
  api: ApiClient,
  write: OutboxWrite,
): Promise<OutboxWrite> {
  if (write.kind !== "workout" || !write.workout.programme) return write;
  const { programmeId, sessionId } = write.workout.programme;
  const id = await programmeIdOnServer(client, api, programmeId);
  return {
    ...write,
    workout: { ...write.workout, programme: id ? { programmeId: id, sessionId } : null },
  };
}

/**
 * Registers how outbox writes run, before the persisted cache is restored
 * (paused writes from an earlier run resume with these defaults).
 */
export function registerOutbox(client: QueryClient, api: ApiClient): void {
  registerAttendance(client);
  client.setMutationDefaults(OUTBOX_KEY, {
    mutationFn: async (write: OutboxWrite) => {
      // Never with the login of whoever signed in afterwards.
      if (isStopped(client)) throw new Error("signed out");
      return sendWrite(api, await withProgramme(client, api, write));
    },
    scope: { id: "outbox" },
    // Network failures and 5xx are retried; a refusal (4xx) is final. While
    // offline the writes pause instead (and keep their place in the queue).
    retry: (count, error) => (error instanceof ApiError ? shouldRetry(count, error) : count < 10),
    retryDelay,
    onSuccess: (result, write) => {
      if (write.kind === "forumChatMessage") sentForumChatMessage(client, write, result);
      return write.kind === "attendance"
        ? applyAttendance(client, write, result as Parameters<typeof applyAttendance>[2])
        : undefined;
    },
    onError: (error, write) => {
      if (staysOnPhone(write, error)) return;
      if (write.kind === "developmentFollowup" || write.kind === "developmentMessage")
        keepRefused(client, write, error);
      const code =
        error instanceof ApiError && typeof error.problem?.detail === "string"
          ? error.problem.detail
          : "failed";
      if (write.kind === "forumChatMessage") keepRefusedChatMessage(client, write, error, code);
      client.setQueryData<OutboxFailure[]>(FAILURES_KEY, (list = []) => [
        ...list,
        {
          key: write.key,
          kind: write.kind,
          ...(write.kind === "response" || write.kind === "attendance"
            ? { activityId: write.activityId }
            : {}),
          code,
        },
      ]);
    },
    onSettled: (_data, error, write) => {
      if (write.kind === "attendance") settleAttendance(client, write, error);
      else dropWrite(write.key);
      if (write.kind === "chatMessage") {
        void client.invalidateQueries({ queryKey: ["chat"] });
        void client.invalidateQueries({ queryKey: ["chats"] });
        return;
      }
      if (write.kind === "forumChatMessage") {
        settledForumChatMessage(client, write, error);
        return;
      }
      if (write.kind === "cashDeskEntry") {
        void client.invalidateQueries({ queryKey: ["cashDesk"] });
        return;
      }
      if (write.kind === "purchaseClaim") {
        void client.invalidateQueries({ queryKey: ["expenses"] });
        return;
      }
      if (write.kind === "workout") {
        void client.invalidateQueries({ queryKey: ["myTraining"] });
        return;
      }
      if (write.kind === "developmentFollowup" || write.kind === "developmentMessage") {
        void client.invalidateQueries({ queryKey: [DEVELOPMENT] });
        return;
      }
      void client.invalidateQueries({ queryKey: ["schedule"] });
      void client.invalidateQueries({ queryKey: ["activity", write.activityId] });
      void client.invalidateQueries({ queryKey: ["responses", write.activityId] });
      void client.invalidateQueries({ queryKey: ["attendance", write.activityId] });
      if (write.kind === "attendance")
        void client.invalidateQueries({ queryKey: ["attendance", "grid"] });
    },
  });
}

/** Adds a write to the outbox (sent at once when online). */
export function useOutbox() {
  const mutation = useMutation<unknown, Error, OutboxWrite>({ mutationKey: OUTBOX_KEY });
  return (write: NewOutboxWrite) => {
    const made = { ...write, key: randomUUID(), madeAt: new Date().toISOString() };
    keepWrite(made);
    mutation.mutate(made);
  };
}

/**
 * After the persisted mutations are restored and resumed: what they lack is
 * put last in the queue. That is what was made just before the app died, was
 * on its way then, or was made in an earlier version of the app.
 */
export function restoreWrites(client: QueryClient): void {
  const mutations = client.getMutationCache();
  const queued = new Set(
    mutations
      .findAll({ mutationKey: OUTBOX_KEY })
      .map((m) => (m.state.variables as OutboxWrite | undefined)?.key),
  );
  const missing = (keptWrites() as OutboxWrite[])
    .filter((write) => !queued.has(write.key))
    .sort((a, b) => a.madeAt.localeCompare(b.madeAt));
  const isMarks = (write: OutboxWrite): write is AttendanceWrite =>
    write.kind === "attendance" && !write.correctedReason;
  restoreAttendance(client, missing.filter(isMarks));
  for (const write of missing.filter((w) => !isMarks(w))) {
    mutations
      .build<unknown, Error, OutboxWrite, unknown>(
        client,
        client.defaultMutationOptions({ mutationKey: OUTBOX_KEY }),
      )
      .execute(write)
      .catch(() => undefined);
  }
}

/** Writes not yet sent (waiting for coverage or in flight). */
export function usePendingWrites(): OutboxWrite[] {
  const waiting = useWaitingAttendance();
  const queued = useMutationState({
    filters: { mutationKey: OUTBOX_KEY, status: "pending" },
    select: (m) => m.state.variables as OutboxWrite,
  });
  return waiting.length > 0 ? [...queued, ...waiting] : queued;
}

/** Refused writes, until dismissed. */
export function useOutboxFailures() {
  return useQuery<OutboxFailure[]>({
    queryKey: FAILURES_KEY,
    // Nothing to fetch: a refetch of everything (changed permissions, which
    // is also why a write is refused) must not empty the list, nor the start
    // of the app hide what the last run left.
    enabled: false,
    staleTime: Number.POSITIVE_INFINITY,
    initialData: [],
    initialDataUpdatedAt: 0,
  });
}

/** Whether marks of the activity were refused, and the leader has not dismissed it. */
export const refusedMarks = (client: QueryClient, activityId: string): boolean =>
  (client.getQueryData<OutboxFailure[]>(FAILURES_KEY) ?? []).some(
    (f) => f.kind === "attendance" && f.activityId === activityId,
  );

/** All of them, or those that `seen` picks. */
export function dismissOutboxFailures(
  client: QueryClient,
  seen: (failure: OutboxFailure) => boolean = () => true,
): void {
  client.setQueryData<OutboxFailure[]>(FAILURES_KEY, (old = []) => old.filter((f) => !seen(f)));
}
