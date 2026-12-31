// SPDX-License-Identifier: AGPL-3.0-only
// A friend's code (P3.25 part E) comes from a link, a message or by itself,
// and never becomes part of a route's address.
import { redirectSystemPath } from "../app/+native-intent.ts";
import { FRIEND_CODE_SCREEN, friendCodeOf, waitingFriendCode } from "./friend-code.ts";

const CODE = "abcDEF_0123456789-abcdefghijklmnopqrstuvwxy";
const LINK = `https://club.example/me/training/friends/code#${CODE}`;

afterEach(() => waitingFriendCode.set(null));

it.each([LINK, `  ${CODE}\n`, `Bli vän med mig i Min träning: ${LINK}`, `${LINK} Hej!`])(
  "is found in %j",
  (text) => expect(friendCodeOf(text)).toBe(CODE),
);

it.each(["", "hej", `https://club.example/join/${CODE}`, `https://club.example/x#${CODE}`])(
  "is not in %j",
  (text) => expect(friendCodeOf(text)).toBeNull(),
);

it.each([true, false])("waits in the memory when a link opens the app (closed: %s)", (initial) => {
  const heard = jest.fn();
  const stop = waitingFriendCode.subscribe(heard);
  for (const path of [LINK, `/me/training/friends/code#${CODE}`]) {
    waitingFriendCode.set(null);
    expect(redirectSystemPath({ path, initial })).toBe(FRIEND_CODE_SCREEN);
    expect(waitingFriendCode.get()).toBe(CODE);
  }
  expect(heard).toHaveBeenCalled();
  stop();
  // Another link is let through as it was.
  expect(redirectSystemPath({ path: "/join/abc", initial })).toBe("/join/abc");
});

it("a link without a code opens the screen, where one can paste it", () => {
  expect(redirectSystemPath({ path: "/me/training/friends/code", initial: true })).toBe(
    FRIEND_CODE_SCREEN,
  );
  expect(waitingFriendCode.get()).toBeNull();
});
