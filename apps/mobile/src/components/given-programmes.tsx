// SPDX-License-Identifier: AGPL-3.0-only
// What a programme from a leader says wherever it is shown (P3.38 part B,
// ADR 0100): who wrote it and when, that it is not health care; the answer
// for oneself or a child; and "Anmäl". An offer: nothing here says that
// somebody has not answered, and no leader is told of "Inte nu".
import {
  GIVEN_REPORT_REASONS,
  type GivenProgramme,
  type GivenReportReason,
  PERSON_PROGRAMME_TEXT_VERSION,
  personLabel,
  type PersonSummary,
} from "@laganda/shared";
import { router } from "expo-router";
import { useState } from "react";
import { Alert, View } from "react-native";
import { useTranslations } from "use-intl";

import { type Offer, useAnswerGiven, useOffers, useReportGiven } from "../api/given-programmes.ts";
import { useMyWards } from "../api/queries.ts";
import { useFormatter } from "../i18n/use-formatter.ts";
import { useSession } from "../state/session.tsx";
import { useTheme } from "../theme.ts";
import { Choice, FormError, formErrorsOf, SwitchField, TextField, useOnline } from "./form.tsx";
import { PersonName } from "./person-name.tsx";
import { useProtectScreen } from "./protect-screen.ts";
import { Body, Button, LinkButton, Muted, Row, Section } from "./ui.tsx";

interface Origin {
  author: PersonSummary | null;
  clubName: string | null;
}

/** "Program från Erik", or from a leader whose name is not the reader's to know. */
export function useFrom() {
  const t = useTranslations("givenProgrammes");
  return ({ author, clubName }: Origin): string =>
    author
      ? t("from", { name: personLabel(author) })
      : clubName
        ? t("fromClub", { club: clubName })
        : t("fromSomebody");
}

/** Who wrote it and when, and that it is not health care: on every page that shows one. */
export function AboutGiven({
  origin,
  givenAt,
  changedAt = null,
}: {
  origin: Origin;
  givenAt: string;
  changedAt?: string | null;
}) {
  const t = useTranslations("givenProgrammes");
  const theme = useTheme();
  const format = useFormatter();
  const day = (at: string) => format.dateTime(new Date(at), { dateStyle: "medium" });
  const { author, clubName } = origin;
  useProtectScreen(author?.protected === true, `given-programme-${author?.id ?? ""}`);
  return (
    <View style={{ gap: theme.space(1) }} testID="given-about">
      <Body>
        {author
          ? t("author", { name: personLabel(author) })
          : clubName
            ? t("authorClub", { club: clubName })
            : t("authorSomebody")}
      </Body>
      <Muted>
        {[
          ...(author && clubName ? [clubName] : []),
          t("givenOn", { date: day(givenAt) }),
          ...(changedAt ? [t("changedOn", { date: day(changedAt) })] : []),
        ].join(" · ")}
      </Muted>
      <Body style={{ fontWeight: "600" }} testID="given-not-care">
        {t("notCare")}
      </Body>
    </View>
  );
}

/**
 * What a leader is told: how many of a team have added it, from five people,
 * or that the one it is for has. Nothing at all when they have not.
 */
export function Added({
  item: { added, isAdded, person },
}: {
  item: Pick<GivenProgramme, "added" | "isAdded" | "person">;
}) {
  const t = useTranslations("givenProgrammes.leader");
  if (added !== null) {
    return <Muted testID="given-added-count">{t("addedCount", { count: added })}</Muted>;
  }
  if (!isAdded) return null;
  return (
    <Muted testID="given-added-one">
      {person ? t("addedOne", { name: personLabel(person) }) : t("addedSomebody")}
    </Muted>
  );
}

/** What has come from leaders and is not answered, or put aside; nothing at all when there is none. */
export function Offers({
  personId,
  state,
}: {
  /** Null: one's own, or whoever one is viewing as. */
  personId: string | null;
  state: "new" | "put_aside";
}) {
  const t = useTranslations("givenProgrammes");
  const theme = useTheme();
  const from = useFrom();
  const offers = useOffers(personId).data?.items ?? [];
  // Another state is from a newer server: shown, never lost.
  const items = offers.filter((o) => (o.state === "put_aside") === (state === "put_aside"));
  useProtectScreen(
    items.some((o) => o.author?.protected),
    `offers-${state}-${personId ?? "me"}`,
  );
  if (items.length === 0) return null;
  const later = state === "put_aside";
  return (
    <Section title={t(later ? "mine.laterTitle" : "mine.newTitle")} testID={`offers-${state}`}>
      {later ? <Muted style={{ paddingTop: theme.space(2) }}>{t("mine.laterText")}</Muted> : null}
      {items.map((offer: Offer, i) => (
        <Row
          key={offer.id}
          last={i === items.length - 1}
          onPress={() => router.push(`/my-training/given/${offer.id}`)}
          testID="offer"
        >
          <Body style={{ fontWeight: "600" }}>{from(offer)}</Body>
          <Body>{offer.title}</Body>
          <Muted>{offer.groupName}</Muted>
        </Row>
      ))}
    </Section>
  );
}

// --- The answer --------------------------------------------------------------------------------------

type Mine = GivenProgramme["people"][number];

/** For oneself and each child it is for. */
export function GivenAnswers({ programme }: { programme: GivenProgramme }) {
  const { personId: me } = useSession();
  const wards = useMyWards().data?.wards ?? [];
  return programme.people.map((mine) => (
    <Answer
      key={mine.personId}
      programme={programme}
      mine={mine}
      self={mine.personId === me}
      ward={wards.find((w) => w.person.id === mine.personId)?.person ?? null}
    />
  ));
}

function Answer({
  programme: { id, revision, toOne, textVersion },
  mine: { personId, state, canAnswer, programmeId, newer },
  self,
  ward,
}: {
  programme: GivenProgramme;
  mine: Mine;
  self: boolean;
  ward: PersonSummary | null;
}) {
  const t = useTranslations();
  const g = useTranslations("givenProgrammes");
  const theme = useTheme();
  const online = useOnline();
  const answer = useAnswerGiven(id);
  // One for one person: the text is read before the yes, and the yes is its own.
  const [reading, setReading] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [needed, setNeeded] = useState(false);
  const [done, setDone] = useState<"added" | "newer" | null>(null);
  useProtectScreen(ward?.protected === true, `given-ward-${personId}`);
  const name = ward ? personLabel(ward) : null;
  const errors = formErrorsOf(answer.error);
  const added = state === "added";
  const add = () => {
    if (textVersion !== null && !reading) return setReading(true);
    if (textVersion !== null && !agreed) return setNeeded(true);
    answer.mutate(
      { kind: "add", personId, revision, textVersion },
      {
        onSuccess: () => {
          setReading(false);
          setAgreed(false);
          setDone(added ? "newer" : "added");
        },
        // It may be another by now: read again, and agreed to again.
        onError: () => setAgreed(false),
      },
    );
  };
  const oldApp = textVersion !== null && textVersion !== PERSON_PROGRAMME_TEXT_VERSION;
  const consent =
    reading && !oldApp ? (
      <View style={{ gap: theme.space(2) }} testID="given-consent">
        <Body style={{ fontWeight: "600" }}>{g("consent.title")}</Body>
        <Body testID="given-consent-text">
          {t(`consentTexts.person_programme.v${PERSON_PROGRAMME_TEXT_VERSION}`)}
        </Body>
        <SwitchField
          name="given-consent-yes"
          label={g("consent.yes")}
          value={agreed}
          onChange={(yes) => {
            setAgreed(yes);
            setNeeded(false);
          }}
        />
        {needed ? (
          <Body style={{ color: theme.colors.danger }} testID="given-consent-needed">
            {g("consent.needed")}
          </Body>
        ) : null}
      </View>
    ) : null;
  const button = oldApp ? (
    <Muted testID="given-old-app">{t("givenProgrammesApp.updateApp")}</Muted>
  ) : (
    <Button
      label={g(added ? "newer.use" : "mine.add")}
      accessibilityLabel={[g(added ? "newer.use" : "mine.add"), ...(name ? [name] : [])].join(": ")}
      disabled={!online}
      busy={answer.isPending && answer.variables.kind === "add"}
      onPress={add}
      testID="given-add"
    />
  );
  return (
    <Section testID={`given-answer-${personId}`}>
      <View style={{ gap: theme.space(2), paddingVertical: theme.space(3) }}>
        {ward && !self ? <PersonName person={ward} avatar="xs" /> : null}
        <Muted testID="given-who-reads">
          {!toOne
            ? g("mine.countSeen")
            : self || !name
              ? g("mine.onlyTwo")
              : g("mine.onlyTwoWard", { name })}
        </Muted>
        {added ? (
          <>
            <Body testID="given-added">
              {g(
                done === "newer"
                  ? "newer.done"
                  : done !== "added"
                    ? "mine.alreadyAdded"
                    : self
                      ? "mine.added"
                      : "mine.addedWard",
              )}
            </Body>
            {programmeId ? (
              <LinkButton
                label={g(self ? "mine.openCopy" : "mine.openCopyWard")}
                onPress={() => router.push(`/my-training/programmes/${programmeId}`)}
                testID="given-open-copy"
              />
            ) : null}
            {newer ? (
              <View style={{ gap: theme.space(2) }} testID="given-newer">
                <Body style={{ fontWeight: "600" }}>{g("newer.this")}</Body>
                <Muted>{g(self ? "newer.text" : "newer.textWard")}</Muted>
                {canAnswer ? (
                  <>
                    <Muted>{g("newer.useText")}</Muted>
                    {consent}
                    {button}
                  </>
                ) : null}
              </View>
            ) : null}
          </>
        ) : canAnswer ? (
          <>
            <Body>{self || !name ? g("mine.free") : g("mine.freeWard", { name })}</Body>
            {state === "put_aside" ? (
              <Muted testID="given-put-aside">{g("mine.putAside")}</Muted>
            ) : null}
            {consent}
            {button}
            {state === "put_aside" ? null : (
              <Button
                kind="secondary"
                label={g("mine.notNow")}
                accessibilityLabel={[g("mine.notNow"), ...(name ? [name] : [])].join(": ")}
                disabled={!online}
                busy={answer.isPending && answer.variables.kind === "putAside"}
                onPress={() => {
                  setReading(false);
                  answer.mutate({ kind: "putAside", personId });
                }}
                testID="given-not-now"
              />
            )}
          </>
        ) : self ? (
          <Body testID="given-others-answer">{g("mine.guardianAnswers")}</Body>
        ) : name ? (
          <Body testID="given-others-answer">{g("mine.childAnswers", { name })}</Body>
        ) : null}
        {errors.form === "training_consent_required" ? (
          <>
            <Body testID="given-needs-training">{g("mine.needsTraining")}</Body>
            <Button
              label={g("mine.toTraining")}
              onPress={() => {
                answer.reset();
                router.push(`/my-training?back=1${self ? "" : `&personId=${personId}`}`);
              }}
              testID="given-to-training"
            />
          </>
        ) : (
          <FormError errors={errors} />
        )}
        {canAnswer && !online ? <Muted>{t("mobile.needsConnection")}</Muted> : null}
      </View>
    </Section>
  );
}

// --- "Anmäl" -----------------------------------------------------------------------------------------

/** For everybody who opens it but its writer; on the leader's page and on a copy. */
export function ReportGiven({
  givenId,
  copyId,
  onSent,
}: {
  givenId: string | null;
  copyId: string | null;
  onSent: () => void;
}) {
  const t = useTranslations("givenProgrammes.report");
  const mobile = useTranslations("mobile");
  const theme = useTheme();
  const online = useOnline();
  const report = useReportGiven({ givenId, copyId });
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<GivenReportReason | "">("");
  const [missing, setMissing] = useState(false);
  const [note, setNote] = useState("");
  if (!open)
    return (
      <LinkButton label={t("open")} onPress={() => setOpen(true)} testID="given-report-open" />
    );
  return (
    <Section title={t("open")} testID="given-report">
      <View style={{ gap: theme.space(2), paddingVertical: theme.space(3) }}>
        <Body>{t("about")}</Body>
        <Muted>{t("again")}</Muted>
        <Choice<GivenReportReason | "">
          label={t("title")}
          name="given-reason"
          value={reason}
          onChange={(value) => {
            setReason(value);
            setMissing(false);
          }}
          error={missing ? "required" : undefined}
          options={GIVEN_REPORT_REASONS.map((r) => ({ value: r, label: t(`reasons.${r}`) }))}
        />
        <TextField
          label={t("note")}
          name="given-note"
          value={note}
          onChange={setNote}
          multiline
          maxLength={1000}
        />
        <FormError errors={formErrorsOf(report.error)} />
        <Button
          label={t("send")}
          disabled={!online}
          busy={report.isPending}
          onPress={() => {
            if (reason === "") return setMissing(true);
            report.mutate(
              { reason, note: note.trim() || null },
              {
                onSuccess: () => {
                  Alert.alert(t("open"), t("sent"));
                  onSent();
                },
              },
            );
          }}
          testID="given-report-send"
        />
        {online ? null : <Muted>{mobile("needsConnection")}</Muted>}
        <LinkButton label={mobile("cancel")} onPress={() => setOpen(false)} />
      </View>
    </Section>
  );
}
