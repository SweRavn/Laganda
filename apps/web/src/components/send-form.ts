// SPDX-License-Identifier: AGPL-3.0-only
// Sending a form in place (enhanced-form.tsx): posts it, answers a challenge,
// sends the choices tapped meanwhile, and says where to go. Fetched once the
// page can be used, so that no page's first load carries it.

import type { Challenge } from "@laganda/shared";
import type { RefObject } from "react";

import { failedAt, NOW, showChoice } from "./failed-at.ts";
import type { useUnsavedGuard } from "./unsaved-guard.tsx";

/** The header the action route checks (server/http.ts ENHANCED_HEADER). */
const ENHANCED_HEADER = "x-laganda-enhanced";

/**
 * Null when another page is being loaded, "native" when the browser must send
 * the form itself, otherwise the address on this page to fetch again.
 */
export async function sendForm({
  action,
  form,
  values: first,
  pathname,
  turn,
  nextChoice,
  undoChoice,
  unsaved,
}: {
  action: string;
  form: HTMLFormElement;
  values: FormData;
  pathname: string;
  /** The button it is sent with: the last one tapped, once it is done. */
  turn: { used: HTMLElement | null };
  nextChoice: RefObject<HTMLButtonElement | null>;
  undoChoice: RefObject<(() => void) | null>;
  unsaved: Pick<ReturnType<typeof useUnsavedGuard>, "release" | "onFailed" | "onSaved">;
}): Promise<{ target: URL; failed: boolean } | "native" | null> {
  let values = first;
  const post = async (headers: Record<string, string> = {}) => {
    const answer = await fetch(action, {
      method: "POST",
      body: values,
      headers: { [ENHANCED_HEADER]: "1", accept: "application/json", ...headers },
      credentials: "same-origin",
      // A tap is sent also when the page is closed just after it.
      keepalive: turn.used?.hasAttribute(NOW) ?? false,
    });
    const json = (await answer.json().catch(() => null)) as {
      redirect?: unknown;
      external?: unknown;
      unfinished?: unknown;
      challenge?: Challenge;
    } | null;
    return { res: answer, body: json };
  };
  let { res, body } = await post();
  if (res.ok && body?.challenge) {
    // Suspicious joining (S.1): the browser solves a puzzle, about a second.
    const { solveInBrowser } = await import("./solve-challenge.ts");
    ({ res, body } = await post(await solveInBrowser(body.challenge)));
  }
  while (nextChoice.current) {
    const made = turn.used;
    // Saved: if the next one is not, the choice goes back to this one.
    if (res.ok && !/[?&]error=/.test(String(body?.redirect)) && made?.isConnected) {
      undoChoice.current = () => void showChoice(made as HTMLButtonElement);
    }
    turn.used = nextChoice.current;
    nextChoice.current = null;
    values = new FormData(form, turn.used);
    ({ res, body } = await post());
  }
  if (!res.ok || !body) return "native";
  const answered =
    typeof body.redirect === "string" ? new URL(body.redirect, window.location.origin) : null;
  const failed =
    body.unfinished === true || ["error", "draft"].some((key) => answered?.searchParams.has(key));
  const goTo = (url: string) => {
    unsaved.release();
    window.location.assign(url);
    return null;
  };
  // The session was gone: nothing was saved, and the draft is there after
  // the login.
  let next: string | (() => void) | null = null;
  if (failed) {
    unsaved.onFailed();
    undoChoice.current?.();
    failedAt(form, turn.used);
  } else if (answered?.pathname !== "/login") next = unsaved.onSaved();
  if (typeof body.external === "string") return goTo(body.external);
  if (typeof body.redirect !== "string" || !body.redirect.startsWith("/")) return "native";
  const target = new URL(body.redirect, window.location.origin);
  // The link that was clicked meanwhile, now that it is saved.
  if (typeof next === "function") {
    unsaved.release();
    next();
    return null;
  }
  if (next) return goTo(next);
  if (target.pathname !== pathname) return goTo(target.toString());
  return { target, failed };
}
