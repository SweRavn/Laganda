// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The conversation in a development plan while it is open (P3.41 part B): says
// how far the reader has read, and shows what others write as it comes.
// Without JavaScript the page is as fresh as the last load.
import { useEffect } from "react";

import { ChatLiveRefresh } from "./chat-live-refresh.tsx";

const PLAN_EVENTS = ["development_plan.changed"];

export function DevelopmentConversationLive({
  planId,
  csrf,
  unread,
}: {
  planId: string;
  csrf: string;
  /** The newest message, when something in the conversation is new to the reader. */
  unread: string | null;
}) {
  useEffect(() => {
    if (!unread) return;
    // Not told: the count stays, and is right the next time.
    void fetch(`/api/v1/development-plans/${planId}/conversation/read`, {
      method: "PUT",
      headers: { "content-type": "application/json", "x-csrf-token": csrf },
      body: JSON.stringify({ messageId: unread }),
    }).catch(() => undefined);
  }, [planId, csrf, unread]);
  return <ChatLiveRefresh csrf={csrf} on={PLAN_EVENTS} />;
}
