// SPDX-License-Identifier: AGPL-3.0-only
// Signed-in part of the app: redirects to login when there is no login, shows
// the banners and the screens.

import { useQueryClient } from "@tanstack/react-query";
import { Redirect, Stack } from "expo-router";
import { useEffect } from "react";
import { View } from "react-native";
import { useLocale, useTranslations } from "use-intl";

import { onAuthzChanged } from "../../api/authz-version.ts";
import { useKeepHelp } from "../../api/help.ts";
import { useClientInfo } from "../../api/queries.ts";
import { Banners } from "../../components/banners.tsx";
import { CountUse } from "../../components/count-use.tsx";
import { HelpButton } from "../../components/help.tsx";
import { HELP_OF_SCREEN } from "../../help-screens.ts";
import { hasFeature } from "../../state/client-info.ts";
import { usePush } from "../../state/push.ts";
import { useSession } from "../../state/session.tsx";
import { useTheme } from "../../theme.ts";

const helpOf = (screen: string) =>
  screen.startsWith("(tabs)") ? undefined : HELP_OF_SCREEN[screen];

export default function SignedInLayout() {
  const { status, api, personId } = useSession();
  const theme = useTheme();
  const t = useTranslations();
  const info = useClientInfo();
  const queryClient = useQueryClient();
  // What the person may do changed (P1.15 A2, x-authz-version): refetch what
  // is shown; screens they may no longer see answer 403/404 and leave the cache.
  useEffect(() => onAuthzChanged(() => void queryClient.invalidateQueries()), [queryClient]);
  // Push only when the server has a push provider (P1.7, ADR 0029).
  usePush(
    api,
    status === "signedIn" ? personId : null,
    hasFeature(info.data, "notifications.push"),
  );
  useKeepHelp(useLocale());
  if (status === "signedOut") return <Redirect href="/login" />;
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.bg }}>
      <CountUse />
      <Stack
        screenOptions={({ route }) => ({
          // The club's colours; its pattern or picture is drawn where the tabs are.
          headerStyle: { backgroundColor: theme.header.bg },
          headerTintColor: theme.header.fg,
          contentStyle: { backgroundColor: theme.colors.bg },
          headerBackButtonDisplayMode: "minimal",
          // Said here, as a screen that may be turned (below) would else leave
          // the ones after it turned too.
          orientation: "portrait_up",
          // The "?" (P3.14); a screen with a header of its own puts it there itself.
          ...(helpOf(route.name)
            ? { headerRight: () => <HelpButton topic={helpOf(route.name)!} /> }
            : {}),
        })}
        screenLayout={({ children }) => (
          <View style={{ flex: 1 }}>
            <Banners />
            {children}
          </View>
        )}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen
          name="activities/[activityId]"
          options={{ title: t("activities.calendar") }}
        />
        <Stack.Screen
          name="activities/[activityId]/move"
          options={{ title: t("appMatchMoves.title") }}
        />
        <Stack.Screen
          name="groups/[groupId]/match-moves/index"
          options={{ title: t("appMatchMoves.asked.title") }}
        />
        <Stack.Screen
          name="groups/[groupId]/match-moves/[askId]"
          options={{ title: t("appMatchMoves.title") }}
        />
        <Stack.Screen
          name="activities/new/[groupId]"
          options={{ title: t("activities.newTitle") }}
        />
        <Stack.Screen
          name="activities/edit/[activityId]"
          options={{ title: t("activities.edit") }}
        />
        <Stack.Screen
          name="activities/series/[activityId]"
          options={{ title: t("seriesInvitees.title") }}
        />
        <Stack.Screen name="attendance/index" options={{ title: t("attendance.title") }} />
        <Stack.Screen name="attendance/[activityId]" options={{ title: t("attendance.title") }} />
        {/* As wide as the phone allows: more sessions beside each other (P3.40). */}
        <Stack.Screen
          name="group-attendance/[groupId]"
          options={{ title: t("attendance.title"), orientation: "default" }}
        />
        <Stack.Screen name="group-occasions/[groupId]" options={{ title: t("occasions.title") }} />
        <Stack.Screen name="occasion/[groupId]" options={{ title: t("occasions.groupTitle") }} />
        <Stack.Screen name="occasion-new/[clubId]" options={{ title: t("occasions.new") }} />
        <Stack.Screen
          name="member-questions/[groupId]"
          options={{ title: t("fees.memberQuestions.title") }}
        />
        <Stack.Screen
          name="training-plan/[activityId]"
          options={{ title: t("training.plan.title") }}
        />
        <Stack.Screen
          name="training-plan-edit/[activityId]"
          options={{ title: t("training.plan.change") }}
        />
        <Stack.Screen
          name="training-exercise/[activityId]"
          options={{ title: t("training.plan.write") }}
        />
        <Stack.Screen
          name="match-calendars/[groupId]"
          options={{ title: t("matchCalendar.title") }}
        />
        <Stack.Screen name="match/[activityId]" options={{ title: t("matches.title") }} />
        <Stack.Screen
          name="match-log/[activityId]"
          options={{ title: t("matches.timeline.title") }}
        />
        <Stack.Screen
          name="playing-time/[groupId]"
          options={{ title: t("matches.season.title") }}
        />
        <Stack.Screen
          name="match-formation/[activityId]"
          options={{ title: t("matches.formationEditor.title") }}
        />
        <Stack.Screen name="events/index" options={{ title: t("events.title") }} />
        <Stack.Screen name="events/[eventId]" options={{ title: t("events.title") }} />
        <Stack.Screen name="clubs/[clubId]/index" options={{ title: t("club.overview") }} />
        <Stack.Screen name="clubs/[clubId]/groups" options={{ title: t("club.groups") }} />
        <Stack.Screen name="clubs/[clubId]/admin" options={{ title: t("mobile.admin.title") }} />
        <Stack.Screen
          name="clubs/[clubId]/roles/index"
          options={{ title: t("rolesAdmin.title") }}
        />
        <Stack.Screen
          name="clubs/[clubId]/roles/new"
          options={{ title: t("rolesAdmin.newRole") }}
        />
        <Stack.Screen
          name="clubs/[clubId]/roles/[roleId]"
          options={{ title: t("rolesAdmin.title") }}
        />
        <Stack.Screen
          name="clubs/[clubId]/managers"
          options={{ title: t("mobile.admin.managers") }}
        />
        <Stack.Screen
          name="group-roles/[groupId]"
          options={{ title: t("mobile.admin.groupRoles") }}
        />
        <Stack.Screen name="group-blog/[groupId]" options={{ title: t("posts.title") }} />
        <Stack.Screen name="clubs/[clubId]/blog" options={{ title: t("posts.title") }} />
        <Stack.Screen name="clubs/[clubId]/money" options={{ title: t("moneyFlow.title") }} />
        <Stack.Screen name="clubs/[clubId]/nearby" options={{ title: t("nearbyClubs.title") }} />
        <Stack.Screen name="forum/index" options={{ title: t("forum.title") }} />
        <Stack.Screen name="forum/new" options={{ title: t("forum.new.title") }} />
        <Stack.Screen name="forum/[threadId]" options={{ title: t("forum.title") }} />
        <Stack.Screen name="forums/index" options={{ title: t("appForums.title") }} />
        <Stack.Screen name="forums/[forumId]/index" options={{ title: t("forum.title") }} />
        <Stack.Screen name="forums/[forumId]/chat" options={{ title: t("forums.chat.title") }} />
        <Stack.Screen name="forums/[forumId]/new" options={{ title: t("forum.new.title") }} />
        <Stack.Screen name="support" options={{ title: t("helpSupport.title") }} />
        <Stack.Screen name="posts/[postId]" options={{ title: t("posts.title") }} />
        <Stack.Screen name="post-edit/[postId]" options={{ title: t("publicPosts.title") }} />
        <Stack.Screen name="public-posts/[postId]" options={{ title: t("publicPosts.title") }} />
        <Stack.Screen
          name="group-posts/[groupId]"
          options={{ title: t("publicSiteAdmin.team.posts.title") }}
        />
        <Stack.Screen
          name="clubs/[clubId]/public-posts"
          options={{ title: t("administration.publicPosts") }}
        />
        <Stack.Screen
          name="group-public-page/[groupId]"
          options={{ title: t("publicSiteAdmin.team.title") }}
        />
        <Stack.Screen name="groups/[groupId]" options={{ title: t("nav.groups") }} />
        <Stack.Screen name="group-fees/[groupId]" options={{ title: t("fees.groupTitle") }} />
        <Stack.Screen name="fees/[clubId]/[invoiceId]" options={{ title: t("payments.title") }} />
        <Stack.Screen name="chats/new" options={{ title: t("chat.newChannel") }} />
        <Stack.Screen name="chats/[clubId]/[chatId]" options={{ title: t("chat.nav") }} />
        <Stack.Screen name="chats/ward/[personId]" options={{ title: t("chat.wardChats") }} />
        <Stack.Screen name="announcements/new" options={{ title: t("mobile.newAnnouncement") }} />
        <Stack.Screen
          name="announcements/[clubId]/[announcementId]"
          options={{ title: t("announcements.title") }}
        />
        <Stack.Screen name="documents/index" options={{ title: t("documents.mine") }} />
        <Stack.Screen name="group-files/[groupId]" options={{ title: t("documents.groupTitle") }} />
        <Stack.Screen
          name="documents/[clubId]/[folderId]"
          options={{ title: t("documents.title") }}
        />
        <Stack.Screen name="people/[personId]" options={{ title: t("person.title") }} />
        <Stack.Screen name="my-training/index" options={{ title: t("myTraining.title") }} />
        <Stack.Screen name="my-training/new" options={{ title: t("myTraining.form.new") }} />
        <Stack.Screen
          name="my-training/exercises"
          options={{ title: t("myTraining.exercises.mine") }}
        />
        <Stack.Screen
          name="my-training/exercise/[exerciseId]"
          options={{ title: t("myTraining.exercises.progress") }}
        />
        <Stack.Screen name="my-training/sharing" options={{ title: t("workoutSharing.title") }} />
        <Stack.Screen
          name="my-training/development/index"
          options={{ title: t("trainingDevelopment.title") }}
        />
        <Stack.Screen
          name="my-training/development/[form]"
          options={{ title: t("trainingDevelopment.title") }}
        />
        <Stack.Screen
          name="my-training/friends/index"
          options={{ title: t("appTrainingFriends.title") }}
        />
        <Stack.Screen
          name="my-training/friends/feed"
          options={{ title: t("appTrainingFriends.feed.title") }}
        />
        <Stack.Screen
          name="my-training/friends/workouts/[workoutId]"
          options={{ title: t("appTrainingFriends.workout.title") }}
        />
        <Stack.Screen
          name="my-training/friends/ask"
          options={{ title: t("appTrainingFriends.ask.title") }}
        />
        <Stack.Screen
          name="my-training/friends/my-code"
          options={{ title: t("appTrainingFriends.code.show") }}
        />
        <Stack.Screen
          name="my-training/friends/code"
          options={{ title: t("appTrainingFriends.code.use") }}
        />
        <Stack.Screen
          name="my-training/friends/comments"
          options={{ title: t("appTrainingFriends.comments.mine") }}
        />
        <Stack.Screen
          name="my-training/friends/programmes/[friendProgrammeId]"
          options={{ title: t("trainingProgrammes.title") }}
        />
        <Stack.Screen
          name="my-training/friends/given"
          options={{ title: t("appFriendProgrammes.given.title") }}
        />
        <Stack.Screen
          name="my-training/programmes/give/[programmeId]"
          options={{ title: t("appFriendProgrammes.give.title") }}
        />
        <Stack.Screen
          name="my-training/tips/[tipId]"
          options={{ title: t("workoutSharing.myTips.title") }}
        />
        <Stack.Screen
          name="shared-workouts/[groupId]/index"
          options={{ title: t("workoutSharing.leader.title") }}
        />
        <Stack.Screen
          name="shared-workouts/[groupId]/[workoutId]"
          options={{ title: t("workoutSharing.leader.title") }}
        />
        <Stack.Screen
          name="group-tips/[groupId]"
          options={{ title: t("workoutSharing.tips.title") }}
        />
        <Stack.Screen name="development/index" options={{ title: t("developmentPlans.title") }} />
        <Stack.Screen
          name="development-plans/[planId]"
          options={{ title: t("developmentPlans.leader.title") }}
        />
        <Stack.Screen
          name="development-exercise/[planId]/[goalId]/[versionId]"
          options={{ title: t("developmentPlans.goals.exercises") }}
        />
        <Stack.Screen
          name="group-development/[groupId]"
          options={{ title: t("developmentPlans.leader.title") }}
        />
        <Stack.Screen name="my-training/[workoutId]" options={{ title: t("myTraining.title") }} />
        <Stack.Screen
          name="my-training/programmes/index"
          options={{ title: t("trainingProgrammes.title") }}
        />
        <Stack.Screen
          name="my-training/programmes/new"
          options={{ title: t("trainingProgrammes.new") }}
        />
        <Stack.Screen
          name="my-training/programmes/[programmeId]"
          options={{ title: t("trainingProgrammes.title") }}
        />
        <Stack.Screen
          name="my-training/programmes/edit/[programmeId]"
          options={{ title: t("trainingProgrammes.edit") }}
        />
        <Stack.Screen
          name="my-training/given/[givenProgrammeId]"
          options={{ title: t("givenProgrammes.title") }}
        />
        <Stack.Screen
          name="group-programmes/[groupId]/index"
          options={{ title: t("givenProgrammes.title") }}
        />
        <Stack.Screen
          name="group-programmes/[groupId]/new"
          options={{ title: t("givenProgrammes.leader.newGroup") }}
        />
        <Stack.Screen
          name="person-programmes/[groupId]/index"
          options={{ title: t("givenProgrammes.leader.toOne") }}
        />
        <Stack.Screen
          name="person-programmes/[groupId]/new"
          options={{ title: t("givenProgrammes.leader.newOne") }}
        />
        <Stack.Screen
          name="given-programme-edit/[givenProgrammeId]"
          options={{ title: t("givenProgrammes.leader.change") }}
        />
        <Stack.Screen name="settings/index" options={{ title: t("mobile.settings") }} />
        <Stack.Screen name="server-updates" options={{ title: t("serverUpdates.title") }} />
        <Stack.Screen name="settings/sessions" options={{ title: t("sessions.title") }} />
        <Stack.Screen name="settings/calendar" options={{ title: t("calendar.ui.title") }} />
        <Stack.Screen name="settings/carpool" options={{ title: t("carpool.defaults.title") }} />
        <Stack.Screen name="settings/name" options={{ title: t("profileForm.nameTitle") }} />
        <Stack.Screen name="settings/roles" options={{ title: t("rolesAdmin.myRoles") }} />
        <Stack.Screen name="settings/privacy" options={{ title: t("privacy.title") }} />
        <Stack.Screen name="settings/privacy-policy" options={{ title: t("privacy.policyLink") }} />
        <Stack.Screen
          name="privacy-questions/index"
          options={{ title: t("dataProtection.ask.title") }}
        />
        <Stack.Screen
          name="privacy-questions/[clubId]/[caseId]"
          options={{ title: t("dataProtection.ask.one") }}
        />
        <Stack.Screen
          name="settings/delete-account"
          options={{ title: t("privacy.deletion.heading") }}
        />
        <Stack.Screen name="settings/family" options={{ title: t("family.title") }} />
        <Stack.Screen name="settings/about" options={{ title: t("mobile.about") }} />
        <Stack.Screen name="help/index" options={{ title: t("help.title") }} />
        <Stack.Screen name="help/[page]" options={{ title: t("help.title") }} />
        <Stack.Screen name="help/problems/index" options={{ title: t("help.problems.title") }} />
        <Stack.Screen name="help/problems/[id]" options={{ title: t("help.problems.title") }} />
        <Stack.Screen name="news" options={{ title: t("whatsNew.title") }} />
        <Stack.Screen name="notifications/index" options={{ title: t("notifications.title") }} />
        <Stack.Screen
          name="notifications/settings"
          options={{ title: t("notifications.settings.title") }}
        />
      </Stack>
    </View>
  );
}
