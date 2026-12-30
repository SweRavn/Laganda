// SPDX-License-Identifier: AGPL-3.0-only
// When a chat message that could not be sent is sent again. It keeps the ID
// its sender's browser gave it, so the API stores it once however often it
// arrives.

import type { SendChatMessageInput } from "@laganda/shared";

/** A message on its way to the API. */
export interface OutgoingMessage {
  id: string;
  body: string;
  /** Who is named where in `body` (P3.44); absent: nobody, or refused once and sent as words. */
  mentions?: NonNullable<SendChatMessageInput["mentions"]>;
  replyToId: string | null;
  /** sending; waiting to be sent again; or refused, which only a person can retry. */
  state: "sending" | "waiting" | "refused";
  /** Failed attempts so far. */
  attempts: number;
}

/** An answer from the API other than success. */
export class ApiRefusal extends Error {
  readonly status: number;
  constructor(status: number, detail: string | undefined) {
    super(detail ?? String(status));
    this.status = status;
  }
}

/** Somebody named cannot be named in the chat (any more): the text is then sent as words. */
export const isNotInChat = (error: unknown): boolean =>
  error instanceof ApiRefusal && error.message === "chat_name_not_in_chat";

/** How long a request may take before it counts as failed. */
export const SEND_TIMEOUT_MS = 15_000;

/** The pause before the next attempt: 2, 4, 8 … at most 60 seconds. */
export const retryDelayMs = (attempts: number): number =>
  Math.min(60_000, 1000 * 2 ** Math.max(1, attempts));

/**
 * Worth trying again by itself: no answer (network, timeout), a server
 * error or too many requests. Any other refusal would be the same again.
 */
export const isTemporary = (error: unknown): boolean =>
  !(error instanceof ApiRefusal) ||
  error.status >= 500 ||
  error.status === 408 ||
  error.status === 429;
