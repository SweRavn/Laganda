// SPDX-License-Identifier: AGPL-3.0-only
// Comments on a workout (P3.25 part D): what a team's leaders and the person
// write to each other about it. Drawn once for both sides. Only the person
// (a guardian while the child is under 13) takes one away; everybody can
// report what somebody else wrote, and it never goes to the one it is about.
import { enumKey } from "@laganda/i18n";
import {
  CHAT_REPORT_REASONS,
  WORKOUT_COMMENT_AUTHORS,
  WORKOUT_COMMENT_MAX,
  type WorkoutComment,
} from "@laganda/shared";
import { useState } from "react";
import { Alert, View } from "react-native";
import { useTranslations } from "use-intl";

import {
  type CommentChange,
  type ReportReason,
  useChangeComments,
  useWorkoutComments,
} from "../api/workout-sharing.ts";
import { useTheme } from "../theme.ts";
import { DateTime } from "./date-time.tsx";
import { ErrorView } from "./error-view.tsx";
import { Choice, FormError, formErrorsOf, TextField, useOnline } from "./form.tsx";
import { PersonName } from "./person-name.tsx";
import { useProtectScreen } from "./protect-screen.ts";
import { Body, Button, LinkButton, Muted, Section } from "./ui.tsx";

/** What the two sides' hooks have in common. */
interface Change {
  mutate: (change: CommentChange, options?: { onSuccess?: () => void }) => void;
  isPending: boolean;
  error: unknown;
}

interface ReportChange {
  mutate: (
    change: Extract<CommentChange, { kind: "report" }>,
    options?: { onSuccess?: () => void },
  ) => void;
  isPending: boolean;
}

/** "Anmäl": the grounds and a note, for a leader's comment and a friend's (part E). */
export function ReportForm({
  commentId,
  change,
  about,
  sent,
  onDone,
}: {
  commentId: string;
  change: ReportChange;
  /** What happens to the comment, and who gets the report. */
  about: string;
  sent: string;
  onDone: () => void;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState("");
  return (
    <View style={{ gap: theme.space(2) }} testID="comment-report-form">
      <Muted>{about}</Muted>
      <Choice<string>
        label={t("workoutSharing.report.title")}
        name="report-reason"
        value={reason ?? ""}
        onChange={(value) => setReason(value as ReportReason)}
        options={CHAT_REPORT_REASONS.map((r) => ({
          value: r,
          label: t(enumKey("chat.reportReasons", r)),
        }))}
      />
      <TextField
        label={t("workoutSharing.report.note")}
        name="report-note"
        value={note}
        onChange={setNote}
        multiline
        maxLength={1000}
      />
      <Button
        label={t("workoutSharing.report.send")}
        disabled={!online || reason === null}
        busy={change.isPending}
        onPress={() =>
          change.mutate(
            { kind: "report", commentId, reason: reason!, note: note.trim() || null },
            {
              onSuccess: () => {
                onDone();
                Alert.alert(t("workoutSharing.report.open"), sent);
              },
            },
          )
        }
        testID="comment-report-send"
      />
      <LinkButton label={t("mobile.cancel")} onPress={onDone} />
    </View>
  );
}

function Comment({
  comment,
  canRemove,
  change,
}: {
  comment: WorkoutComment;
  canRemove: boolean;
  change: Change;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const [reporting, setReporting] = useState(false);
  // Something else is from a newer server: then only the name is said.
  const as = WORKOUT_COMMENT_AUTHORS.find((a) => a === comment.writtenAs);
  const role = as ? <Muted>{t(`workoutSharing.comments.as.${as}`)}</Muted> : null;
  return (
    <View
      style={{
        gap: theme.space(1),
        paddingVertical: theme.space(2),
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.border,
      }}
      testID={`comment-${comment.id}`}
    >
      {comment.mine ? (
        <Body style={{ fontWeight: "600" }}>{t("workoutSharing.comments.you")}</Body>
      ) : comment.author ? (
        <PersonName person={comment.author} avatar="xs">
          {role}
        </PersonName>
      ) : (
        <>
          <Body style={{ fontWeight: "600" }}>{t("workoutSharing.comments.unknown")}</Body>
          {role}
        </>
      )}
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
        {canRemove && online ? (
          <LinkButton
            label={t("workoutSharing.comments.remove")}
            onPress={() =>
              Alert.alert(
                t("workoutSharing.comments.removeConfirm"),
                t("workoutSharing.comments.removeText"),
                [
                  { text: t("mobile.cancel"), style: "cancel" },
                  {
                    text: t("workoutSharing.comments.remove"),
                    style: "destructive",
                    onPress: () => change.mutate({ kind: "remove", commentId: comment.id }),
                  },
                ],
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
          about={t("workoutSharing.report.about")}
          sent={t("workoutSharing.report.sent")}
          onDone={() => setReporting(false)}
        />
      ) : null}
    </View>
  );
}

/** The comments, oldest first, and the field below them for those who may write. */
export function Comments({
  comments,
  groupId,
  change,
  canRemove,
  write,
}: {
  comments: readonly WorkoutComment[];
  groupId: string;
  change: Change;
  canRemove: boolean;
  /** The field's label and who will read it; null: one cannot write. */
  write: { label: string; readers: string } | null;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const [text, setText] = useState("");
  useProtectScreen(
    comments.some((c) => c.author?.protected),
    `workout-comments-${groupId}`,
  );
  return (
    <View style={{ gap: theme.space(2), paddingVertical: theme.space(2) }}>
      {comments.length === 0 ? <Muted>{t("workoutSharing.comments.none")}</Muted> : null}
      {comments.map((comment) => (
        <Comment key={comment.id} {...{ comment, canRemove, change }} />
      ))}
      {write ? (
        <>
          <TextField
            label={write.label}
            hint={write.readers}
            name={`comment-${groupId}`}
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
                { kind: "write", groupId, text: text.trim() },
                { onSuccess: () => setText("") },
              )
            }
            testID="comment-send"
          />
          {online ? null : <Muted>{t("mobile.needsConnection")}</Muted>}
        </>
      ) : null}
      <FormError errors={formErrorsOf(change.error)} />
    </View>
  );
}

/**
 * On one's own workout: each team's by itself. A team that never got the
 * workout and has no comments is not there.
 */
export function OwnWorkoutComments({
  workoutId,
  wardName,
}: {
  workoutId: string;
  /** For a guardian. */
  wardName: string | null;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const found = useWorkoutComments(workoutId);
  const change = useChangeComments(workoutId);
  if (!found.data) {
    return found.isError ? (
      <ErrorView error={found.error} onRetry={() => void found.refetch()} />
    ) : null;
  }
  const { canWrite, teams } = found.data;
  if (teams.length === 0) return null;
  return (
    <View style={{ gap: theme.space(3) }} testID="workout-comments">
      {wardName !== null && !canWrite ? (
        <Muted>{t("workoutSharing.comments.adultsOnly", { name: wardName })}</Muted>
      ) : null}
      {teams.map(({ groupId, groupName: group, shown, comments }) => (
        <Section
          key={groupId}
          title={`${t("workoutSharing.comments.title")}: ${group}`}
          testID={`workout-comments-${groupId}`}
        >
          {canWrite && !shown ? (
            <Muted style={{ paddingTop: theme.space(2) }}>
              {t("workoutSharing.comments.ended", { group })}
            </Muted>
          ) : null}
          <Comments
            comments={comments}
            groupId={groupId}
            change={change}
            canRemove={canWrite}
            write={
              canWrite && shown
                ? {
                    label: t("workoutSharing.comments.writeTo", { group }),
                    readers: t("workoutSharing.comments.personReads", { group }),
                  }
                : null
            }
          />
        </Section>
      ))}
    </View>
  );
}
