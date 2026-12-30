// SPDX-License-Identifier: AGPL-3.0-only
// "Utvecklingsplaner" on a team's page (P3.41), for those who lead it: the
// plans that are with the team, offering one, one's own offers without any
// answer, and whether the team uses plans. No number, no comparison with the
// list of members, and never a word about who has none.
import { isUuid } from "@laganda/shared";
import { personLabel, PersonName } from "@laganda/ui";
import { foldClass, LinkButton } from "@laganda/ui/links";
import { notFound } from "next/navigation";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { cardClass, developmentLabels, planHref } from "../../../../../components/development.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import {
  getGroupMembers,
  getSentDevelopmentOffers,
  getTeamDevelopmentPlans,
  getTeamDevelopmentSettings,
} from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const PEOPLE = 200;

export async function generateMetadata() {
  return { title: (await developmentLabels()).t("developmentPlans.leader.title") };
}

export default async function TeamPlansPage({ params, searchParams }: Props) {
  const [{ groupId }, query, { t, told }] = await Promise.all([
    params,
    searchParams,
    developmentLabels(),
  ]);
  const settings = await getTeamDevelopmentSettings(groupId);
  if (!settings) notFound();
  const { plansOn } = settings;
  const done = told(query.told);
  const cursor = typeof query.cursor === "string" && isUuid(query.cursor) ? query.cursor : null;
  const team = <input type="hidden" name="groupId" value={groupId} />;
  return (
    <div className="max-w-3xl space-y-8" data-testid="team-plans">
      <div className="space-y-2">
        <PageHeading helpTopic="development.team">{t("developmentPlans.leader.title")}</PageHeading>
        <p className="font-medium" data-testid="team-plans-rule">
          {t("developmentPlans.leader.rule")}
        </p>
      </div>
      {done ? <Notice>{done}</Notice> : null}
      <FormError code={query.error} />
      {plansOn ? <Plans groupId={groupId} cursor={cursor} /> : null}
      <section className={cardClass} aria-labelledby="team-plans-switch">
        <h2 id="team-plans-switch" className="text-lg font-semibold" data-testid="team-plans-state">
          {t("developmentPlans.switch.title", { on: String(plansOn) })}
        </h2>
        {plansOn ? (
          <details>
            <summary className={foldClass} data-testid="team-plans-off-open">
              {t("developmentPlans.switch.offOpen")}
            </summary>
            <ActionForm action="development-team-plans" className="mt-2 max-w-prose space-y-3">
              {team}
              <p className="text-sm">{t("developmentPlans.switch.offText")}</p>
              <button
                type="submit"
                name="on"
                value="false"
                className={secondaryButtonClass}
                data-testid="team-plans-off"
              >
                {t("developmentPlans.switch.turnOff")}
              </button>
            </ActionForm>
          </details>
        ) : (
          <ActionForm action="development-team-plans" className="space-y-3">
            {team}
            <p className="text-sm">{t("developmentPlans.switch.onText")}</p>
            <button
              type="submit"
              name="on"
              value="true"
              className={buttonClass}
              data-testid="team-plans-on"
            >
              {t("developmentPlans.switch.turnOn")}
            </button>
          </ActionForm>
        )}
      </section>
    </div>
  );
}

async function Plans({ groupId, cursor }: { groupId: string; cursor: string | null }) {
  const [{ t, date }, plans, offers, members] = await Promise.all([
    developmentLabels(),
    getTeamDevelopmentPlans(groupId, cursor),
    getSentDevelopmentOffers(groupId),
    getGroupMembers(groupId, PEOPLE),
  ]);
  // All who take part, also those who have a plan: leaving them out would be a list of the others.
  const people = (members?.items ?? []).filter((m) => m.functions.includes("member"));
  return (
    <>
      <section className="space-y-2" aria-labelledby="team-plans-list">
        <h2 id="team-plans-list" className="text-lg font-semibold">
          {t("developmentPlans.leader.plans")}
        </h2>
        {plans.items.length > 0 ? (
          <ul className="divide-y divide-border" data-testid="team-plans-list">
            {plans.items.map((p) => (
              <li key={p.id} className="py-2" data-testid="team-plan">
                <PersonName
                  person={p.person}
                  href={planHref(p.id)}
                  protectedLabel={t("protected.tooltip")}
                />
                <span className="block text-sm text-muted">
                  {t("developmentPlans.leader.changed", { date: date(p.changedAt) })}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted">{t("developmentPlans.leader.empty")}</p>
        )}
        {plans.nextCursor ? (
          <LinkButton href={`/groups/${groupId}/development-plans?cursor=${plans.nextCursor}`}>
            {t("developmentPlans.leader.more")}
          </LinkButton>
        ) : null}
      </section>
      <section className="space-y-3" aria-labelledby="team-plans-offer">
        <h2 id="team-plans-offer" className="text-lg font-semibold">
          {t("developmentPlans.leader.offerTitle")}
        </h2>
        <p className="max-w-prose text-sm">{t("developmentPlans.leader.offerText")}</p>
        <ActionForm
          action="development-offer"
          className="max-w-prose space-y-3"
          testId="offer-form"
        >
          <input type="hidden" name="groupId" value={groupId} />
          <label className="block space-y-1">
            <span className="block text-sm font-medium">
              {t("developmentPlans.leader.offerTo")}
            </span>
            <select
              name="personId"
              required
              defaultValue=""
              className={inputClass}
              data-testid="offer-person"
            >
              <option value="">{t("developmentPlans.leader.choose")}</option>
              {people.map(({ person }) => (
                <option key={person.id} value={person.id}>
                  {personLabel(person)}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className={buttonClass} data-testid="offer-send">
            {t("developmentPlans.leader.offerSend")}
          </button>
        </ActionForm>
      </section>
      {offers.items.length > 0 ? (
        <section className="space-y-2" aria-labelledby="team-plans-sent">
          <h2 id="team-plans-sent" className="text-lg font-semibold">
            {t("developmentPlans.leader.sentTitle")}
          </h2>
          <p className="text-sm text-muted">{t("developmentPlans.leader.sentText")}</p>
          <ul className="divide-y divide-border" data-testid="sent-offers">
            {offers.items.map((o) => (
              <li key={o.id} className="py-2" data-testid="sent-offer">
                <PersonName person={o.person} protectedLabel={t("protected.tooltip")} />
                <span className="block text-sm text-muted">
                  {t("developmentPlans.leader.sentOn", { date: date(o.createdAt) })}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
