// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The person's real-time connection while a page is open (P2.1): a ticket
// from the BFF, then events with IDs only. It connects again by itself, with
// longer and longer pauses.
import type { RealtimeServerEvent } from "@laganda/shared";
import { useEffect, useEffectEvent, useState } from "react";

import { sameOriginRealtimeUrl } from "./realtime-url.ts";

/** How long it may be down before the reader is told. */
const OFFLINE_GRACE_MS = 5_000;

export function useRealtime({
  csrf,
  on = true,
  onOpen,
  onEvent,
}: {
  csrf: string;
  /** False: no connection. */
  on?: boolean;
  /** Each time it is up, also again: what was missed is for the page to fetch. */
  onOpen?: (socket: WebSocket) => void;
  onEvent: (event: RealtimeServerEvent) => void;
}): { offline: boolean } {
  const [offline, setOffline] = useState(false);
  const opened = useEffectEvent((socket: WebSocket) => onOpen?.(socket));
  const received = useEffectEvent(onEvent);
  useEffect(() => {
    if (!on) return;
    let closed = false;
    let ws: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let grace: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    const again = () => {
      if (closed) return;
      grace ??= setTimeout(() => setOffline(true), OFFLINE_GRACE_MS);
      attempt++;
      retry = setTimeout(() => void connect(), Math.min(30_000, 1000 * 2 ** attempt));
    };
    const connect = async () => {
      try {
        const response = await fetch("/api/v1/realtime/tickets", {
          method: "POST",
          headers: { accept: "application/json", "x-csrf-token": csrf },
        });
        if (!response.ok) throw new Error("ticket");
        const { url } = (await response.json()) as { url: string };
        if (closed) return;
        const socket = new WebSocket(sameOriginRealtimeUrl(url, window.location));
        ws = socket;
        socket.onopen = () => {
          attempt = 0;
          clearTimeout(grace);
          grace = undefined;
          setOffline(false);
          opened(socket);
        };
        socket.onmessage = (message) =>
          received(JSON.parse(String(message.data)) as RealtimeServerEvent);
        socket.onclose = again;
      } catch {
        again();
      }
    };
    void connect();
    return () => {
      closed = true;
      clearTimeout(grace);
      clearTimeout(retry);
      ws?.close();
    };
  }, [csrf, on]);
  return { offline };
}
