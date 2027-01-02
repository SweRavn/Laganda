// SPDX-License-Identifier: AGPL-3.0-only
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react-native";
import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import { createElement, type ReactNode } from "react";
import { Linking } from "react-native";

import { appRoute, openNotice, usePush } from "./push.ts";

const id = "0192f7a0-0000-7000-8000-000000000001";

describe("appRoute", () => {
  it("opens activities and events, the family page in settings, the inbox otherwise", () => {
    expect(appRoute(`/activities/${id}`)).toBe(`/activities/${id}`);
    // Also of attendance.absent and attendance.arrived (P3.33 A5): their subject is the activity.
    expect(appRoute(`/activities/${id}?from=push`)).toBe(`/activities/${id}`);
    expect(appRoute(`/events/${id}`)).toBe(`/events/${id}`);
    expect(appRoute(`/posts/${id}`)).toBe(`/posts/${id}`);
    expect(appRoute("/me/family")).toBe("/settings/family");
    // Film (P4.1): the club's requests to take films away are answered on the web.
    expect(appRoute(`/activities/${id}/films`)).toBe(`/films/${id}`);
    expect(appRoute(`/groups/${id}/film`)).toBe(`/film-questions/${id}`);
    expect(appRoute(`/groups/${id}/member-questions`)).toBe(`/member-questions/${id}`);
    expect(appRoute(`/groups/${id}/match-calendars`)).toBe(`/match-calendars/${id}`);
    // Temporary groups (P3.39 part C): the question to a team, and an answer.
    expect(appRoute(`/groups/${id}/occasions`)).toBe(`/group-occasions/${id}`);
    expect(appRoute(`/groups/${id}`)).toBe(`/groups/${id}`);
    expect(appRoute("/me/film")).toBe("/settings/film");
    expect(appRoute(`/clubs/${id}/film/requests`)).toBe("/notifications");
    expect(appRoute("/me/sizes")).toBe("/settings/sizes");
    expect(appRoute(`/clubs/${id}/documents/${id}`)).toBe("/documents");
    expect(appRoute(`/clubs/${id}/announcements/${id}`)).toBe(`/announcements/${id}/${id}`);
    expect(appRoute(`/clubs/${id}/governing/${id}`)).toBe(`/governing/${id}/${id}`);
    expect(appRoute(`/clubs/${id}/members/exports`)).toBe("/notifications");
    expect(appRoute(`/activities/${id}/../../admin`)).toBe("/notifications");
    // Automations (P3.18): a message from the club and the club's automations.
    expect(appRoute(`/me/messages/${id}/${id}`)).toBe(`/messages/${id}/${id}`);
    expect(appRoute(`/me/privacy/questions/${id}/${id}`)).toBe(`/privacy-questions/${id}/${id}`);
    expect(appRoute("/ops/updates")).toBe("/server-updates");
    expect(appRoute(`/me/platform-messages/${id}`)).toBe(`/platform-messages/${id}`);
    expect(appRoute(`/clubs/${id}/automations/${id}`)).toBe(`/clubs/${id}/automations/${id}`);
    expect(appRoute(`/clubs/${id}/automations`)).toBe(`/clubs/${id}/automations`);
    expect(appRoute(`/clubs/${id}/automations/x`)).toBe("/notifications");
    // Public pages (P3.11): a post that waits or was sent back, and "Här syns du".
    expect(appRoute(`/public-posts/${id}`)).toBe(`/public-posts/${id}`);
    expect(appRoute("/me/privacy")).toBe("/settings/privacy");
    // Sharing workouts with a team's leaders (P3.25 part D).
    expect(appRoute("/me/training")).toBe("/my-training");
    expect(appRoute("/me/training/sharing")).toBe("/my-training/sharing");
    // A programme that a leader gave (P3.38 part B).
    expect(appRoute(`/me/training/given/${id}`)).toBe(`/my-training/given/${id}`);
    expect(appRoute("/me/training/given/x")).toBe("/notifications");
    expect(appRoute(`/me/training/${id}`)).toBe(`/my-training/${id}`);
    expect(appRoute(`/groups/${id}/shared-workouts/${id}`)).toBe(`/shared-workouts/${id}/${id}`);
    // Friends in it (P3.25 part E).
    expect(appRoute("/me/training/friends")).toBe("/my-training/friends");
    expect(appRoute(`/me/training/friends/workouts/${id}`)).toBe(
      `/my-training/friends/workouts/${id}`,
    );
    expect(appRoute("/me/training/friends/workouts/x")).toBe("/notifications");
    // A programme from a friend (P3.38 part C).
    expect(appRoute(`/me/training/friends/programmes/${id}`)).toBe(
      `/my-training/friends/programmes/${id}`,
    );
    expect(appRoute("/me/training/friends/programmes/x")).toBe("/notifications");
    // Development plans (P3.41).
    expect(appRoute("/me/development")).toBe("/development");
    expect(appRoute(`/development-plans/${id}`)).toBe(`/development-plans/${id}`);
    expect(appRoute(`/development-plans/${id}/conversation`)).toBe(
      `/development-plans/${id}?tab=conversation`,
    );
  });

  it("opens a request to move a match, one's own and another club's (match_move.*)", () => {
    expect(appRoute(`/activities/${id}/move`)).toBe(`/activities/${id}/move`);
    expect(appRoute(`/groups/${id}/match-moves/${id}`)).toBe(`/groups/${id}/match-moves/${id}`);
    expect(appRoute(`/groups/${id}/match-moves`)).toBe(`/groups/${id}/match-moves`);
    expect(appRoute(`/activities/${id}/moves`)).toBe("/notifications");
    expect(appRoute(`/groups/${id}/match-moves/x`)).toBe("/notifications");
    expect(appRoute(`/activities/${id}/move/x`)).toBe("/notifications");
  });

  it("opens it also when the tap started the app, and reads it again when a notice comes", async () => {
    const push = jest.spyOn(router, "push").mockImplementation(() => undefined);
    push.mockClear();
    const link = `/groups/${id}/match-moves/${id}`;
    const request = { identifier: "n1", content: { data: { link } } };
    jest
      .mocked(Notifications.getLastNotificationResponseAsync)
      .mockResolvedValueOnce({ notification: { request } } as never);
    const client = new QueryClient();
    client.setQueryData(["matchMoves", "asked", id, "me", "self"], { words: "Hallen är stängd." });
    const { unmount } = renderHook(() => usePush({} as never, null, false), {
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client }, children),
    });
    await waitFor(() => expect(push).toHaveBeenCalledWith(link));
    const received = jest.mocked(Notifications.addNotificationReceivedListener).mock.calls.at(-1)!;
    received[0]({ request } as never);
    const kept = client.getQueryState(["matchMoves", "asked", id, "me", "self"]);
    expect(kept?.data).toEqual({ words: null });
    expect(kept?.isInvalidated).toBe(true);
    push.mockClear();
    unmount();
    client.clear();
  });

  it("opens the forums on other subjects, and their moderating on the web", () => {
    expect(appRoute("/forums")).toBe("/forums");
    expect(appRoute(`/forums/${id}`)).toBe(`/forums/${id}`);
    // forum.chat.written.
    expect(appRoute(`/forums/${id}/chat`)).toBe(`/forums/${id}/chat`);
    expect(appRoute("/forums/x/chat")).toBe("/notifications");
    expect(appRoute(`/forums/${id}/chat/x`)).toBe("/notifications");
    expect(appRoute(`/forums/${id}/x`)).toBe("/notifications");
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
    const push = jest.spyOn(router, "push").mockImplementation(() => undefined);
    push.mockClear();
    openNotice(`/forums/${id}/moderate`);
    expect(open).toHaveBeenLastCalledWith(expect.stringMatching(/^https?:.*\/moderate$/));
    expect(push).not.toHaveBeenCalled();
    openNotice(`/forums/${id}`);
    expect(push).toHaveBeenCalledWith(`/forums/${id}`);
    push.mockClear();
  });

  it("opens what was reported on the web, where it is handled", () => {
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
    const push = jest.spyOn(router, "push").mockImplementation(() => undefined);
    for (const what of [
      ...["workout-comments", "friend-comments"],
      ...["given-programmes", "friend-programmes"],
    ]) {
      const link = `/clubs/${id}/safeguarding/${what}`;
      openNotice(link);
      expect(open).toHaveBeenLastCalledWith(
        expect.stringMatching(new RegExp(`^https?://.*${link}$`)),
      );
    }
    openNotice("/ops/training-friends");
    expect(open).toHaveBeenLastCalledWith(
      expect.stringMatching(/^https?:\/\/.*\/ops\/training-friends$/),
    );
    openNotice("/ops/creation-requests");
    expect(open).toHaveBeenLastCalledWith(
      expect.stringMatching(/^https?:\/\/.*\/ops\/creation-requests$/),
    );
    expect(push).not.toHaveBeenCalled();
    openNotice("/me/training");
    expect(push).toHaveBeenCalledWith("/my-training");
  });
});
