// SPDX-License-Identifier: AGPL-3.0-only
// One's own training programmes, or a child's (P3.38 part A, ADR 0100). A
// guardian of somebody from 13 sees that there is one, and nothing about it.
import { formatDateTime, personLabel } from "@laganda/ui";
import { BackLink, Choices, LinkButton, RowLink } from "@laganda/ui/links";

import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import {
  programmeLabels,
  PROGRAMMES,
  programmesHref,
} from "../../../../../components/training-programmes.tsx";
import { resolveTimeZone } from "../../../../../server/context.ts";
import { getTrainingProgrammes } from "../../../../../server/data.ts";
import { keepsTraining } from "../../../../../server/training-person.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await programmeLabels()).t("trainingProgrammes.title") };
}

export default async function ProgrammesPage({ searchParams }: Props) {
  const [query, { t, locale }, timeZone] = await Promise.all([
    searchParams,
    programmeLabels(),
    resolveTimeZone(),
  ]);
  const { person, people, home } = await keepsTraining(query.person);
  const other = person.self ? null : person.person.id;
  const { items, canManage } = await getTrainingProgrammes(other);
  const limited = person.audience === "guardians_limited";
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-1">
        <BackLink href={home}>{t("myTraining.title")}</BackLink>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <PageHeading helpTopic="my-training.programmes">
            {t("trainingProgrammes.title")}
          </PageHeading>
          {canManage ? (
            <LinkButton
              look="primary"
              href={`${PROGRAMMES}/new${other ? `?person=${other}` : ""}`}
              data-testid="programme-new"
            >
              {t("trainingProgrammes.new")}
            </LinkButton>
          ) : null}
        </div>
        <p className="max-w-prose text-sm text-muted" data-testid="programmes-intro">
          {[
            ...(limited && !person.self
              ? []
              : [
                  t(
                    person.audience === "guardians"
                      ? "trainingProgrammes.introGuardians"
                      : "trainingProgrammes.intro",
                  ),
                ]),
            ...(limited ? [t("trainingProgrammes.introLimited")] : []),
          ].join(" ")}
        </p>
      </div>
      {query.deleted ? <Notice>{t("trainingProgrammes.web.deleted")}</Notice> : null}
      <FormError code={query.error} />
      {people.length > 1 ? (
        <Choices aria-label={t("myTraining.people")} data-testid="training-people">
          {people.map((p) => (
            <a
              key={p.person.id}
              href={programmesHref(p.self ? null : p.person.id)}
              aria-current={p === person ? "page" : undefined}
            >
              {personLabel(p.person)}
            </a>
          ))}
        </Choices>
      ) : null}
      {items.length === 0 ? (
        <p className="text-muted" data-testid="programmes-empty">
          {t("trainingProgrammes.empty")}
        </p>
      ) : (
        <ul className="space-y-3" data-testid="programmes">
          {items.map((p) => (
            <li key={p.id} className="break-words">
              {p.canOpen ? (
                <RowLink href={`${PROGRAMMES}/${p.id}`}>
                  {p.title ?? t("trainingProgrammes.own")}
                </RowLink>
              ) : (
                <span className="font-medium">{t("trainingProgrammes.own")}</span>
              )}
              {p.canOpen ? (
                <span className="block text-sm text-muted">
                  {[
                    t("trainingProgrammes.sessionCount", { count: p.sessions ?? 0 }),
                    p.lastDoneAt
                      ? t("trainingProgrammes.lastDone", {
                          date: formatDateTime(p.lastDoneAt, {
                            locale,
                            timeZone,
                            dateStyle: "medium",
                          }),
                        })
                      : t("trainingProgrammes.notDone"),
                  ].join(" · ")}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
