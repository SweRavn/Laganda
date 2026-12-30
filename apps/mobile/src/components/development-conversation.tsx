// SPDX-License-Identifier: AGPL-3.0-only
// The conversation in a development plan (P3.41 part B, ADR 0103 decision 7),
// a tab of the plan: newest first, for everybody who reads the plan and nobody
// else. It can be read without coverage; what is written then waits in the
// outbox and is shown as waiting. Changing, taking back and reporting need
// the network.
import { enumKey } from "@laganda/i18n";
import {
  CHAT_REPORT_NOTE_MAX_LENGTH,
  CHAT_REPORT_REASONS,
  DEVELOPMENT_PLAN_LIMITS,
  type DevelopmentConversation,
  type DevelopmentMessage,
  type DevelopmentPlan,
  type ReportDevelopmentMessageInput,
} from "@laganda/shared";
import { useState } from "react";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import { messageId } from "../api/chat-ids.ts";
import {
  useChangePlan,
  useConversation,
  useReadConversation,
  useRefusedMessage,
} from "../api/development-plans.ts";
import { useOutbox, usePendingWrites } from "../api/outbox.ts";
import { useRealtime } from "../api/realtime.ts";
import { useTheme } from "../theme.ts";
import { DataAge } from "./data-age.tsx";
import { useWriter } from "./development-goals.tsx";
import {
  BeforeWriting,
  Card,
  Done,
  NeedsConnection,
  PlanError,
  SomebodyElse,
  useConfirm,
  usePlanDates,
} from "./development-parts.tsx";
import { ErrorView } from "./error-view.tsx";
import { Choice, formErrorsOf, TextField, useOnline } from "./form.tsx";
import { PersonName } from "./person-name.tsx";
import { useProtectScreen } from "./protect-screen.ts";
import { Body, Button, LinkButton, Loading, Muted } from "./ui.tsx";

const WHY_CLOSED = ["waiting", "no_guardian", "no_team", "chat"] as const;

export function PlanConversation({ plan }: { plan: DevelopmentPlan }) {
  const t = useTranslations();
  const theme = useTheme();
  const dates = usePlanDates();
  const list = useConversation(plan.id);
  const change = useChangePlan(plan.id);
  const confirm = useConfirm();
  const { refused, forget } = useRefusedMessage(plan.id);
  /** The message that is being changed or reported. */
  const [open, setOpen] = useState<{ id: string; to: "change" | "report" } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const first = list.data?.pages[0] ?? null;
  const items = list.data?.pages.flatMap((page) => page?.items ?? []) ?? [];
  const waiting = usePendingWrites().flatMap((w) =>
    w.kind === "developmentMessage" && w.planId === plan.id ? [w] : [],
  );
  useRealtime();
  useReadConversation(plan.id, first);
  useProtectScreen(
    items.some((m) => m.author?.protected),
    `conversation-${plan.id}`,
  );
  if (!first)
    return list.isError ? (
      <ErrorView error={list.error} onRetry={() => void list.refetch()} />
    ) : (
      <Loading label={t("common.loading")} />
    );
  const goalText = (id: string | null) => {
    const goal = id && plan.goals.find((g) => g.id === id);
    return goal ? t("developmentPlans.followups.about", { goal: goal.text }) : null;
  };
  const start = (id: string, to: "change" | "report") => {
    change.reset();
    setDone(null);
    setOpen({ id, to });
  };
  const close = (what: string | null) => {
    if (what === null) change.reset();
    setOpen(null);
    setDone(what);
  };
  return (
    <View style={{ gap: theme.space(3) }} testID="plan-conversation">
      <DataAge updatedAt={list.dataUpdatedAt} />
      <Muted>{t("developmentConversation.who")}</Muted>
      <Done text={done} />
      <Closed closed={first.closed} />
      {first.canWrite ? <MessageForm plan={plan} /> : null}
      {!first.canWrite && refused ? (
        // It was closed meanwhile: the words are still the writer's.
        <View testID="message-refused">
          <Body>{t("developmentPlansApp.refused")}</Body>
          <Body selectable>{refused.text}</Body>
          <LinkButton
            label={t("developmentPlansApp.forget")}
            onPress={forget}
            testID="message-forget"
          />
        </View>
      ) : null}
      {plan.as === "person" ? <SomebodyElse clubId={plan.clubId} /> : null}
      {first.readsFrom ? (
        <Muted testID="conversation-from">
          {t("developmentConversation.from", { date: dates.at(first.readsFrom) })}
        </Muted>
      ) : null}
      {[...waiting].reverse().map(({ message }) => (
        <Card key={message.clientId} testID={`message-waiting-${message.clientId}`}>
          <Body style={{ fontWeight: "600" }}>{t("developmentPlans.followups.you")}</Body>
          <Body>{message.text}</Body>
          <Muted>{t("developmentPlansApp.waiting")}</Muted>
        </Card>
      ))}
      {items.map((m) => (
        <Message
          key={m.id}
          message={m}
          about={goalText(m.goalId)}
          canWrite={first.canWrite}
          open={open?.id === m.id ? open.to : null}
          change={change}
          onOpen={(to) => start(m.id, to)}
          onClose={close}
          onRemove={() =>
            confirm(
              t("developmentConversation.removeConfirm"),
              t("developmentConversation.removeText"),
              t("developmentConversation.removeConfirm"),
              () => {
                setDone(null);
                change.mutate(
                  { removeMessage: m.id },
                  { onSuccess: () => setDone(t("developmentPlans.done.messageRemoved")) },
                );
              },
            )
          }
        />
      ))}
      {open === null && change.error ? (
        <PlanError
          error={change.error}
          retry={() => change.variables && change.mutate(change.variables)}
        />
      ) : null}
      {items.length === 0 && waiting.length === 0 ? (
        <Muted>{t("developmentConversation.none")}</Muted>
      ) : null}
      {list.hasNextPage ? (
        <Button
          kind="secondary"
          label={t("developmentPlans.followups.older")}
          busy={list.isFetchingNextPage}
          onPress={() => void list.fetchNextPage()}
          testID="messages-older"
        />
      ) : null}
    </View>
  );
}

/** Why nobody writes there; one that this version does not know is a closed plan. */
function Closed({ closed }: Pick<DevelopmentConversation, "closed">) {
  const t = useTranslations("developmentConversation.closed");
  if (closed === null) return null;
  return (
    <Body testID="conversation-closed">{t(WHY_CLOSED.find((c) => c === closed) ?? "closed")}</Body>
  );
}

const NONE = "none";

function MessageForm({ plan }: { plan: DevelopmentPlan }) {
  const t = useTranslations();
  const theme = useTheme();
  const save = useOutbox();
  const { refused, forget } = useRefusedMessage(plan.id);
  const goals = plan.goals.filter((g) => g.status === "active");
  /** Null: not touched since the last one was sent; then it is what was refused. */
  const [typed, setTyped] = useState<{ text: string; goalId: string | null } | null>(null);
  const now = typed ?? refused ?? { text: "", goalId: null };
  const goalId = goals.some((g) => g.id === now.goalId) ? now.goalId : null;
  const text = now.text.trim();
  const send = () => {
    save({
      kind: "developmentMessage",
      planId: plan.id,
      message: { clientId: messageId(), text, goalId },
    });
    if (refused) forget();
    setTyped(null);
  };
  return (
    <View style={{ gap: theme.space(3) }} testID="message-form">
      <BeforeWriting plan={plan} talk />
      {refused && typed === null ? (
        <Body testID="message-refused">{t("developmentPlansApp.refused")}</Body>
      ) : null}
      <TextField
        label={t("chat.placeholder")}
        name="message-text"
        value={now.text}
        onChange={(value) => setTyped({ text: value, goalId })}
        multiline
        maxLength={DEVELOPMENT_PLAN_LIMITS.message}
      />
      {goals.length > 0 ? (
        <Choice<string>
          label={t("developmentConversation.goal")}
          name="message-goal"
          value={goalId ?? NONE}
          onChange={(to) => setTyped({ text: now.text, goalId: to === NONE ? null : to })}
          options={[
            { value: NONE, label: t("developmentConversation.noGoal") },
            ...goals.map((g) => ({ value: g.id, label: g.text })),
          ]}
        />
      ) : null}
      <Button label={t("chat.send")} disabled={text === ""} onPress={send} testID="message-send" />
    </View>
  );
}

type Change = ReturnType<typeof useChangePlan>;

function Message({
  message: m,
  about,
  canWrite,
  open,
  change,
  onOpen,
  onClose,
  onRemove,
}: {
  message: DevelopmentMessage;
  about: string | null;
  canWrite: boolean;
  open: "change" | "report" | null;
  change: Change;
  onOpen: (to: "change" | "report") => void;
  /** What was done, or null. */
  onClose: (done: string | null) => void;
  onRemove: () => void;
}) {
  const t = useTranslations();
  const online = useOnline();
  const dates = usePlanDates();
  const writer = useWriter();
  const [earlier, setEarlier] = useState(false);
  const can = online && !change.isPending && open === null;
  return (
    <Card testID={`message-${m.id}`}>
      {m.mine ? (
        <Body style={{ fontWeight: "600" }}>{t("developmentPlans.followups.you")}</Body>
      ) : m.author ? (
        <PersonName person={m.author} avatar="xs" />
      ) : (
        <Body style={{ fontWeight: "600" }}>{writer(m.writtenAs)}</Body>
      )}
      <Muted>
        {[dates.when(m.createdAt), ...(m.editedAt && !m.hidden ? [t("chat.edited")] : [])].join(
          " · ",
        )}
      </Muted>
      {about ? <Muted>{about}</Muted> : null}
      {m.hidden ? (
        <Muted>{t(m.hidden === "sender" ? "chat.hiddenBySender" : "chat.hiddenByModerator")}</Muted>
      ) : open === "change" ? (
        <ChangeMessage message={m} change={change} onClose={onClose} />
      ) : (
        <Body selectable>{m.text}</Body>
      )}
      {m.earlier.length > 0 ? (
        <LinkButton
          label={t("chat.versions")}
          onPress={() => setEarlier((was) => !was)}
          testID="message-earlier"
        />
      ) : null}
      {earlier
        ? m.earlier.map((v) => (
            <View key={v.writtenAt}>
              <Muted>{dates.when(v.writtenAt)}</Muted>
              <Body>{v.text}</Body>
            </View>
          ))
        : null}
      {m.mine && !m.hidden && can ? (
        <>
          {canWrite ? (
            <LinkButton
              label={t("chat.edit")}
              onPress={() => onOpen("change")}
              testID="message-change-open"
            />
          ) : null}
          <LinkButton label={t("chat.delete")} onPress={onRemove} testID="message-remove" />
        </>
      ) : null}
      {!m.mine && can ? (
        <LinkButton
          label={t("chat.report")}
          onPress={() => onOpen("report")}
          testID="message-report-open"
        />
      ) : null}
      {open === "report" ? <ReportMessage message={m} change={change} onClose={onClose} /> : null}
    </Card>
  );
}

function ChangeMessage({
  message,
  change,
  onClose,
}: {
  message: DevelopmentMessage;
  change: Change;
  onClose: (done: string | null) => void;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const [text, setText] = useState(message.text);
  const save = () =>
    change.mutate(
      { messageId: message.id, text: text.trim() },
      { onSuccess: () => onClose(t("developmentPlans.done.messageChanged")) },
    );
  return (
    <View style={{ gap: theme.space(3) }} testID="message-edit">
      <TextField
        label={t("chat.edit")}
        hint={t("developmentConversation.changeText")}
        name="message-change"
        value={text}
        onChange={setText}
        multiline
        maxLength={DEVELOPMENT_PLAN_LIMITS.message}
        error={text.trim() === "" ? "required" : formErrorsOf(change.error).fields.text}
      />
      <PlanError error={change.error} retry={save} />
      <Button
        label={t("chat.save")}
        disabled={!online || text.trim() === ""}
        busy={change.isPending}
        onPress={save}
        testID="message-change-save"
      />
      <NeedsConnection />
      <LinkButton
        label={t("mobile.cancel")}
        onPress={() => onClose(null)}
        testID="message-change-cancel"
      />
    </View>
  );
}

type Reason = ReportDevelopmentMessageInput["reason"];

function ReportMessage({
  message,
  change,
  onClose,
}: {
  message: DevelopmentMessage;
  change: Change;
  onClose: (done: string | null) => void;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const [reason, setReason] = useState<Reason | "">("");
  const [note, setNote] = useState("");
  const [missing, setMissing] = useState(false);
  const send = () => {
    if (reason === "") return setMissing(true);
    change.mutate(
      { reportMessage: message.id, reason, note: note.trim() || null },
      { onSuccess: () => onClose(t("developmentPlans.done.messageReported")) },
    );
  };
  return (
    <View style={{ gap: theme.space(3) }} testID="message-report-form">
      <Muted>{t("developmentConversation.reportText")}</Muted>
      <Choice<Reason | "">
        label={t("chat.reportTitle")}
        name="message-report-reason"
        value={reason}
        onChange={(value) => {
          setReason(value);
          setMissing(false);
        }}
        error={missing ? "required" : undefined}
        options={CHAT_REPORT_REASONS.map((r) => ({
          value: r,
          label: t(enumKey("chat.reportReasons", r)),
        }))}
      />
      <TextField
        label={t("chat.reportNote")}
        name="message-report-note"
        value={note}
        onChange={setNote}
        multiline
        maxLength={CHAT_REPORT_NOTE_MAX_LENGTH}
      />
      <PlanError error={change.error} retry={send} />
      <Button
        label={t("chat.reportSend")}
        disabled={!online}
        busy={change.isPending}
        onPress={send}
        testID="message-report-send"
      />
      <NeedsConnection />
      <LinkButton
        label={t("mobile.cancel")}
        onPress={() => onClose(null)}
        testID="message-report-cancel"
      />
    </View>
  );
}
