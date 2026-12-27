// SPDX-License-Identifier: AGPL-3.0-only
// One of my questions about personal data (P3.31, ADR 0091): when the answer
// comes, the conversation with the answer, and more to write.
import { enumKey } from "@laganda/i18n";
import { personLabel, PRIVACY_CASE_TEXT_MAX } from "@laganda/shared";
import { useState } from "react";
import { useTranslations } from "use-intl";

import {
  useMyQuestion,
  useQuestionMessages,
  useWriteAgain,
} from "../../../../api/privacy-questions.ts";
import { DataAge } from "../../../../components/data-age.tsx";
import { ErrorView } from "../../../../components/error-view.tsx";
import { FormError, formErrorsOf, TextField, useOnline } from "../../../../components/form.tsx";
import { Conversation, QuestionStatus } from "../../../../components/privacy-questions.tsx";
import { useIdParam } from "../../../../components/route-id.ts";
import {
  Button,
  Heading,
  LinkButton,
  Loading,
  Muted,
  Screen,
  Section,
} from "../../../../components/ui.tsx";
import NotFound from "../../../+not-found.tsx";

export default function QuestionScreen() {
  const clubId = useIdParam("clubId");
  const caseId = useIdParam("caseId");
  if (!clubId || !caseId) return <NotFound />;
  return <Question clubId={clubId} caseId={caseId} />;
}

function Question({ clubId, caseId }: { clubId: string; caseId: string }) {
  const t = useTranslations("dataProtection");
  const all = useTranslations();
  const question = useMyQuestion(clubId, caseId);
  const messages = useQuestionMessages(clubId, caseId);
  const write = useWriteAgain(clubId, caseId);
  const online = useOnline();
  const [text, setText] = useState("");
  const q = question.data;
  if (!q) {
    if (question.isError)
      return (
        <Screen>
          <ErrorView error={question.error} onRetry={() => void question.refetch()} />
        </Screen>
      );
    return <Loading label={all("common.loading")} />;
  }
  const refresh = () => {
    void question.refetch();
    void messages.refetch();
  };
  const waiting = q.state === "waiting";
  return (
    <Screen
      refreshing={question.isRefetching || messages.isRefetching}
      onRefresh={refresh}
      testID="question-screen"
    >
      <DataAge updatedAt={question.dataUpdatedAt} />
      <Heading>{all(enumKey("dataProtection.kinds", q.kind))}</Heading>
      <Muted>{[q.club.name, ...(q.subject ? [personLabel(q.subject)] : [])].join(" · ")}</Muted>
      <QuestionStatus question={q} />
      {messages.hasNextPage ? (
        <LinkButton label={t("earlier")} onPress={() => void messages.fetchNextPage()} />
      ) : null}
      {messages.data ? (
        <Conversation messages={messages.data.pages.flatMap((p) => p.items)} />
      ) : messages.isError ? (
        <ErrorView error={messages.error} onRetry={() => void messages.refetch()} />
      ) : null}
      <Section title={t(waiting ? "ask.addMore" : "ask.reply")}>
        <TextField
          label={t("ask.text")}
          hint={waiting ? undefined : t("ask.replyHint")}
          name="text"
          multiline
          maxLength={PRIVACY_CASE_TEXT_MAX}
          value={text}
          onChange={setText}
        />
        <FormError errors={formErrorsOf(write.error)} />
        <Button
          label={t("ask.sendMore")}
          disabled={!online || !text.trim()}
          busy={write.isPending}
          onPress={() => write.mutate(text.trim(), { onSuccess: () => setText("") })}
          testID="write-again"
        />
      </Section>
    </Screen>
  );
}
