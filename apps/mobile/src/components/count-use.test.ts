// SPDX-License-Identifier: AGPL-3.0-only
import { HELP_OF_SCREEN } from "../help-screens.ts";
import { isOpened, shownScreen, type ShownState } from "./count-use.tsx";

const route = (name: string, state?: ShownState, key = `${name}-1`) => ({ name, key, state });
const tabs = (index: number): ShownState => ({
  index,
  routes: [route("home"), route("schedule"), route("chats")],
});
/** As the router gives it: its own root, "(app)", the stack, and the tabs in it. */
const root = (stack: ShownState): ShownState => ({
  index: 0,
  routes: [route("__root", { index: 0, routes: [route("(app)", stack)] })],
});

it("finds the screen in front, as the help's table names it", () => {
  const schedule = shownScreen(root({ index: 0, routes: [route("(tabs)", tabs(1))] }))!;
  expect(schedule).toEqual({ key: "schedule-1", screen: "(tabs)/schedule", depth: 1 });
  expect(HELP_OF_SCREEN[schedule.screen]).toBe("schedule.mine");
  const activity = shownScreen(
    root({ index: 1, routes: [route("(tabs)", tabs(1)), route("activities/[activityId]")] }),
  )!;
  expect(activity).toMatchObject({ screen: "activities/[activityId]", depth: 2 });
  // Before the router has a state, and on the login page.
  expect(shownScreen(undefined)).toBeNull();
  expect(shownScreen({ index: 0, routes: [route("login")] })).toBeNull();
});

it("counts a screen that is opened, not one that is gone back to or changed", () => {
  const at = (key: string, depth: number) => ({ key, screen: "x", depth });
  expect(isOpened(null, at("a", 1))).toBe(true);
  expect(isOpened(at("a", 1), at("b", 2))).toBe(true);
  // Another tab, and another screen in the same place.
  expect(isOpened(at("a", 1), at("b", 1))).toBe(true);
  expect(isOpened(at("b", 2), at("a", 1))).toBe(false);
  expect(isOpened(at("a", 1), at("a", 1))).toBe(false);
});
