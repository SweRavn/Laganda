// SPDX-License-Identifier: AGPL-3.0-only
// The club asks a group's leaders whether somebody is still there (P3.40 B,
// ADR 0102). Never why, and never about the reader or their own child. An
// answer is saved with one tap and changes nothing by itself.
import { isUuid, MEMBER_QUESTION_ANSWERS } from "@laganda/shared";
import { personLabel, PersonName } from "@laganda/ui";
import { LinkButton } from "@laganda/ui/links";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ActionForm } from "../../../../../components/action-form.tsx";
import { FormError } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { TapChoice } from "../../../../../components/tap-choice.tsx";
import { getGroup, getMemberQuestions } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("fees.memberQuestions.title") };
}

export default async function MemberQuestionsPage({ params, searchParams }: Props) {
  const [{ groupId }, query, t] = await Promise.all([params, searchParams, getTranslations()]);
  const group = await getGroup(groupId);
  if (!group.canAnswerMemberQuestions) notFound();
  const cursor = typeof query.cursor === "string" && isUuid(query.cursor) ? query.cursor : null;
  const questions = await getMemberQuestions(group.clubId, group.id, cursor);
  if (!questions) notFound();
  const protectedLabel = t("protected.tooltip");
  return (
    <div className="max-w-3xl space-y-4" data-testid="member-questions-page">
      <PageHeading helpTopic="member.questions">{t("fees.memberQuestions.title")}</PageHeading>
      <FormError code={query.error} />
      {questions.items.length === 0 ? (
        <p className="text-muted">{t("fees.memberQuestions.none")}</p>
      ) : (
        <>
          <p>{t("fees.memberQuestions.intro")}</p>
          <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
            {questions.items.map((q) => (
              <li key={q.id} className="space-y-2 p-3" data-testid="member-question">
                <PersonName person={q.person} protectedLabel={protectedLabel} />
                <ActionForm action="answer-member-question">
                  <input type="hidden" name="clubId" value={group.clubId} />
                  <input type="hidden" name="groupId" value={group.id} />
                  <input type="hidden" name="questionId" value={q.id} />
                  <fieldset className="flex flex-wrap gap-2">
                    <legend className="sr-only">
                      {t("fees.memberQuestions.answerFor", {
                        name: personLabel(q.person),
                      })}
                    </legend>
                    {MEMBER_QUESTION_ANSWERS.map((answer) => (
                      <TapChoice
                        key={answer}
                        name="answer"
                        value={answer}
                        chosen={q.answer === answer}
                        testId={`member-question-${answer}`}
                      >
                        {t(`fees.memberQuestions.${answer}`)}
                      </TapChoice>
                    ))}
                  </fieldset>
                </ActionForm>
              </li>
            ))}
          </ul>
        </>
      )}
      {questions.nextCursor ? (
        <LinkButton href={`/groups/${group.id}/member-questions?cursor=${questions.nextCursor}`}>
          {t("fees.runMore")}
        </LinkButton>
      ) : null}
    </div>
  );
}
