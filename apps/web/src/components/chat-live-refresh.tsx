// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// Keeps a server-rendered chat list fresh (P2.1, "Mina chattar"): opens the
// real-time connection and refreshes the page when the person's chats or a
// chat's messages change (debounced). Without JavaScript the list is as
// fresh as the last load.
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

import { useRealtime } from "./realtime.ts";

const CHAT_EVENTS = ["message.created", "chats.changed", "chat.updated", "message.updated"];

export function ChatLiveRefresh({
  csrf,
  on = CHAT_EVENTS,
}: {
  csrf: string;
  /** The events that refresh the page. */
  on?: readonly string[];
}) {
  const router = useRouter();
  const refresh = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(refresh.current), []);
  useRealtime({
    csrf,
    onEvent: ({ type }) => {
      if (!on.includes(type)) return;
      clearTimeout(refresh.current);
      refresh.current = setTimeout(() => router.refresh(), 400);
    },
  });
  return null;
}
