// SPDX-License-Identifier: AGPL-3.0-only
// How it goes in a development plan (P3.41): what was written, newest first,
// and writing. What is written without coverage waits in the outbox and is
// shown as waiting. Whoever reads is told before the first word; a leader may
// keep a draft for themselves, which is on the server only, for 14 days.
import {
  addDays,
  DEVELOPMENT_PLAN_LIMITS,
  type DevelopmentFollowup,
  type DevelopmentPlan,
  localDate,
  personLabel,
  withDevelopmentTemplate,
} from "@laganda/shared";
import { useEffect, useState } from "react";
import { Alert, View } from "react-native";
import { useTranslations } from "use-intl";

import { messageId } from "../api/chat-ids.ts";
import {
  useChangeDraft,
  useChangePlan,
  useDraft,
  useFollowups,
  useFollowupTemplates,
  useRefusedFollowup,
} from "../api/development-plans.ts";
import { useOutbox, usePendingWrites } from "../api/outbox.ts";
import { useMyClubs } from "../api/queries.ts";
import { useTheme } from "../theme.ts";
import { useWriter } from "./development-goals.tsx";
import {
  BeforeWriting,
  Card,
  Done,
  HowToWrite,
  NeedsConnection,
  PlanError,
  SomebodyElse,
  useConfirm,
  usePlanDates,
} from "./development-parts.tsx";
import { ErrorView } from "./error-view.tsx";
import { Choice, DateTimeField, formErrorsOf, TextField, useOnline } from "./form.tsx";
import { PersonName } from "./person-name.tsx";
import { useProtectScreen } from "./protect-screen.ts";
import { todayDate } from "./today.ts";
import { Body, Button, Heading, LinkButton, Muted } from "./ui.tsx";

/** Today where the club is: the server takes no day to come. */
const dayIn = (timeZone: string | undefined): string =>
  timeZone ? localDate(new Date(), timeZone) : todayDate();

export function PlanFollowups({ plan }: { plan: DevelopmentPlan }) {
  const t = useTranslations("developmentPlans");
  const app = useTranslations("developmentPlansApp");
  const theme = useTheme();
  const dates = usePlanDates();
  const list = useFollowups(plan.id);
  const change = useChangePlan(plan.id);
  const confirm = useConfirm();
  const { refused, forget } = useRefusedFollowup(plan.id);
  const [writing, setWriting] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const items = list.data?.pages.flatMap((page) => page?.items ?? []) ?? [];
  const waiting = usePendingWrites().flatMap((w) =>
    w.kind === "developmentFollowup" && w.planId === plan.id ? [w] : [],
  );
  useProtectScreen(
    items.some((f) => f.author?.protected),
    `followups-${plan.id}`,
  );
  const goalText = (id: string | null) => {
    const goal = id && plan.goals.find((g) => g.id === id);
    return goal ? t("followups.about", { goal: goal.text }) : null;
  };
  const mayWrite = plan.can.writeFollowup;
  // Asked for with the plan: a template can be used without coverage too.
  useFollowupTemplates(plan.id, mayWrite);
  const open = () => {
    change.reset();
    setDone(null);
    setEditing(null);
    setWriting(true);
  };
  return (
    <View style={{ gap: theme.space(3) }} testID="plan-followups">
      <Heading level={2}>{t("followups.title")}</Heading>
      <Done text={done} />
      {mayWrite && (writing || refused) ? (
        <FollowupForm
          plan={plan}
          onClose={(text) => {
            setWriting(false);
            setDone(text);
          }}
        />
      ) : mayWrite ? (
        <Button
          kind="secondary"
          label={t("followups.write")}
          onPress={open}
          testID="followup-new"
        />
      ) : refused ? (
        // The plan was closed meanwhile: the words are still the writer's.
        <View testID="followup-refused">
          <Body>{app("refused")}</Body>
          <Body selectable>{refused.text}</Body>
          <LinkButton label={app("forget")} onPress={forget} testID="followup-forget" />
        </View>
      ) : null}
      <NextFollowup plan={plan} />
      {plan.as === "person" ? <SomebodyElse clubId={plan.clubId} /> : null}
      {waiting.map(({ followup }) => (
        <Card key={followup.clientId} testID={`followup-waiting-${followup.clientId}`}>
          <Muted>{[t("followups.you"), dates.day(followup.day)].join(" · ")}</Muted>
          <Body>{followup.text}</Body>
          <Muted>{app("waiting")}</Muted>
        </Card>
      ))}
      {items.map((f) =>
        editing === f.id && f.canChange ? (
          <ChangeText
            key={f.id}
            followup={f}
            plan={plan}
            change={change}
            onSaved={() => {
              setEditing(null);
              setDone(t("done.followup"));
            }}
            onCancel={() => {
              change.reset();
              setEditing(null);
            }}
          />
        ) : (
          <Followup
            key={f.id}
            followup={f}
            about={goalText(f.goalId)}
            busy={change.isPending}
            onEdit={() => {
              change.reset();
              setDone(null);
              setEditing(f.id);
            }}
            onRemove={() =>
              confirm(
                t("followups.remove"),
                t("followups.removeText"),
                t("followups.removeConfirm"),
                () =>
                  change.mutate(
                    { removeFollowup: f.id },
                    { onSuccess: () => setDone(t("done.followupRemoved")) },
                  ),
              )
            }
          />
        ),
      )}
      {editing === null && change.error ? (
        <PlanError
          error={change.error}
          retry={() => change.variables && change.mutate(change.variables)}
        />
      ) : null}
      {list.isSuccess && items.length === 0 && waiting.length === 0 ? (
        <Muted>{t("followups.none")}</Muted>
      ) : null}
      {list.isError && !list.data ? (
        <ErrorView error={list.error} onRetry={() => void list.refetch()} />
      ) : null}
      {list.hasNextPage ? (
        <Button
          kind="secondary"
          label={t("followups.older")}
          busy={list.isFetchingNextPage}
          onPress={() => void list.fetchNextPage()}
          testID="followups-older"
        />
      ) : null}
    </View>
  );
}

/**
 * The day for the next one: everybody who reads the plan sees it, and whoever
 * may write chooses it. Nothing is said when there is none.
 */
function NextFollowup({ plan }: { plan: DevelopmentPlan }) {
  const t = useTranslations("developmentPlans");
  const cancel = useTranslations("mobile")("cancel");
  const theme = useTheme();
  const online = useOnline();
  const dates = usePlanDates();
  const change = useChangePlan(plan.id);
  const zone = useMyClubs().data?.clubs.find((c) => c.club.id === plan.clubId)?.club.timeZone;
  /** The day being chosen; null: not choosing. */
  const [day, setDay] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string | null>(null);
  // Not in a plan that the phone kept from before, and gone once the day has passed.
  const kept = plan.nextFollowupOn ?? null;
  const today = dayIn(zone);
  const next = kept && kept >= today ? kept : null;
  const mayWrite = plan.can.writeFollowup;
  if (!next && !mayWrite) return null;
  const save = (to: string | null) => {
    if (to !== null && (to <= today || to > addDays(today, DEVELOPMENT_PLAN_LIMITS.nextDays)))
      return setError(to === "" ? "required" : "development_next_day");
    change.mutate(
      { nextFollowup: to },
      {
        onSuccess: () => {
          setDay(null);
          setDone(t(to ? "done.next" : "done.nextRemoved"));
        },
      },
    );
  };
  return (
    <View style={{ gap: theme.space(2) }} testID="next-followup">
      {next ? (
        <View>
          <Body style={{ fontWeight: "600" }}>{t("next.title")}</Body>
          <Body testID="next-followup-on">{t("next.on", { date: dates.day(next) })}</Body>
          {mayWrite ? null : <Muted>{t("next.told")}</Muted>}
        </View>
      ) : null}
      <Done text={done} />
      {mayWrite && day !== null ? (
        <>
          <DateTimeField
            label={t("next.day")}
            hint={t("next.hint")}
            name="next-followup-day"
            mode="date"
            value={day}
            onChange={(value) => {
              setError(undefined);
              setDay(value);
            }}
            error={error}
          />
          <Button
            label={t("next.save")}
            disabled={!online}
            busy={change.isPending}
            onPress={() => save(day)}
            testID="next-followup-save"
          />
          {next ? (
            <Button
              kind="secondary"
              label={t("next.remove")}
              disabled={!online}
              busy={change.isPending}
              onPress={() => save(null)}
              testID="next-followup-remove"
            />
          ) : null}
          <NeedsConnection />
          <LinkButton label={cancel} onPress={() => setDay(null)} testID="next-followup-cancel" />
        </>
      ) : mayWrite ? (
        <LinkButton
          label={t(next ? "next.change" : "next.choose")}
          onPress={() => {
            change.reset();
            setDone(null);
            setError(undefined);
            setDay(next ?? "");
          }}
          testID="next-followup-open"
        />
      ) : null}
      {change.error ? (
        <PlanError
          error={change.error}
          retry={() => change.variables && change.mutate(change.variables)}
        />
      ) : null}
    </View>
  );
}

function Followup({
  followup: f,
  about,
  busy,
  onEdit,
  onRemove,
}: {
  followup: DevelopmentFollowup;
  about: string | null;
  busy: boolean;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const t = useTranslations("developmentPlans.followups");
  const online = useOnline();
  const dates = usePlanDates();
  const writer = useWriter();
  return (
    <Card testID={`followup-${f.id}`}>
      {f.mine ? (
        <Body style={{ fontWeight: "600" }}>{t("you")}</Body>
      ) : f.author ? (
        <PersonName person={f.author} avatar="xs" />
      ) : (
        <Body style={{ fontWeight: "600" }}>{writer(f.writtenAs)}</Body>
      )}
      <Muted>{dates.day(f.day)}</Muted>
      {about ? <Muted>{about}</Muted> : null}
      <Body>{f.text}</Body>
      {f.canChange && online && !busy ? (
        <>
          <LinkButton label={t("change")} onPress={onEdit} testID="followup-change" />
          <LinkButton label={t("remove")} onPress={onRemove} testID="followup-remove" />
        </>
      ) : null}
    </Card>
  );
}

function ChangeText({
  followup,
  plan,
  change,
  onSaved,
  onCancel,
}: {
  followup: DevelopmentFollowup;
  plan: DevelopmentPlan;
  change: ReturnType<typeof useChangePlan>;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const [text, setText] = useState(followup.text);
  const save = () =>
    change.mutate({ followupId: followup.id, text: text.trim() }, { onSuccess: onSaved });
  return (
    <View style={{ gap: theme.space(3) }} testID="followup-edit">
      <BeforeWriting plan={plan} />
      <TextField
        label={t("developmentPlans.followups.text")}
        hint={t("developmentPlans.followups.changeHint")}
        name="followup-change"
        value={text}
        onChange={setText}
        multiline
        maxLength={DEVELOPMENT_PLAN_LIMITS.followup}
        error={text.trim() === "" ? "required" : formErrorsOf(change.error).fields.text}
      />
      <PlanError error={change.error} retry={save} />
      <Button
        label={t("developmentPlans.followups.save")}
        disabled={!online || text.trim() === ""}
        busy={change.isPending}
        onPress={save}
        testID="followup-change-save"
      />
      <NeedsConnection />
      <LinkButton label={t("mobile.cancel")} onPress={onCancel} testID="followup-change-cancel" />
    </View>
  );
}

const WHOLE = "whole";

function FollowupForm({
  plan,
  onClose,
}: {
  plan: DevelopmentPlan;
  /** What was done, or null. */
  onClose: (done: string | null) => void;
}) {
  const t = useTranslations();
  const tt = useTranslations("developmentPlans");
  const app = useTranslations("developmentPlansApp");
  const theme = useTheme();
  const online = useOnline();
  const dates = usePlanDates();
  const save = useOutbox();
  const zone = useMyClubs().data?.clubs.find((c) => c.club.id === plan.clubId)?.club.timeZone;
  const { refused, forget } = useRefusedFollowup(plan.id);
  const leads = plan.as === "leader";
  const { draft, asked } = useDraft(plan.id, leads);
  const changeDraft = useChangeDraft(plan.id);
  const templates = useFollowupTemplates(plan.id, true);
  const goals = plan.goals.filter((g) => g.status !== "proposed");
  /** Null: not touched yet; then it is what was refused, or the draft. */
  const [typed, setTyped] = useState<{ text: string; goalId: string | null } | null>(null);
  const [day, setDay] = useState("");
  const [found, setFound] = useState<Record<string, string>>({});
  const now = typed ?? refused ?? draft ?? { text: "", goalId: null };
  const goalId = goals.some((g) => g.id === now.goalId) ? now.goalId : null;
  const text = now.text.trim();
  // A refusal that comes while the form is open: its words, unless others are being written.
  const refusedText = refused?.text;
  useEffect(() => {
    if (refusedText !== undefined) setTyped((was) => (was?.text.trim() ? was : null));
  }, [refusedText]);
  if (!asked) return null;

  const send = () => {
    const today = dayIn(zone);
    const errors: Record<string, string> = {
      ...(text === "" ? { text: "required" } : {}),
      ...(day !== "" && (day > today || day < addDays(today, -365))
        ? { day: "development_followup_day" }
        : {}),
    };
    setFound(errors);
    if (Object.keys(errors).length > 0) return;
    save({
      kind: "developmentFollowup",
      planId: plan.id,
      followup: { clientId: messageId(), text, day: day || today, goalId },
    });
    forget();
    // The row that waits says it: the server may still refuse it.
    onClose(null);
  };
  const keepDraft = () =>
    changeDraft.mutate(
      { text, goalId },
      {
        onSuccess: () => {
          forget();
          onClose(tt("done.draft"));
        },
      },
    );
  const close = () => {
    if (!typed?.text.trim() && !refused) return onClose(null);
    Alert.alert(app("forget"), undefined, [
      { text: t("mobile.cancel"), style: "cancel" },
      {
        text: app("forget"),
        style: "destructive",
        onPress: () => {
          forget();
          onClose(null);
        },
      },
    ]);
  };
  return (
    <View style={{ gap: theme.space(3) }} testID="followup-form">
      <BeforeWriting plan={plan} />
      <HowToWrite />
      {refused ? <Body testID="followup-refused">{app("refused")}</Body> : null}
      {draft ? (
        <View testID="followup-draft">
          <Muted>{tt("draft.until", { date: dates.at(draft.expiresAt) })}</Muted>
          <LinkButton
            label={tt("draft.remove")}
            onPress={() =>
              changeDraft.mutate(null, { onSuccess: () => onClose(tt("done.draftRemoved")) })
            }
            testID="followup-draft-remove"
          />
        </View>
      ) : null}
      {templates.length > 0 ? (
        <View testID="followup-templates">
          <Body style={{ fontWeight: "600" }}>{tt("templates.title")}</Body>
          <Muted>{tt("templates.hint")}</Muted>
          {templates.map((template) => (
            <LinkButton
              key={template.id}
              label={template.name}
              onPress={() => {
                setFound({});
                setTyped({ text: withDevelopmentTemplate(now.text, template), goalId });
              }}
              testID={`followup-template-${template.id}`}
            />
          ))}
        </View>
      ) : null}
      <TextField
        label={tt("followups.text")}
        name="followup-text"
        value={now.text}
        onChange={(value) => {
          setFound({});
          setTyped({ text: value, goalId });
        }}
        multiline
        maxLength={DEVELOPMENT_PLAN_LIMITS.followup}
        error={found.text}
        hint={tt("followups.changeHint")}
      />
      {goals.length > 0 ? (
        <Choice<string>
          label={tt("followups.goal")}
          name="followup-goal"
          value={goalId ?? WHOLE}
          onChange={(to) => setTyped({ text: now.text, goalId: to === WHOLE ? null : to })}
          options={[
            { value: WHOLE, label: tt("followups.whole") },
            ...goals
              .filter((g) => g.status === "active" || g.id === goalId)
              .map((g) => ({ value: g.id, label: g.text })),
          ]}
        />
      ) : null}
      <DateTimeField
        label={tt("followups.day")}
        hint={tt("followups.dayHint")}
        name="followup-day"
        mode="date"
        optional
        value={day}
        onChange={setDay}
        error={found.day}
      />
      <Button
        label={
          leads ? tt("followups.give", { name: personLabel(plan.person) }) : tt("followups.save")
        }
        onPress={send}
        testID="followup-send"
      />
      {leads ? (
        <View style={{ gap: theme.space(1) }} testID="followup-draft-save">
          <Button
            kind="secondary"
            label={tt("draft.save")}
            disabled={!online || text === ""}
            busy={changeDraft.isPending}
            onPress={keepDraft}
            testID="followup-keep-draft"
          />
          <Muted>{tt("draft.hint")}</Muted>
          <NeedsConnection />
        </View>
      ) : null}
      <PlanError
        error={changeDraft.error}
        retry={() =>
          changeDraft.variables !== undefined && changeDraft.mutate(changeDraft.variables)
        }
      />
      <LinkButton label={t("mobile.cancel")} onPress={close} testID="followup-cancel" />
    </View>
  );
}
