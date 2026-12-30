// SPDX-License-Identifier: AGPL-3.0-only
// What the pages of a development plan (P3.41, docs/dpia-development-plan.md
// sections 5 and 12) say in the same words wherever they say it: what a plan
// waits for and when it is deleted, the consent before a yes, who will read
// what is about to be written, how to write, and who else one can talk to.
import {
  type ConsentToDevelopmentPlanInput,
  DEVELOPMENT_PLAN_TEXT_VERSION,
  type DevelopmentPlan,
  personLabel,
} from "@laganda/shared";
import { type ReactNode, useEffect, useState } from "react";
import { AccessibilityInfo, Alert, Linking, View } from "react-native";
import { useTimeZone, useTranslations } from "use-intl";

import { useMyClubs } from "../api/queries.ts";
import { useFormatter } from "../i18n/use-formatter.ts";
import { useTheme } from "../theme.ts";
import { webUrl } from "../web-url.ts";
import { FormError, formErrorsOf, SwitchField, useOnline } from "./form.tsx";
import { ActionError } from "./step-up.tsx";
import { Body, Button, Heading, LinkButton, Muted, Section } from "./ui.tsx";

/** "12 mars 2027" for a day, or for a moment in the reader's own time. */
export function usePlanDates() {
  const format = useFormatter();
  const timeZone = useTimeZone() ?? "UTC";
  return {
    day: (day: string) =>
      format.dateTime(new Date(`${day}T12:00:00Z`), { dateStyle: "medium", timeZone: "UTC" }),
    at: (at: string) => format.dateTime(new Date(at), { dateStyle: "medium", timeZone }),
    /** With the time of day. */
    when: (at: string) =>
      format.dateTime(new Date(at), { dateStyle: "medium", timeStyle: "short", timeZone }),
  };
}

/** What was just done, read out when it appears (ADR 0055, rule 10). */
export function Done({ text }: { text: string | null }) {
  const theme = useTheme();
  useEffect(() => {
    if (text) AccessibilityInfo.announceForAccessibility(text);
  }, [text]);
  if (!text) return null;
  return (
    <Body style={{ color: theme.colors.accent, fontWeight: "600" }} testID="plan-done">
      {`✓ ${text}`}
    </Body>
  );
}

/** Why something did not work, or a chance to sign in again and go on. */
export function PlanError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <ActionError error={error} retry={retry}>
      <FormError errors={formErrorsOf(error)} />
    </ActionError>
  );
}

export const NeedsConnection = () => {
  const t = useTranslations("mobile");
  return useOnline() ? null : <Muted testID="needs-connection">{t("needsConnection")}</Muted>;
};

/** Something that somebody wrote. */
export function Card({ children, testID }: { children: ReactNode; testID: string }) {
  const theme = useTheme();
  return (
    <View
      style={{
        gap: theme.space(1),
        padding: theme.space(3),
        borderWidth: 1,
        borderColor: theme.colors.border,
        borderRadius: 8,
        backgroundColor: theme.colors.surface,
      }}
      testID={testID}
    >
      {children}
    </View>
  );
}

/** Asks once more, with what it leads to. */
export function useConfirm() {
  const cancel = useTranslations("mobile")("cancel");
  return (title: string, text: string, yes: string, onYes: () => void) =>
    Alert.alert(title, text, [
      { text: cancel, style: "cancel" },
      { text: yes, style: "destructive", onPress: onYes },
    ]);
}

/** Whether it is open, whose yes it waits for, and when it is deleted. */
export function PlanState({
  plan,
  self,
  name,
}: {
  plan: Pick<DevelopmentPlan, "state" | "waitingFor" | "readOnly" | "deletedOn"> & {
    as: string;
  };
  self: boolean;
  name: string;
}) {
  const t = useTranslations("developmentPlans");
  const theme = useTheme();
  const dates = usePlanDates();
  const { state, waitingFor, readOnly, deletedOn } = plan;
  const birthDate = waitingFor.includes("birth_date");
  const waits = state === "waiting" && !birthDate;
  if (state !== "waiting" && state !== "ended" && !readOnly && !deletedOn) return null;
  return (
    <View style={{ gap: theme.space(1) }} testID="plan-state">
      {birthDate ? <BirthDate self={self} /> : null}
      {waits && waitingFor.includes(plan.as) ? (
        <Body style={{ fontWeight: "600" }}>{t("state.waitingYou")}</Body>
      ) : null}
      {waits && plan.as !== "person" && waitingFor.includes("person") ? (
        <Body>{t("state.waitingPerson", { name })}</Body>
      ) : null}
      {waits && plan.as !== "guardian" && waitingFor.includes("guardian") ? (
        <Body>{t("state.waitingGuardian")}</Body>
      ) : null}
      {state === "waiting" ? <Muted>{t("state.meanwhile")}</Muted> : null}
      {state === "ended" ? (
        <Body>{t("state.ended")}</Body>
      ) : readOnly ? (
        <Body>{t("state.readOnly")}</Body>
      ) : null}
      {deletedOn ? (
        <Body testID="plan-deleted-on">{t("state.deletedOn", { date: dates.day(deletedOn) })}</Body>
      ) : null}
    </View>
  );
}

/** Nothing can be agreed to before it is filled in, which is done on the web. */
export function BirthDate({ self }: { self: boolean }) {
  const t = useTranslations("developmentPlans.birthDate");
  return (
    <View testID="plan-birth-date">
      <Body>{t("text")}</Body>
      {self ? (
        <LinkButton
          label={t("link")}
          onPress={() => void Linking.openURL(webUrl("/me/profile"))}
          testID="plan-birth-date-link"
        />
      ) : (
        <Muted>{t("ask")}</Muted>
      )}
    </View>
  );
}

/**
 * The yes: who will read it and the whole text come before the button. For a
 * child under 13 a guardian also says that the child has been asked.
 */
export function PlanConsent({
  title,
  readsTeam,
  self,
  name,
  askChild,
  chooser,
  ready = true,
  yes,
  busy,
  error,
  onYes,
  onCancel,
}: {
  title: string;
  /** The team's name, when it is known which. */
  readsTeam: string | null;
  self: boolean;
  name: string;
  /** Under 13: the guardian says that the child wants it. */
  askChild: boolean;
  chooser?: ReactNode;
  ready?: boolean;
  yes: string;
  busy: boolean;
  error: unknown;
  onYes: (yes: ConsentToDevelopmentPlanInput) => void;
  onCancel?: () => void;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const [childAsked, setChildAsked] = useState(false);
  const give = () => onYes({ textVersion: DEVELOPMENT_PLAN_TEXT_VERSION, childAsked });
  return (
    <View style={{ gap: theme.space(3) }} testID="plan-consent">
      <Heading level={2}>{title}</Heading>
      <Body>{t("developmentPlans.start.what")}</Body>
      {chooser}
      <Body testID="plan-consent-readers">
        {readsTeam === null
          ? t("developmentPlans.start.reads")
          : t("developmentPlans.start.readsTeam", { group: readsTeam })}
      </Body>
      {/* From 13 to 15 both say yes; the page does not know how old the person is. */}
      {askChild ? null : <Muted>{t("developmentPlans.start.both")}</Muted>}
      <Body style={{ fontWeight: "700" }}>{t("developmentPlans.start.textTitle")}</Body>
      <Body testID="plan-consent-text">
        {t(`consentTexts.development_plan.v${DEVELOPMENT_PLAN_TEXT_VERSION}`)}
      </Body>
      {!self && askChild ? (
        <SwitchField
          label={t("developmentPlans.start.childAsked", { name })}
          value={childAsked}
          onChange={setChildAsked}
          name="plan-child-asked"
        />
      ) : null}
      <PlanError error={error} retry={give} />
      <Button
        label={yes}
        disabled={!online || !ready || (askChild && !self && !childAsked)}
        busy={busy}
        onPress={give}
        testID="plan-consent-yes"
      />
      <NeedsConnection />
      {onCancel ? (
        <LinkButton
          label={t("developmentPlans.start.notNow")}
          onPress={onCancel}
          testID="plan-consent-no"
        />
      ) : null}
    </View>
  );
}

/** Whether guardians read it: `maybe` when some readers' names are not for the caller. */
const guardians = ({ readers, readersHidden }: DevelopmentPlan) =>
  readers.some((r) => r.as === "guardian")
    ? ("guardians" as const)
    : readersHidden > 0
      ? ("maybe" as const)
      : ("alone" as const);

/** Said before the first word: who reads it, at once, and not to write diagnoses. */
export function BeforeWriting({
  plan,
  talk = false,
}: {
  plan: DevelopmentPlan;
  /** In the conversation, where a guardian always writes. */
  talk?: boolean;
}) {
  const t = useTranslations("developmentPlans.before");
  const theme = useTheme();
  const name = personLabel(plan.person);
  return (
    <View style={{ gap: theme.space(1) }} testID="plan-before-writing">
      {plan.as === "leader" ? (
        <>
          <Body style={{ fontWeight: "600" }}>{t(`leader.${guardians(plan)}`, { name })}</Body>
          <Body>{t("leaderAll")}</Body>
        </>
      ) : plan.as === "guardian" ? (
        <Body style={{ fontWeight: "600" }}>
          {t(talk || plan.can.writeFollowup ? "guardianWrites" : "guardianReads", { name })}
        </Body>
      ) : (
        <Body style={{ fontWeight: "600" }}>{t(`person.${guardians(plan)}`)}</Body>
      )}
      <Body>{t("noDiagnoses")}</Body>
    </View>
  );
}

/** "Så här skriver du": what one does, not how one is. */
export function HowToWrite() {
  const t = useTranslations("developmentPlans.howTo");
  const theme = useTheme();
  return (
    <Section title={t("title")} collapsible initiallyCollapsed testID="plan-how-to">
      <View style={{ gap: theme.space(2), paddingVertical: theme.space(2) }}>
        <Body>{t("text")}</Body>
        <Body style={{ fontWeight: "600" }}>{t("good")}</Body>
        <Body>{t("good1")}</Body>
        <Body>{t("good2")}</Body>
        <Body style={{ fontWeight: "600" }}>{t("bad")}</Body>
        <Muted>{t("bad1")}</Muted>
        <Muted>{t("bad2")}</Muted>
      </View>
    </Section>
  );
}

/** For what the readers of the plan should not read (DPIA R5). */
export function SomebodyElse({ clubId }: { clubId: string }) {
  const t = useTranslations("developmentPlans.talk");
  const theme = useTheme();
  const country = useMyClubs().data?.clubs.find((c) => c.club.id === clubId)?.club.country;
  return (
    <Section title={t("title")} collapsible initiallyCollapsed testID="plan-talk">
      <View style={{ gap: theme.space(2), paddingVertical: theme.space(2) }}>
        <Body>{t("text")}</Body>
        <Body>{t("club")}</Body>
        <Body>{t("child", { country: country ?? "" })}</Body>
        <Body style={{ fontWeight: "600" }}>{t("now")}</Body>
      </View>
    </Section>
  );
}
