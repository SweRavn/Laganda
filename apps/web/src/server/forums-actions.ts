// SPDX-License-Identifier: AGPL-3.0-only
// The forms of the forums on any subject (P3.42 part C1): starting one, being
// in it and looking after it. What is written there goes through
// forum-actions.ts, as in the forum about the product. A forum that one is no
// longer in may not be there for one any more: those go back to the list.
import { FORUM_ENTRIES, isUuid } from "@laganda/shared";

import type { ApiCall, FormAction } from "./form-action.ts";
import { backTo, chosen, decided, id, isMessage, text } from "./forum-actions.ts";

const orNull = (form: FormData, name: string) => text(form, name) || null;
const list = (done: string) => `/forums?done=${done}`;
const forumPage = (form: FormData, done: string) => {
  const forumId = id(form, "forumId");
  return forumId ? `/forums/${forumId}?done=${done}` : list(done);
};
const chatPage = (form: FormData, done?: string) => {
  const forumId = id(form, "forumId");
  return forumId ? `/forums/${forumId}/chat${done ? `?done=${done}` : ""}` : "/forums";
};
/** A switch, saved with one tap. */
const onOrOff = (form: FormData) => {
  const on = chosen(["1", "0"], text(form, "on"));
  return on && { on: on === "1" };
};
const inPlace = (done: string) => (form: FormData) => backTo(form, "/forums", done);
/** A message in the chat is not called a post. */
const postOrMessage = (post: string, message: string) => (form: FormData) =>
  inPlace(isMessage(form) ? message : post)(form);

/** Something about one forum; `about`: the field with the ID that belongs in the path. */
const onForum = (
  method: ApiCall["method"],
  path: string | ((of: string) => string),
  done: string | FormAction["done"],
  { about, body }: { about?: string; body?: (form: FormData) => unknown } = {},
): FormAction => ({
  call: (form) => {
    const forumId = id(form, "forumId");
    const of = about ? id(form, about) : "";
    const sent = body?.(form);
    if (!forumId || of === null || sent === null) return null;
    return {
      path: `/api/v1/forums/${forumId}${typeof path === "string" ? path : path(of)}`,
      method,
      ...(sent === undefined ? {} : { body: sent }),
    };
  },
  done: typeof done === "string" ? inPlace(done) : done,
});

/** What a forum is about, as it is written in both forms. */
const aboutOf = (form: FormData) => ({
  name: text(form, "name"),
  description: text(form, "description"),
  activity: orNull(form, "activity"),
  district: orNull(form, "district"),
});

export const FORUMS_ACTIONS: Record<string, FormAction> = {
  "forums-start": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const entry = chosen(FORUM_ENTRIES, text(form, "entry"));
      const moderatorPersonId = id(form, "moderatorPersonId");
      return clubId && entry
        ? {
            path: `/api/v1/clubs/${clubId}/forums`,
            method: "POST",
            body: { ...aboutOf(form), entry, ...(moderatorPersonId ? { moderatorPersonId } : {}) },
          }
        : null;
    },
    done: (_form, result) => {
      const forumId = (result as { id?: unknown } | null)?.id;
      return typeof forumId === "string" && isUuid(forumId)
        ? `/forums/${forumId}?done=started`
        : list("started");
    },
  },
  "forums-join": onForum(
    "PUT",
    "/membership",
    (form, result) =>
      forumPage(
        form,
        (result as { result?: unknown } | null)?.result === "asked" ? "requested" : "joined",
      ),
    {
      body: (form) => {
        const clubId = id(form, "clubId");
        return clubId && { clubId };
      },
    },
  ),
  "forums-leave": onForum("DELETE", "/membership", () => list("left")),
  "forums-request-back": onForum("DELETE", "/membership", "requestBack"),
  "forums-answer-naming": onForum(
    "POST",
    "/moderators/answer",
    (form) => (text(form, "accept") === "1" ? forumPage(form, "moderating") : list("saidNo")),
    {
      body: (form) => {
        const accept = chosen(["1", "0"], text(form, "accept"));
        return accept && { accept: accept === "1" };
      },
    },
  ),
  // The chat for its members (part C2): one's own place in it.
  "forums-chat-join": onForum("PUT", "/chat/membership", (form) => chatPage(form, "chatJoined")),
  "forums-chat-leave": onForum("DELETE", "/chat/membership", (form) => forumPage(form, "chatLeft")),
  "forums-chat-notices": onForum("PUT", "/chat/notices", "saved", { body: onOrOff }),
  "forums-chat-read": onForum("PUT", "/chat/read", (form) => chatPage(form), {
    body: (form) => {
      const messageId = id(form, "messageId");
      return messageId && { messageId };
    },
  }),
  "forums-decline-invitation": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const invitationId = id(form, "invitationId");
      return clubId && invitationId
        ? {
            path: `/api/v1/clubs/${clubId}/forum-invitations/${invitationId}/decline`,
            method: "POST",
          }
        : null;
    },
    done: () => list("declined"),
  },

  // Whoever moderates it.
  "forums-change": onForum("PATCH", "", "saved", { body: aboutOf }),
  "forums-entry": onForum("PATCH", "", "saved", {
    body: (form) => {
      const entry = chosen(FORUM_ENTRIES, text(form, "entry"));
      return entry && { entry };
    },
  }),
  "forums-chat-turn": onForum(
    "PUT",
    "/chat",
    (form) => inPlace(text(form, "on") === "1" ? "chatOn" : "chatOff")(form),
    { body: onOrOff },
  ),
  "forums-close": onForum("POST", "/close", "closedNow"),
  "forums-open": onForum("POST", "/open", "openedNow"),
  "forums-delete": onForum("DELETE", "", () => list("forumDeleted")),
  "forums-ask-moderator": onForum("POST", "/moderators", "askedToModerate", {
    body: (form) => {
      const memberId = id(form, "memberId");
      const clubId = id(form, "clubId");
      const personId = id(form, "personId");
      return memberId ? { memberId } : clubId && personId ? { clubId, personId } : null;
    },
  }),
  "forums-question-back": onForum("DELETE", (n) => `/namings/${n}`, "questionBack", {
    about: "namingId",
  }),
  "forums-step-down": onForum("POST", "/moderators/step-down", (form) =>
    forumPage(form, "steppedDown"),
  ),
  "forums-take-away": onForum("POST", (m) => `/members/${m}/take-away`, "takenAway", {
    about: "memberId",
    body: decided,
  }),
  "forums-answer-request": onForum(
    "POST",
    (r) => `/requests/${r}/answer`,
    (form) => inPlace(text(form, "letIn") === "1" ? "letIn" : "refused")(form),
    {
      about: "requestId",
      body: (form) => {
        const letIn = chosen(["1", "0"], text(form, "letIn"));
        return letIn && { letIn: letIn === "1" };
      },
    },
  ),
  "forums-invite": onForum("POST", "/invitations", "clubInvited", {
    body: (form) => {
      const clubId = id(form, "clubId");
      return clubId && { clubId };
    },
  }),

  // What is written in it, as the operators do in the forum about the product.
  "forums-hide": onForum(
    "POST",
    (p) => `/posts/${p}/hide`,
    postOrMessage("postHidden", "messageHidden"),
    { about: "postId", body: decided },
  ),
  "forums-show": onForum(
    "POST",
    (p) => `/posts/${p}/show`,
    postOrMessage("postShown", "messageShown"),
    { about: "postId" },
  ),
  "forums-shut-out": onForum("POST", (p) => `/posts/${p}/shut-out`, "shutOut", {
    about: "postId",
    body: (form) => {
      const why = decided(form);
      return why && { ...why, days: Number(text(form, "days")) || null };
    },
  }),
  "forums-report-close": onForum("POST", (r) => `/reports/${r}/close`, "kept", {
    about: "reportId",
  }),
  "forums-end": onForum("POST", (d) => `/decisions/${d}/end`, "ended", { about: "decisionId" }),
  "forums-objection": onForum("POST", (d) => `/decisions/${d}/answer`, "objectionAnswered", {
    about: "decisionId",
    body: (form) => {
      const outcome = chosen(["stands", "undone"], text(form, "outcome"));
      return outcome && { outcome, answer: text(form, "answer") };
    },
  }),
};
