// SPDX-License-Identifier: AGPL-3.0-only
// The yes to a plan (P3.41): which team it is with, who will read it and the
// whole text, before one button. For a child under 13 a guardian says that
// the child was asked. Started again within 30 days, what was written is back.
import { personLabel } from "@laganda/ui";
import { BackLink } from "@laganda/ui/links";
import { redirect } from "next/navigation";

import { ActionForm } from "../../../../../components/action-form.tsx";
import {
  DEVELOPMENT,
  developmentHref,
  developmentLabels,
  planHref,
  PlanYes,
} from "../../../../../components/development.tsx";
import { FormError } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { developmentPeople } from "../../../../../server/development-people.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await developmentLabels()).t("developmentPlans.start.title") };
}

export default async function StartPlanPage({ searchParams }: Props) {
  const [query, { t }, people] = await Promise.all([
    searchParams,
    developmentLabels(),
    developmentPeople(),
  ]);
  const who = people.find((p) => (query.person ? p.person.id === query.person : p.self));
  const item = who?.plans.items.find((i) => i.clubId === query.club);
  if (!who || !item) redirect(DEVELOPMENT);
  const { plans, self } = who;
  const home = developmentHref(self ? null : who.person.id);
  if (item.planId && item.state !== "ended") redirect(planHref(item.planId));
  if (!plans.canConsent || plans.birthDateMissing || item.teams.length === 0) redirect(home);
  const name = personLabel(who.person);
  const again = item.state === "ended";
  const team = item.teams.length === 1 ? item.teams[0]! : null;
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-2">
        <BackLink href={home}>
          {self ? t("developmentPlans.title") : t("developmentPlans.titleOf", { name })}
        </BackLink>
        <PageHeading helpTopic="development.mine">
          {t(again ? "developmentPlans.start.again" : "developmentPlans.start.title")}
        </PageHeading>
        {self ? null : <p className="font-medium">{name}</p>}
        <p className="max-w-prose">
          {t(again ? "developmentPlans.again.text" : "developmentPlans.start.what")}
        </p>
        <p className="font-medium" data-testid="development-free">
          {t("developmentPlans.free")}
        </p>
      </div>
      <FormError code={query.error} />
      <ActionForm action="development-start" className="space-y-6" testId="plan-start">
        <input type="hidden" name="clubId" value={item.clubId} />
        <input type="hidden" name="personId" value={who.person.id} />
        {team ? (
          <p className="max-w-prose" data-testid="plan-start-reads">
            <input type="hidden" name="groupId" value={team.groupId} />
            {t("developmentPlans.start.readsTeam", { group: team.groupName })}
          </p>
        ) : (
          <fieldset className="space-y-3">
            <legend className="text-lg font-semibold">{t("developmentPlans.start.team")}</legend>
            {item.teams.map((g) => (
              <label key={g.groupId} className="flex items-start gap-3">
                <input
                  type="radio"
                  name="groupId"
                  value={g.groupId}
                  required
                  defaultChecked={query.group === g.groupId}
                  className="mt-1 size-5 shrink-0"
                  data-testid="plan-start-team"
                />
                <span>{g.groupName}</span>
              </label>
            ))}
            <p className="max-w-prose" data-testid="plan-start-reads">
              {t("developmentPlans.start.reads")}
            </p>
          </fieldset>
        )}
        {plans.askChild ? null : (
          <p className="max-w-prose text-sm text-muted">{t("developmentPlans.start.both")}</p>
        )}
        <PlanYes
          child={plans.askChild ? name : null}
          label={t(again ? "developmentPlans.start.yesAgain" : "developmentPlans.start.yes")}
          notNow={home}
        />
      </ActionForm>
    </div>
  );
}
