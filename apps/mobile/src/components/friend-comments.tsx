// SPDX-License-Identifier: AGPL-3.0-only
// What two friends write to each other about a workout (P3.25 part E), and
// one's own workout as the friends have it: shown or not, "Heja!" and each
// friend's thread. Who reads is said above the field, before one writes.
// No friend is told of another, and nothing says that a comment was reported.
import {
  type FriendComment,
  type TrainingFriendPerson,
  type TrainingFriends,
  WORKOUT_COMMENT_MAX,
  type WorkoutFriends,
} from "@laganda/shared";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import {
  type FriendCommentChange,
  useChangeWorkoutFriends,
  useFriendsOn,
  useTrainingFriends,
  useWorkoutFriends,
} from "../api/training-friends.ts";
import { useTheme } from "../theme.ts";
import { DateTime } from "./date-time.tsx";
import { ErrorView } from "./error-view.tsx";
import { FormError, formErrorsOf, TextField, useOnline } from "./form.tsx";
import { NeedsConnection, useSure } from "./training-friends.tsx";
import { Body, Button, LinkButton, Muted, Section } from "./ui.tsx";
import { ReportForm } from "./workout-comments.tsx";

interface Change {
  mutate: (change: FriendCommentChange, options?: { onSuccess?: () => void }) => void;
  isPending: boolean;
  error: unknown;
}

function Comment({
  comment,
  young,
  reader,
  removable,
  change,
}: {
  comment: FriendComment;
  young: boolean;
  /** A guardian reads for a child: then "mine" is the child's. */
  reader: "self" | "guardian";
  removable: boolean;
  change: Change;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const sure = useSure();
  const [reporting, setReporting] = useState(false);
  return (
    <View
      style={{
        gap: theme.space(1),
        paddingVertical: theme.space(2),
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.border,
      }}
      testID={`friend-comment-${comment.id}`}
    >
      <Body style={{ fontWeight: "600" }}>
        {comment.mine && reader === "self" ? t("workoutSharing.comments.you") : comment.author.name}
      </Body>
      <Body>{comment.text}</Body>
      <DateTime value={comment.createdAt} style={{ fontSize: theme.type.small }} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(3) }}>
        {comment.mine || reporting ? null : (
          <LinkButton
            label={t("workoutSharing.report.open")}
            onPress={() => setReporting(true)}
            testID="comment-report"
          />
        )}
        {removable && online ? (
          <LinkButton
            label={t("workoutSharing.comments.remove")}
            onPress={() =>
              sure(
                t("workoutSharing.comments.removeConfirm"),
                t("workoutSharing.comments.removeText"),
                t("workoutSharing.comments.remove"),
                () => change.mutate({ kind: "remove", commentId: comment.id }),
              )
            }
            testID="comment-remove"
          />
        ) : null}
      </View>
      {reporting ? (
        <ReportForm
          commentId={comment.id}
          change={change}
          about={t(young ? "appTrainingFriends.report.young" : "appTrainingFriends.report.adult")}
          sent={t("appTrainingFriends.report.sent")}
          onDone={() => setReporting(false)}
        />
      ) : null}
    </View>
  );
}

/** Between two friends: what is written, oldest first, and the field below it. */
export function FriendComments({
  other,
  comments,
  young,
  reader,
  removeAll,
  canWrite,
  change,
}: {
  /** The other of the two: whom one writes to. */
  other: TrainingFriendPerson;
  comments: readonly FriendComment[];
  /** Guardians read. */
  young: boolean;
  reader: "self" | "guardian";
  /** On one's own workout one removes any comment, else only one's own. */
  removeAll: boolean;
  canWrite: boolean;
  change: Change;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const [text, setText] = useState("");
  return (
    <View
      style={{ gap: theme.space(2), paddingVertical: theme.space(2) }}
      testID={`friend-comments-${other.personId}`}
    >
      {comments.length === 0 ? <Muted>{t("workoutSharing.comments.none")}</Muted> : null}
      {comments.map((comment) => (
        <Comment
          key={comment.id}
          {...{ comment, young, reader, change }}
          removable={reader === "self" && (removeAll || comment.mine)}
        />
      ))}
      {canWrite ? (
        <>
          <Muted testID="friend-comment-readers">
            {t(
              young
                ? "appTrainingFriends.comments.readsYoung"
                : "appTrainingFriends.comments.reads",
              { name: other.name },
            )}
          </Muted>
          <TextField
            label={t("appTrainingFriends.comments.writeTo", { name: other.name })}
            name={`friend-comment-${other.personId}`}
            value={text}
            onChange={setText}
            multiline
            maxLength={WORKOUT_COMMENT_MAX}
          />
          <Button
            kind="secondary"
            label={t("workoutSharing.comments.send")}
            disabled={!online || text.trim() === ""}
            busy={change.isPending}
            onPress={() =>
              change.mutate(
                { kind: "write", friendId: other.personId, text: text.trim() },
                { onSuccess: () => setText("") },
              )
            }
            testID="friend-comment-send"
          />
          <NeedsConnection />
        </>
      ) : null}
      <FormError errors={formErrorsOf(change.error)} />
    </View>
  );
}

// --- One's own workout --------------------------------------------------------------------------------

export interface FriendsOfWorkout {
  query: ReturnType<typeof useWorkoutFriends>;
  sharing: TrainingFriends["sharing"] | undefined;
  /** For "Vem ser passet?". */
  sees: boolean | "loading" | "unknown";
}

/**
 * Whether friends see one's own (or a child's) workout, asked for once for the
 * whole screen. Null: friends are off, or the person has not agreed to them.
 */
export function useFriendsOfWorkout(workoutId: string, ward: boolean): FriendsOfWorkout | null {
  const on = useFriendsOn() === true;
  const online = useOnline();
  const mine = useTrainingFriends(null, on && !ward);
  const sharing = ward ? undefined : mine.data?.sharing;
  const asks = on && (ward || !!sharing);
  const query = useWorkoutFriends(workoutId, asks);
  if (!on || sharing === null) return null;
  const waiting = online && !(ward ? query.isError : mine.isError || query.isError);
  return {
    query,
    sharing,
    sees:
      query.data && online
        ? query.data.shown
        : sharing?.scope === "none"
          ? false
          : waiting
            ? "loading"
            : "unknown",
  };
}

const NOTHING = (data: WorkoutFriends) =>
  !data.shown && data.cheers.length === 0 && data.threads.length === 0;

/** Shown to friends or not, who has said "Heja!", and what each has written. */
export function OwnWorkoutFriends({
  workoutId,
  friends,
  ward,
}: {
  workoutId: string;
  friends: FriendsOfWorkout;
  ward: boolean;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const change = useChangeWorkoutFriends(workoutId);
  const { query, sharing } = friends;
  // What friends have written is never shown from before.
  const data = online ? query.data : undefined;
  if (!data) {
    if (online && !query.isError) return null;
    return (
      <Section title={t("appTrainingFriends.own.title")} testID="workout-friends">
        <View style={{ paddingVertical: theme.space(3) }}>
          {online ? (
            <ErrorView error={query.error} onRetry={() => void query.refetch()} />
          ) : (
            <Muted testID="workout-friends-offline">{t("appTrainingFriends.own.unknown")}</Muted>
          )}
        </View>
      </Section>
    );
  }
  const { canChange, shown } = data;
  // A guardian has nothing to read, or the child is too young to have friends.
  if (ward && NOTHING(data)) return null;
  const button = (choice: "shared" | "left_out" | "default", label: string) => (
    <Button
      kind="secondary"
      label={label}
      disabled={!online}
      busy={change.isPending}
      onPress={() => change.mutate({ kind: "choose", choice })}
      testID={`workout-friends-${choice}`}
    />
  );
  const nothingShown = canChange && sharing?.scope === "none";
  return (
    <>
      <Section title={t("appTrainingFriends.own.title")} testID="workout-friends">
        <View style={{ gap: theme.space(2), paddingVertical: theme.space(3) }}>
          <Body testID="workout-friends-state">
            {data.clubSession
              ? t("joinErrors.training_friends_club_session")
              : nothingShown
                ? t("appTrainingFriends.own.nothing")
                : t(`appTrainingFriends.own.${shown ? "shown" : "notShown"}${ward ? "Ward" : ""}`)}
          </Body>
          {canChange && !data.clubSession && !nothingShown
            ? shown
              ? button("left_out", t("appTrainingFriends.own.hide"))
              : button("shared", t("appTrainingFriends.own.show"))
            : null}
          {canChange && !data.clubSession && sharing?.scope === "all" && data.choice !== "default"
            ? button("default", t("workoutSharing.workout.asTeam"))
            : null}
          {data.cheers.length > 0 ? (
            <View testID="workout-cheers">
              <Body style={{ fontWeight: "600" }}>{t("appTrainingFriends.own.cheers")}</Body>
              <Body>{data.cheers.map((c) => c.name).join(", ")}</Body>
            </View>
          ) : null}
          {canChange ? (
            <LinkButton
              label={t("appTrainingFriends.own.choose")}
              onPress={() => router.push("/my-training/friends")}
              testID="workout-friends-all"
            />
          ) : null}
          {data.threads.length === 0 ? <FormError errors={formErrorsOf(change.error)} /> : null}
        </View>
      </Section>
      {data.threads.map(({ friend, guardiansRead, comments }) => (
        <Section
          key={friend.personId}
          title={`${t("workoutSharing.comments.title")}: ${friend.name}`}
        >
          <FriendComments
            other={friend}
            comments={comments}
            young={guardiansRead}
            reader={ward ? "guardian" : "self"}
            removeAll
            canWrite={canChange && shown}
            change={change}
          />
        </Section>
      ))}
    </>
  );
}
