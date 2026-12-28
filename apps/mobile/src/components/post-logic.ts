// SPDX-License-Identifier: AGPL-3.0-only
// Match reports and posts in the app (P3.11 part C) as pure functions: the
// one line that says how a post is doing, when a match's report is offered,
// and what is missing before one can be sent.
import { enumKey } from "@laganda/i18n";
import { personLabel, type PersonSummary, type Post, toEditable } from "@laganda/shared";

import { postState, type UnsentPost } from "../api/public-posts-outbox.ts";
import type { AppTranslator } from "../i18n/types.ts";

type T = AppTranslator;

export const REPORT_DAYS = 7;

/** From the match's start until seven days after it, unless it is cancelled. */
export function reportOffered(
  activity: { kind: string; status: string; startsAt: string; endsAt: string },
  now: number,
): boolean {
  return (
    activity.kind === "match" &&
    activity.status !== "cancelled" &&
    Date.parse(activity.startsAt) <= now &&
    now <= Date.parse(activity.endsAt) + REPORT_DAYS * 86_400_000
  );
}

/** Why the server did not take it, in words. */
export function refusalText(t: T, code: string): string {
  if (code === "entitlement-required") return t("problem.entitlement-required");
  const key = enumKey("joinErrors", code);
  return t(key === "common.other" ? "joinErrors.failed" : key);
}

/** How a post on this phone is doing, in one line. */
export function localStatus(t: T, post: UnsentPost, online: boolean): string {
  if (post.refused !== null) {
    return `${t("publicPosts.app.notSent")} ${refusalText(t, post.refused)}`;
  }
  if (!post.ready) return t("publicPosts.app.draft");
  return t(online ? "publicPosts.app.sending" : "publicPosts.app.whenOnline");
}

/** A picture that is not shown, although the post is there: why, and what to do. */
export function pictureText(t: T, picture: Post["pictures"][number]): string {
  if (picture.status === "failed") return t("publicPosts.pictures.failed");
  if (picture.status !== "ready") return t("publicPosts.pictures.checking");
  if (picture.visibility === "hidden") return t("publicPosts.pictures.hidden");
  return picture.visibility === "held" && picture.heldReason
    ? t(enumKey("publicPosts.pictures.held", picture.heldReason))
    : t("publicPosts.pictures.shown");
}

/** How a post on the server is doing, in one line. */
export function postStatus(t: T, post: Post): string {
  const state = postState(post);
  if (state === "waiting") {
    return post.waitingReason === "match_not_over"
      ? t("publicPosts.reasons.match_not_over")
      : t("publicPosts.app.waiting");
  }
  if (state === "returned" && post.returnedMessage) {
    return t("publicPosts.returned", { message: post.returnedMessage });
  }
  if (state === "published") {
    const held = post.pictures.find((p) => p.visibility !== "shown");
    if (held) return `${t("publicPosts.app.pictureWaits")} ${pictureText(t, held)}`;
  }
  return t(enumKey("publicPosts.statuses", state));
}

export interface PostPerson {
  id: string;
  label: string;
}
const someoneOf = (people: readonly PersonSummary[]): PostPerson[] =>
  people.map((p) => ({ id: p.id, label: personLabel(p) }));

/** The text to read or change: `@Name` for those the reader may see. */
export const readableText = (t: T, body: string, people: readonly PersonSummary[]) =>
  toEditable(body, someoneOf(people), t("publicPosts.removedPerson"));

export type Missing = "title" | "text" | "who" | "alt";
/** What must be there before it is sent: the text, a title, and the answers about each picture. */
export function missingIn(post: Pick<UnsentPost, "title" | "text" | "pictures">): Missing[] {
  return [
    ...(post.title.trim() ? [] : ["title" as const]),
    ...(post.text.trim() ? [] : ["text" as const]),
    ...(post.pictures.some(
      (p) => p.recognisable === null || (p.recognisable === "picked" && p.personIds.length === 0),
    )
      ? ["who" as const]
      : []),
    ...(post.pictures.some((p) => !p.alt.trim()) ? ["alt" as const] : []),
  ];
}
