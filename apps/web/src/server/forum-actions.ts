// SPDX-License-Identifier: AGPL-3.0-only
// The forms of the forum (P3.42 part B): the readers' and, in /ops, those of
// the people who moderate it. What somebody writes is never in an address.
import {
  FORUM_GROUNDS,
  FORUM_REACHES,
  FORUM_RULES_VERSION,
  isUuid,
  pictureReferences,
} from "@laganda/shared";

import type { ApiCall, FormAction } from "./form-action.ts";
import { safeReturnTo } from "./return-to.ts";

export const text = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};
export const id = (form: FormData, name: string): string | null => {
  const value = text(form, name);
  return isUuid(value) ? value : null;
};
export const chosen = <T extends string>(all: readonly T[], value: string): T | null =>
  all.find((v) => v === value) ?? null;

/** A message in a forum's chat (part C2): text and nothing else, and in no thread. */
export const isMessage = (form: FormData): boolean => text(form, "chat") === "1";

/** The text and the pictures it shows: a picture taken out of the text is not sent. */
const contentOf = (form: FormData) => {
  const body = text(form, "body");
  if (isMessage(form)) return { body, pictures: [] };
  return {
    body,
    pictures: pictureReferences(body).map((p) => ({ id: p.id, alt: p.alt || null })),
  };
};
/** What everybody who writes sends; null when the form is not whole. */
const writtenOf = (form: FormData) => {
  const clientId = id(form, "clientId");
  const clubId = id(form, "clubId");
  return clientId && clubId
    ? {
        clientId,
        clubId,
        ...contentOf(form),
        ...(text(form, "acceptRules") === "1" ? { acceptRules: FORUM_RULES_VERSION } : {}),
      }
    : null;
};
/** The text that is changed; the title only where there is one. */
const changeOf = (form: FormData) => ({
  ...(form.has("title") ? { title: text(form, "title") } : {}),
  ...contentOf(form),
});
const createdThread = (answer: unknown): string | null => {
  const threadId = (answer as { threadId?: unknown } | null)?.threadId;
  return typeof threadId === "string" && isUuid(threadId) ? threadId : null;
};
/** Of any forum: `/forum/<thread>` shows them all. */
const threadPage = (threadId: string | null, done?: string) =>
  `/forum${threadId ? `/${threadId}` : ""}${done ? `?done=${done}` : ""}`;

/** The page of answers it was done on, so that nothing the reader sees moves. */
const samePage = (form: FormData, done?: string) =>
  backTo(form, threadPage(id(form, "threadId")), done);
/** Where the form was, with what has happened. */
export const backTo = (form: FormData, otherwise: string, done?: string) => {
  const page = safeReturnTo(text(form, "back"), otherwise);
  return done ? `${page}${page.includes("?") ? "&" : "?"}done=${done}` : page;
};

/** Something done to one post, seen on the thread's page. */
const onPost = (
  path: string,
  method: ApiCall["method"],
  done: string,
  body?: (form: FormData) => unknown,
): FormAction => ({
  call: (form) => {
    const postId = id(form, "postId");
    const sent = body?.(form);
    if (!postId || sent === null) return null;
    return {
      path: `/api/v1/forum-posts/${postId}${path}`,
      method,
      ...(sent === undefined ? {} : { body: sent }),
    };
  },
  done: (form) => samePage(form, done),
});
const vote = (method: "PUT" | "DELETE"): FormAction => ({
  call: (form) => {
    const threadId = id(form, "threadId");
    return threadId ? { path: `/api/v1/forum-threads/${threadId}/vote`, method } : null;
  },
  done: (form) => samePage(form),
});
const helped = (marks: boolean): FormAction => ({
  call: (form) => {
    const threadId = id(form, "threadId");
    const postId = id(form, "postId");
    return threadId && postId
      ? {
          path: `/api/v1/forum-threads/${threadId}/helped`,
          method: "PUT",
          body: { postId: marks ? postId : null },
        }
      : null;
  },
  done: (form) => samePage(form),
});

export const FORUM_ACTIONS: Record<string, FormAction> = {
  "forum-ask": {
    call: (form) => {
      const forumId = id(form, "forumId");
      const written = writtenOf(form);
      return forumId && written
        ? {
            path: `/api/v1/forums/${forumId}/threads`,
            method: "POST",
            body: { ...written, kind: text(form, "kind"), title: text(form, "title") },
          }
        : null;
    },
    done: (form, result) =>
      threadPage(
        createdThread(result),
        text(form, "kind") === "conversation" ? "written" : "asked",
      ),
  },
  "forum-answer": {
    call: (form) => {
      const threadId = id(form, "threadId");
      const body = writtenOf(form);
      return threadId && body
        ? { path: `/api/v1/forum-threads/${threadId}/posts`, method: "POST", body }
        : null;
    },
    done: (form) => threadPage(id(form, "threadId"), "answered"),
  },
  "forum-vote": vote("PUT"),
  "forum-vote-back": vote("DELETE"),
  "forum-helped": helped(true),
  "forum-helped-not": helped(false),
  "forum-post-update": {
    ...onPost("", "PATCH", "changed", changeOf),
    done: (form) => {
      if (!isMessage(form)) return threadPage(id(form, "threadId"), "changed");
      const chat = id(form, "chatForumId");
      return `${chat ? `/forums/${chat}/chat` : "/forum/mine"}?done=messageChanged`;
    },
  },
  "forum-post-delete": {
    ...onPost("", "DELETE", "deleted"),
    // Of the question nothing is left to read, unless somebody has answered it.
    // In a chat one stays among the messages.
    done: (form) =>
      isMessage(form) ? backTo(form, "/forum/mine", "messageDeleted") : "/forum/mine?done=deleted",
  },
  // Without JavaScript; with it, the same is sent from the page (forum-chat-room.tsx).
  "forum-chat-send": {
    call: (form) => {
      const forumId = id(form, "forumId");
      const clientId = id(form, "clientId");
      return forumId && clientId
        ? {
            path: `/api/v1/forums/${forumId}/chat/messages`,
            method: "POST",
            body: {
              clientId,
              body: text(form, "body"),
              ...(text(form, "acceptRules") === "1" ? { acceptRules: FORUM_RULES_VERSION } : {}),
            },
          }
        : null;
    },
    done: (form) => {
      const forumId = id(form, "forumId");
      return forumId ? `/forums/${forumId}/chat` : "/forums";
    },
  },
  "forum-report": onPost("/reports", "POST", "reported", (form) => {
    const ground = chosen(FORUM_GROUNDS, text(form, "ground"));
    return ground && { ground, body: text(form, "body") || null };
  }),
  "forum-hide-author": onPost("/hidden-author", "PUT", "hidden"),
  "forum-show-author": {
    call: (form) => {
      const hiddenAuthorId = id(form, "hiddenAuthorId");
      return hiddenAuthorId
        ? { path: `/api/v1/me/forum-hidden-authors/${hiddenAuthorId}`, method: "DELETE" }
        : null;
    },
    done: () => "/forum/mine?done=shown",
  },
  "forum-object": {
    call: (form) => {
      const decisionId = id(form, "decisionId");
      return decisionId
        ? {
            path: `/api/v1/me/forum-decisions/${decisionId}/objection`,
            method: "POST",
            body: { body: text(form, "body") },
          }
        : null;
    },
    done: () => "/forum/mine?done=objected",
  },
};

// --- /ops ------------------------------------------------------------------------------------

/** Something about one report, post, decision or answer, by the ID in `field`. */
const moderate = (
  path: (of: string) => string,
  field: string,
  method: ApiCall["method"],
  page: string,
  done: string,
  body?: (form: FormData) => unknown,
): FormAction => ({
  call: (form) => {
    const of = id(form, field);
    const sent = body?.(form);
    if (!of || sent === null) return null;
    return {
      path: `/api/v1/ops/forum/${path(of)}`,
      method,
      ...(sent === undefined ? {} : { body: sent }),
    };
  },
  done: () => `/ops/forum${page}?done=${done}`,
});
export const decided = (form: FormData) => {
  const ground = chosen(FORUM_GROUNDS, text(form, "ground"));
  return ground && { ground, reason: text(form, "reason") };
};

/** Something about one forum on another subject, from the operators' list of them. */
const onSubject = (path: string, done: string, body?: (form: FormData) => unknown): FormAction => ({
  call: (form) => {
    const forumId = id(form, "forumId");
    const sent = body?.(form);
    if (!forumId || sent === null) return null;
    return {
      path: `/api/v1/ops/forum/subjects/${forumId}/${path}`,
      method: "POST",
      ...(sent === undefined ? {} : { body: sent }),
    };
  },
  done: (form) => backTo(form, "/ops/forum/subjects", done),
});

export const OPS_FORUM_ACTIONS: Record<string, FormAction> = {
  "ops-forum-hide": moderate((p) => `posts/${p}/hide`, "postId", "POST", "", "hidden", decided),
  "ops-forum-close": moderate((r) => `reports/${r}/close`, "reportId", "POST", "", "kept"),
  "ops-forum-show": moderate((p) => `posts/${p}/show`, "postId", "POST", "/decisions", "shown"),
  "ops-forum-shut-out": moderate(
    (p) => `posts/${p}/shut-out`,
    "postId",
    "POST",
    "/decisions",
    "shutOut",
    (form) => {
      const why = decided(form);
      return why && { ...why, days: Number(text(form, "days")) || null };
    },
  ),
  "ops-forum-end": moderate(
    (d) => `decisions/${d}/end`,
    "decisionId",
    "POST",
    "/decisions",
    "ended",
  ),
  "ops-forum-objection": moderate(
    (d) => `decisions/${d}/answer`,
    "decisionId",
    "POST",
    "/decisions",
    "answered",
    (form) => {
      const outcome = chosen(["stands", "undone"], text(form, "outcome"));
      return outcome && { outcome, answer: text(form, "answer") };
    },
  ),
  "ops-forum-look": moderate(
    (t) => `answers/${t}`,
    "threadId",
    "POST",
    "/answers",
    "looked",
    (form) => {
      const outcome = chosen(["right", "outdated"], text(form, "outcome"));
      return outcome && { outcome };
    },
  ),
  "ops-forum-write": {
    call: (form) => {
      const clientId = id(form, "clientId");
      const threadId = id(form, "threadId");
      return clientId
        ? {
            path: "/api/v1/ops/forum/posts",
            method: "POST",
            body: {
              clientId,
              ...(threadId ? { threadId } : { title: text(form, "title") }),
              ...contentOf(form),
            },
          }
        : null;
    },
    done: (_form, result) => threadPage(createdThread(result), "published"),
  },
  "ops-forum-update": {
    call: (form) => {
      const postId = id(form, "postId");
      return postId
        ? { path: `/api/v1/ops/forum/posts/${postId}`, method: "PATCH", body: changeOf(form) }
        : null;
    },
    done: (form) => threadPage(id(form, "threadId"), "changed"),
  },
  "ops-forum-delete": {
    call: (form) => {
      const postId = id(form, "postId");
      return postId ? { path: `/api/v1/ops/forum/posts/${postId}`, method: "DELETE" } : null;
    },
    done: () => "/forum?done=deleted",
  },
  // The forums on other subjects (part C1).
  "ops-forum-subjects": {
    call: (form) => {
      const on = chosen(["1", "0"], text(form, "on"));
      return on
        ? {
            path: "/api/v1/ops/forum/subjects",
            method: "PUT",
            body: { on: on === "1", reason: text(form, "reason") },
          }
        : null;
    },
    done: () => "/ops/forum/subjects?done=saved",
  },
  "ops-forums-close": onSubject("close", "subjectClosed", (form) => ({
    reason: text(form, "reason"),
  })),
  "ops-forums-open": onSubject("open", "subjectOpened"),
  "ops-forums-ask": onSubject("moderators", "subjectAsked", (form) => {
    const memberId = id(form, "memberId");
    return memberId && { memberId };
  }),
  "ops-forum-reach": {
    call: (form) => {
      const reach = chosen(FORUM_REACHES, text(form, "reach"));
      return reach
        ? {
            path: "/api/v1/ops/forum",
            method: "PATCH",
            body: { reach, reason: text(form, "reason") },
          }
        : null;
    },
    done: () => "/ops/forum/settings?done=saved",
  },
  "ops-forum-club": {
    call: (form) => {
      const clubId = id(form, "clubId");
      return clubId
        ? {
            path: `/api/v1/ops/forum/clubs/${clubId}`,
            method: "PUT",
            body: {
              tries: text(form, "tries") === "1",
              reason: text(form, "reason"),
              explanation: text(form, "explanation"),
            },
          }
        : null;
    },
    done: () => "/ops/forum/settings?done=saved",
  },
};
