// SPDX-License-Identifier: AGPL-3.0-only
// Push notifications (P1.7, ADR 0039): when the server has push, the app
// asks for permission once signed in, registers this phone's Expo push token
// on the account (PUT /me/push-devices, idempotent) and removes it on logout.
// Tapping a notification opens what it is about. Notifications carry only
// IDs and a path; the text is the lock-screen text the person chose.

import type { ApiClient } from "@laganda/api-client";
import { useQueryClient } from "@tanstack/react-query";
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import { useEffect } from "react";
import { Linking, Platform } from "react-native";

import { noteMatchMove } from "../api/match-moves-cache.ts";
import { TRAINING_FRIENDS } from "../api/query-client.ts";
import { appSettings } from "../cache/settings.ts";
import { appConfig } from "../config.ts";
import { ON_TEST_SERVER, serverState } from "../server.ts";
import { webUrl } from "../web-url.ts";

Notifications.setNotificationHandler({
  handleNotification: () =>
    Promise.resolve({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
});

/** Paths of notices that the app has screens for; the others open the inbox. */
export function appRoute(link: string): string {
  const path = link.split("?")[0] ?? "";
  if (/^\/activities\/[0-9a-f-]{36}$/.test(path)) return path;
  // Moving a match between clubs (P3.42 part D): one's own request, and another club's.
  if (/^\/activities\/[0-9a-f-]{36}\/move$/.test(path)) return path;
  if (/^\/groups\/[0-9a-f-]{36}\/match-moves(\/[0-9a-f-]{36})?$/.test(path)) return path;
  if (/^\/events\/[0-9a-f-]{36}$/.test(path)) return path;
  // Film (P4.1): an activity's films, another team's question, and saying no.
  const film = /^\/(activities|groups)\/([0-9a-f-]{36})\/films?$/.exec(path);
  if (film) return `/${film[1] === "groups" ? "film-questions" : "films"}/${film[2]}`;
  // The club asks whether somebody is still in the group (P3.40).
  const members = /^\/groups\/([0-9a-f-]{36})\/member-questions$/.exec(path);
  if (members) return `/member-questions/${members[1]}`;
  // A team's matches from a calendar link (P3.43): one has moved, or an answer is needed.
  const matches = /^\/groups\/([0-9a-f-]{36})\/match-calendars$/.exec(path);
  if (matches) return `/match-calendars/${matches[1]}`;
  // Temporary groups (P3.39 part C): the question to a team, and the group itself.
  const occasions = /^\/groups\/([0-9a-f-]{36})\/occasions$/.exec(path);
  if (occasions) return `/group-occasions/${occasions[1]}`;
  if (/^\/groups\/[0-9a-f-]{36}$/.test(path)) return path;
  if (path === "/me/film") return "/settings/film";
  // A request for a place of the club (P3.15).
  if (/^\/booking-requests\/[0-9a-f-]{36}$/.test(path)) return path;
  if (path === "/me/family") return "/settings/family";
  // Clothing sizes (P2.11): the twice-yearly question.
  if (path === "/me/sizes") return "/settings/sizes";
  // An announcement (P2.3): its screen.
  const announcement = /^\/clubs\/([0-9a-f-]{36})\/announcements\/([0-9a-f-]{36})$/.exec(path);
  if (announcement) return `/announcements/${announcement[1]}/${announcement[2]}`;
  if (path === "/me/announcements") return "/announcements";
  // Governing documents (P2.4): the document's screen.
  const governing = /^\/clubs\/([0-9a-f-]{36})\/governing\/([0-9a-f-]{36})$/.exec(path);
  if (governing) return `/governing/${governing[1]}/${governing[2]}`;
  // A file (P2.2): "Mina dokument", which opens it.
  if (path === "/me/documents" || /^\/clubs\/[0-9a-f-]{36}\/documents\/[0-9a-f-]{36}$/.test(path))
    return "/documents";
  // Automations (P3.18): a message from the club, and a club's automations.
  const message = /^\/me\/messages\/([0-9a-f-]{36})\/([0-9a-f-]{36})$/.exec(path);
  if (message) return `/messages/${message[1]}/${message[2]}`;
  // A question about personal data that was answered (P3.31).
  const question = /^\/me\/privacy\/questions\/([0-9a-f-]{36})\/([0-9a-f-]{36})$/.exec(path);
  if (question) return `/privacy-questions/${question[1]}/${question[2]}`;
  // A message from the operators (P3.26 part C).
  const platform = /^\/me\/platform-messages\/([0-9a-f-]{36})$/.exec(path);
  if (platform) return `/platform-messages/${platform[1]}`;
  // An update of the server, for its operators (P3.26 part E).
  if (path === "/ops/updates") return "/server-updates";
  // Public pages (P3.11): the post, and "Här syns du" in the privacy settings.
  if (/^\/public-posts\/[0-9a-f-]{36}$/.test(path)) return path;
  // A post inside the club (P3.29).
  if (/^\/posts\/[0-9a-f-]{36}$/.test(path)) return path;
  // The forum (P3.42): a question that was answered.
  if (/^\/forum\/[0-9a-f-]{36}$/.test(path)) return path;
  // Forums on other subjects (part C1): asked to moderate, let in, one's club
  // invited; and that something is written in one's chat (part C2).
  if (/^\/forums(\/[0-9a-f-]{36}(\/chat)?)?$/.test(path)) return path;
  if (path === "/me/privacy") return "/settings/privacy";
  // Sharing workouts with a team's leaders (P3.25 part D).
  if (path === "/me/training" || path === "/me/training/sharing")
    return path.replace("/me/training", "/my-training");
  // Friends in it (part E): the questions and the friends, and a friend's workout.
  if (path === "/me/training/friends") return "/my-training/friends";
  const friends = /^\/me\/training\/friends\/workouts\/([0-9a-f-]{36})$/.exec(path);
  if (friends) return `/my-training/friends/workouts/${friends[1]}`;
  // A programme that a friend gave (P3.38 part C).
  const friendly = /^\/me\/training\/friends\/programmes\/([0-9a-f-]{36})$/.exec(path);
  if (friendly) return `/my-training/friends/programmes/${friendly[1]}`;
  // A programme that a leader gave (P3.38 part B).
  const given = /^\/me\/training\/given\/([0-9a-f-]{36})$/.exec(path);
  if (given) return `/my-training/given/${given[1]}`;
  const workout = /^\/me\/training\/([0-9a-f-]{36})$/.exec(path);
  if (workout) return `/my-training/${workout[1]}`;
  const shared = /^\/groups\/([0-9a-f-]{36})\/shared-workouts\/([0-9a-f-]{36})$/.exec(path);
  if (shared) return `/shared-workouts/${shared[1]}/${shared[2]}`;
  // A development plan (P3.41): one's own and one's children's, and one of them.
  if (path === "/me/development") return "/development";
  if (/^\/development-plans\/[0-9a-f-]{36}$/.test(path)) return path;
  // Its conversation is a tab of the same screen.
  const talk = /^(\/development-plans\/[0-9a-f-]{36})\/conversation$/.exec(path);
  if (talk) return `${talk[1]}?tab=conversation`;
  if (/^\/clubs\/[0-9a-f-]{36}\/automations(\/[0-9a-f-]{36})?$/.test(path)) return path;
  return "/notifications";
}

/**
 * Opens what a notice is about. A reported comment on a workout (P3.25 parts D and E)
 * or programme (P3.38 parts B and C) is handled on the web only, and opens there; so is
 * what a moderator of the forum has decided about oneself, and what waits for
 * the moderators of a forum (P3.42), and who asks the operators for a club.
 */
export function openNotice(link: string): void {
  const [path = ""] = link.split("?");
  if (
    /^\/clubs\/[0-9a-f-]{36}\/safeguarding\/(workout-comments|friend-comments|friend-programmes|given-programmes)$/.test(
      path,
    ) ||
    path === "/forum/mine" ||
    /^\/forums\/[0-9a-f-]{36}\/moderate$/.test(path) ||
    path === "/ops/forum" ||
    path === "/ops/creation-requests" ||
    path === "/ops/training-friends"
  ) {
    void Linking.openURL(webUrl(path));
  } else {
    router.push(appRoute(link));
  }
}

/** The Expo project the push token belongs to (EAS builds set it). */
function projectId(): string | undefined {
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
  return extra?.eas?.projectId ?? Constants.easConfig?.projectId;
}

export type PushPermission = "granted" | "denied" | "undetermined" | "unavailable";

/** Asks for permission (once; later calls read the answer) and registers the token. */
export async function registerForPush(api: ApiClient, personId: string): Promise<PushPermission> {
  if (ON_TEST_SERVER) return "unavailable";
  if (!Device.isDevice || Platform.OS === "web") return "unavailable";
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("default", {
      name: appConfig.productName,
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  }
  const { PermissionStatus } = Notifications;
  let { status } = await Notifications.getPermissionsAsync();
  if (status === PermissionStatus.UNDETERMINED) {
    ({ status } = await Notifications.requestPermissionsAsync());
  }
  if (status === PermissionStatus.DENIED) return "denied";
  if (status !== PermissionStatus.GRANTED) return "undetermined";
  const id = projectId();
  const token = (await Notifications.getExpoPushTokenAsync(id ? { projectId: id } : {})).data;
  const { data } = await api.PUT("/api/v1/me/push-devices", {
    body: {
      token,
      platform: Platform.OS === "ios" ? "ios" : "android",
      appVariant: appConfig.variant,
    },
  });
  if (data) appSettings.setPushDevice(personId, data.id);
  return "granted";
}

/** Logout: this phone stops getting the person's notifications (best effort). */
export async function unregisterPush(api: ApiClient, personId: string): Promise<void> {
  const deviceId = appSettings.pushDevice(personId);
  if (!deviceId) return;
  appSettings.setPushDevice(personId, null);
  try {
    await api.DELETE("/api/v1/me/push-devices/{deviceId}", {
      params: { path: { deviceId } },
    });
  } catch {
    // Offline: the server disables the token when Expo reports it unregistered.
  }
}

/** Registers when signed in and the server has push; opens tapped notifications. */
export function usePush(api: ApiClient, personId: string | null, enabled: boolean): void {
  useEffect(() => {
    // Never from the test server (S.4, ADR 0086 decision 6): the phone's push
    // address is the store app's, and what arrives is production's.
    if (!personId || !enabled || ON_TEST_SERVER) return;
    void registerForPush(api, personId).catch(() => undefined);
  }, [api, personId, enabled]);

  // A notice arriving while the app is open: the inbox and the schedule are
  // refreshed now, so what it is about is current when it is opened.
  const client = useQueryClient();
  useEffect(() => {
    if (ON_TEST_SERVER) return;
    const subscription = Notifications.addNotificationReceivedListener((notice) => {
      // Let in, invited, or a decision about oneself: what is on the screen changes.
      const link = notice.request.content.data?.link;
      if (typeof link === "string" && /^\/forums?(\/|$)/.test(link)) {
        void client.invalidateQueries({ queryKey: ["forum"] });
      }
      if (typeof link === "string") noteMatchMove(client, link);
      // A question, a yes, a comment or a programme between friends in "Min träning".
      if (typeof link === "string" && /^\/me\/training(\/|$)/.test(link)) {
        void client.invalidateQueries({ queryKey: ["myTraining", "friends"] });
        void client.invalidateQueries({ queryKey: [TRAINING_FRIENDS] });
      }
      void client.invalidateQueries({ queryKey: ["me", personId, "notifications"] });
      void client.invalidateQueries({ queryKey: ["schedule"] });
      void client.invalidateQueries({ queryKey: ["events"] });
    });
    return () => subscription.remove();
  }, [client, personId]);

  useEffect(() => {
    // There, components/test-server.tsx takes it back to production first.
    if (ON_TEST_SERVER) return;
    const open = (response: Notifications.NotificationResponse | null) => {
      // Tapped on the test server, or before the app started again: already opened.
      const id = response?.notification.request.identifier;
      if (id !== undefined && id === serverState.seenNotice()) return;
      const link = response?.notification.request.content.data?.link;
      if (typeof link === "string") openNotice(link);
    };
    void Notifications.getLastNotificationResponseAsync().then(open);
    const subscription = Notifications.addNotificationResponseReceivedListener(open);
    return () => subscription.remove();
  }, []);
}
