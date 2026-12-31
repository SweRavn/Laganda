// SPDX-License-Identifier: AGPL-3.0-only
// The code that makes two people friends in "Min träning" (P3.25 part E), in
// a link that the phone's camera or a message opened. The code is only in the
// link's fragment, and here only in the memory, never in a route's address: it
// waits until the screen that asks before it is used takes it.

import { pathOfLink } from "./kept-link.ts";

/** The address on the web; the code follows it as "#<code>". */
export const FRIEND_CODE_PATH = "/me/training/friends/code";
/** The app's screen for it. */
export const FRIEND_CODE_SCREEN = "/my-training/friends/code";

const CODE = "[A-Za-z0-9_-]{20,200}";
const IN_LINK = new RegExp(`${FRIEND_CODE_PATH}/?(?:\\?[^#\\s]*)?#(${CODE})(?![A-Za-z0-9_-])`);
const ALONE = new RegExp(`^${CODE}$`);

/** The code in a link, in a message with the link in it, or by itself; null: there is none. */
export function friendCodeOf(text: string): string | null {
  const typed = text.trim();
  return IN_LINK.exec(typed)?.[1] ?? (ALONE.test(typed) ? typed : null);
}

export const isFriendCodeLink = (link: string): boolean =>
  pathOfLink(link)?.split(/[?#]/)[0]?.replace(/\/$/, "") === FRIEND_CODE_PATH;

let waiting: string | null = null;
const listeners = new Set<() => void>();

export const waitingFriendCode = {
  get: () => waiting,
  set: (code: string | null) => {
    waiting = code;
    for (const listener of listeners) listener();
  },
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
