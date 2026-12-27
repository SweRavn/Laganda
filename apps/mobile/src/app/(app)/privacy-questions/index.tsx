// SPDX-License-Identifier: AGPL-3.0-only
// "Fråga om dina uppgifter" (P3.31, ADR 0091), as the web's
// /me/privacy/questions: my questions to the clubs, and a new one for me or a
// child I am a guardian of.
import { enumKey } from "@laganda/i18n";
import {
  isFullGuardianshipKind,
  personLabel,
  PRIVACY_CASE_KINDS,
  PRIVACY_CASE_TEXT_MAX,
  type PrivacyCaseKind,
} from "@laganda/shared";
import { router } from "expo-router";
import { useState } from "react";
import { useTranslations } from "use-intl";

import { useAskQuestion, useMyQuestions } from "../../../api/privacy-questions.ts";
import { useMyClubs, useMyWards } from "../../../api/queries.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import {
  Choice,
  FormError,
  formErrorsOf,
  mergeErrors,
  SwitchField,
  TextField,
  useOnline,
} from "../../../components/form.tsx";
import { QuestionRow } from "../../../components/privacy-questions.tsx";
import { Button, LinkButton, Loading, Muted, Screen, Section } from "../../../components/ui.tsx";

const ME = "me";

export default function QuestionsScreen() {
  const t = useTranslations("dataProtection");
  const common = useTranslations("common");
  const questions = useMyQuestions();
  const items = questions.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <Screen
      refreshing={questions.isRefetching}
      onRefresh={() => void questions.refetch()}
      testID="questions-screen"
    >
      <Muted>{t("ask.intro")}</Muted>
      {questions.data ? null : questions.isError ? (
        <ErrorView error={questions.error} onRetry={() => void questions.refetch()} />
      ) : (
        <Loading label={common("loading")} />
      )}
      {items.length > 0 ? (
        <Section title={t("ask.mine")}>
          {items.map((q, i) => (
            <QuestionRow
              key={q.id}
              question={q}
              last={i === items.length - 1 && !questions.hasNextPage}
              onPress={() => router.push(`/privacy-questions/${q.club.id}/${q.id}`)}
            />
          ))}
          {questions.hasNextPage ? (
            <LinkButton label={t("more")} onPress={() => void questions.fetchNextPage()} />
          ) : null}
        </Section>
      ) : null}
      <NewQuestion />
    </Screen>
  );
}

function NewQuestion() {
  const t = useTranslations("dataProtection");
  const all = useTranslations();
  const clubs = useMyClubs();
  const wards = useMyWards();
  const online = useOnline();
  const ask = useAskQuestion();
  const mine = clubs.data?.clubs.map((c) => c.club) ?? [];
  const children = (wards.data?.wards ?? []).filter((w) => isFullGuardianshipKind(w.kind));
  const [club, setClub] = useState("");
  const [who, setWho] = useState(ME);
  const [kind, setKind] = useState<PrivacyCaseKind>("question");
  const [text, setText] = useState("");
  const [aboutContact, setAboutContact] = useState(false);
  const [missing, setMissing] = useState<Record<string, string>>({});
  if (!clubs.data) return null;
  if (mine.length === 0) {
    return (
      <Section title={t("ask.new")}>
        <Muted>{t("ask.noClub")}</Muted>
      </Section>
    );
  }
  const clubId = mine.length === 1 ? mine[0]!.id : club;
  const errors = mergeErrors(missing, formErrorsOf(ask.error));
  const send = () => {
    const left = {
      ...(clubId ? {} : { clubId: "required" }),
      ...(text.trim() ? {} : { text: "required" }),
    };
    setMissing(left);
    if (Object.keys(left).length > 0) return;
    ask.mutate(
      {
        clubId,
        kind,
        text: text.trim(),
        aboutContact,
        ...(who === ME ? {} : { subjectPersonId: who }),
      },
      {
        onSuccess: (made) => {
          setText("");
          router.push(`/privacy-questions/${made.club.id}/${made.id}`);
        },
      },
    );
  };
  return (
    <Section title={t("ask.new")}>
      {mine.length > 1 ? (
        <Choice
          label={t("ask.club")}
          name="clubId"
          options={mine.map((c) => ({ value: c.id, label: c.name }))}
          value={club}
          onChange={setClub}
          error={errors.fields.clubId}
        />
      ) : null}
      {children.length > 0 ? (
        <Choice
          label={t("ask.whose")}
          name="subjectPersonId"
          options={[
            { value: ME, label: t("ask.myself") },
            ...children.map((w) => ({ value: w.person.id, label: personLabel(w.person) })),
          ]}
          value={who}
          onChange={setWho}
          error={errors.fields.subjectPersonId}
        />
      ) : null}
      <Choice
        label={t("ask.what")}
        name="kind"
        options={PRIVACY_CASE_KINDS.map((k) => ({
          value: k,
          label: all(enumKey("dataProtection.kinds", k)),
        }))}
        value={kind}
        onChange={setKind}
      />
      <TextField
        label={t("ask.text")}
        hint={t("ask.textHint")}
        name="text"
        multiline
        maxLength={PRIVACY_CASE_TEXT_MAX}
        value={text}
        onChange={setText}
        error={errors.fields.text}
      />
      <SwitchField
        label={t("ask.aboutContact")}
        name="aboutContact"
        value={aboutContact}
        onChange={setAboutContact}
      />
      <FormError errors={errors} />
      <Button
        label={t("ask.send")}
        disabled={!online}
        busy={ask.isPending}
        onPress={send}
        testID="ask-question"
      />
    </Section>
  );
}
