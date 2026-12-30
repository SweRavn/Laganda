// SPDX-License-Identifier: AGPL-3.0-only
// A team's temporary groups (P3.39 part C, ADR 0101): the questions to its
// leaders, with what a yes means before the buttons; those the team is in,
// which it can leave; and earlier ones. The address of the notice.
import { personLabel } from "@laganda/ui";
import { LinkButton, RowLink } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { answersOccasions, dayText, LeaveOccasion } from "../../../../../components/occasion.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getGroup, getGroupOccasions } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("occasions.title") };
}

export default async function TeamOccasionsPage({ params, searchParams }: Props) {
  const [{ groupId }, query] = await Promise.all([params, searchParams]);
  const [t, team] = await Promise.all([getTranslations("occasions"), getGroup(groupId)]);
  if (!answersOccasions(team)) forbidden();
  const { items } = await getGroupOccasions(team.id);
  const withDays = await Promise.all(
    items.map(async (item) => ({
      ...item,
      day: await dayText(item.lastDay),
      before: item.answerBefore ? await dayText(item.answerBefore) : null,
    })),
  );
  const asked = withDays.filter((i) => i.status === "asked");
  const inIt = withDays.filter((i) => i.status === "in");
  const earlier = withDays.filter((i) => i.status !== "asked" && i.status !== "in");
  return (
    <div className="space-y-8" data-testid="team-occasions">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <PageHeading helpTopic="groups.occasion-answer">{t("title")}</PageHeading>
          {team.archived ? null : (
            <LinkButton
              href={`/clubs/${team.clubId}/groups/new-occasion?groupId=${team.id}`}
              data-testid="team-new-occasion"
            >
              {t("new")}
            </LinkButton>
          )}
        </div>
        <p className="max-w-prose text-sm text-muted">{t("hint")}</p>
        <FormError code={query.error} />
        {query.answered === "yes" ? <Notice>{t("answeredYes")}</Notice> : null}
        {query.answered === "no" ? <Notice>{t("answeredNo")}</Notice> : null}
        {query.ended ? <Notice>{t("hasLeft")}</Notice> : null}
      </div>
      {asked.length === 0 ? <p data-testid="occasions-no-questions">{t("noQuestions")}</p> : null}
      {asked.map((i) => (
        <section
          key={i.occasion.id}
          aria-labelledby={`ask-${i.occasion.id}`}
          className="max-w-prose space-y-3 rounded-lg border border-border p-3"
          data-testid="occasion-question"
        >
          <h2 id={`ask-${i.occasion.id}`} className="text-lg font-semibold break-words">
            {i.occasion.name}
          </h2>
          <p>
            {i.askedBy
              ? t("asks", {
                  name: personLabel(i.askedBy),
                  group: team.name,
                  occasion: i.occasion.name,
                  day: i.day,
                })
              : t("asksNoName", { group: team.name, occasion: i.occasion.name, day: i.day })}
          </p>
          {i.groups.length > 0 ? <p>{t("already", { groups: i.groups.join(", ") })}</p> : null}
          <p data-testid="occasion-means">{t("means", { occasion: i.occasion.name })}</p>
          <ActionForm action="occasion-answer" className="flex flex-wrap gap-2">
            <input type="hidden" name="teamId" value={team.id} />
            <input type="hidden" name="occasionId" value={i.occasion.id} />
            <button
              type="submit"
              name="answer"
              value="yes"
              className={buttonClass}
              data-testid="occasion-yes"
            >
              {t("yes")}
            </button>
            <button
              type="submit"
              name="answer"
              value="no"
              className={secondaryButtonClass}
              data-testid="occasion-no"
            >
              {t("no")}
            </button>
          </ActionForm>
          {i.before ? (
            <p className="text-sm text-muted">{t("answerBefore", { day: i.before })}</p>
          ) : null}
        </section>
      ))}
      {inIt.length > 0 ? (
        <section aria-labelledby="occasions-in" className="space-y-2">
          <h2 id="occasions-in" className="text-lg font-semibold">
            {t("inIt")}
          </h2>
          <ul className="divide-y divide-border" data-testid="occasions-in">
            {inIt.map((i) => (
              <li key={i.occasion.id} className="flex flex-wrap items-start gap-3 py-2">
                <span className="min-w-0 flex-1">
                  <RowLink href={`/groups/${i.occasion.id}`}>{i.occasion.name}</RowLink>
                  <span className="block text-sm text-muted">{t("until", { day: i.day })}</span>
                </span>
                <LeaveOccasion teamId={team.id} occasionId={i.occasion.id} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {earlier.length > 0 ? (
        <section aria-labelledby="occasions-earlier" className="space-y-2">
          <h2 id="occasions-earlier" className="text-lg font-semibold">
            {t("earlier")}
          </h2>
          <ul className="divide-y divide-border" data-testid="occasions-earlier">
            {earlier.map((i) => (
              <li key={i.occasion.id} className="py-2">
                {i.occasion.name}
                <span className="block text-sm text-muted">
                  {t(`status.${i.status}`)} · {t("until", { day: i.day })}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
