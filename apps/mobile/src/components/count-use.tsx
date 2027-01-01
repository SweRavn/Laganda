// SPDX-License-Identifier: AGPL-3.0-only
// Tells the statistics of use (state/use-statistics.ts) which screen is in
// front, while the installation has them on. Draws nothing.
import { onlineManager, useQueryClient } from "@tanstack/react-query";
import { useNavigationContainerRef } from "expo-router";
import { useEffect } from "react";

import { useMe } from "../api/queries.ts";
import { HELP_OF_SCREEN } from "../help-screens.ts";
import { useSession } from "../state/session.tsx";
import { screenShown, somethingHappened, startCounting } from "../state/use-statistics.ts";

/** What is read of the navigation's state. */
export interface ShownState {
  index?: number | undefined;
  routes: readonly { key?: string | undefined; name: string; state?: unknown }[];
}
interface Shown {
  /** The route in front, by the key the router gives it. */
  key: string;
  /** As in help-screens.ts, e.g. "(tabs)/schedule". */
  screen: string;
  /** How many screens lie on each other. */
  depth: number;
}

const focused = (state: ShownState) => state.routes[state.index ?? state.routes.length - 1];

/** The screen in front, below "(app)"; null before the router has one. */
export function shownScreen(root: ShownState | undefined): Shown | null {
  let state = root;
  while (state && focused(state)?.name !== "(app)")
    state = focused(state)?.state as ShownState | undefined;
  const stack = state && (focused(state)?.state as ShownState | undefined);
  if (!stack) return null;
  const names: string[] = [];
  let key = "";
  for (let at: ShownState | undefined = stack; at;) {
    const route = focused(at);
    if (!route) break;
    names.push(route.name);
    key = route.key ?? route.name;
    at = route.state as ShownState | undefined;
  }
  return { key, screen: names.join("/"), depth: stack.routes.length };
}

/** Whether the screen was opened: another one than before, and not by going back. */
export const isOpened = (before: Shown | null, now: Shown): boolean =>
  !before || (before.key !== now.key && now.depth >= before.depth);

export function CountUse() {
  return useMe().data?.useStatistics === true ? <Counting /> : null;
}

function Counting() {
  const { api } = useSession();
  const queryClient = useQueryClient();
  const navigation = useNavigationContainerRef();

  useEffect(() => {
    const stop = startCounting((use) => {
      if (!onlineManager.isOnline()) return;
      void api.POST("/api/v1/statistics/use", { body: use }).catch(() => undefined);
    });
    let before: Shown | null = null;
    const look = () => {
      const now = shownScreen(navigation.getRootState());
      if (!now) return;
      screenShown(HELP_OF_SCREEN[now.screen] ?? null, isOpened(before, now));
      before = now;
    };
    look();
    const moved = navigation.addListener("state", look);
    // What is saved without coverage is put in a queue: that is something too.
    const queued = queryClient.getMutationCache().subscribe(somethingHappened);
    return () => {
      moved();
      queued();
      stop();
    };
  }, [api, navigation, queryClient]);
  return null;
}
