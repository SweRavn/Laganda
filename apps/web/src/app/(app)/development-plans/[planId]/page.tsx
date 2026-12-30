// SPDX-License-Identifier: AGPL-3.0-only
// One plan (P3.41, ADR 0103), for the person, their guardians and the leaders
// of its teams: goals, how it goes, who reads it, the training beside it and,
// for the person, its teams, a copy and the end. What the reader may do comes
// with the plan (`can`); nothing says that something is held back.
import { DEVELOPMENT_PLAN_LIMITS, type DevelopmentPlan, isUuid } from "@laganda/shared";
import { personLabel } from "@laganda/ui";
import { BackLink, foldClass, LinkButton, TextLink } from "@laganda/ui/links";

import {
  ActionForm,
  buttonClass,
  secondaryButtonClass,
} from "../../../../components/action-form.tsx";
import {
  BeforeWriting,
  cardClass,
  DEVELOPMENT,
  developmentHref,
  developmentLabels,
  FollowupRow,
  GoalCard,
  guardiansRead,
  NextFollowup,
  planHref,
  PlanReaders,
  PlanYes,
  TrainingBeside,
  WriteFollowup,
} from "../../../../components/development.tsx";
import { conversationHref } from "../../../../components/development-conversation.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import {
  getDevelopmentConversation,
  getDevelopmentDraft,
  getDevelopmentFollowups,
  getDevelopmentPlan,
  getDevelopmentTemplates,
  getMyDevelopmentPlans,
} from "../../../../server/data.ts";

type Props = {
  params: Promise<{ planId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** Without the name: it would stay in the browser's history. */
export async function generateMetadata() {
  return { title: (await developmentLabels()).t("developmentPlans.title") };
}

export default async function PlanPage({ params, searchParams }: Props) {
  const [{ planId }, query, { t, day, told }] = await Promise.all([
    params,
    searchParams,
    developmentLabels(),
  ]);
  const plan = await getDevelopmentPlan(planId);
  const cursor = typeof query.cursor === "string" && isUuid(query.cursor) ? query.cursor : null;
  const leader = plan.as === "leader";
  const [followups, draft, talk, templates] = await Promise.all([
    getDevelopmentFollowups(planId, cursor),
    leader && plan.can.writeFollowup ? getDevelopmentDraft(planId) : null,
    getDevelopmentConversation(planId, null, 1),
    plan.can.writeFollowup ? getDevelopmentTemplates(planId).then((l) => l.items) : [],
  ]);
  const template = templates.find((choice) => choice.id === query.template) ?? null;
  const name = personLabel(plan.person);
  const done = told(query.told);
  const goals = (...status: string[]) => plan.goals.filter((g) => status.includes(g.status));
  const [active, proposed, finished] = [
    goals("active"),
    goals("proposed"),
    goals("reached", "closed"),
  ];
  const full = plan.can.decide && active.length >= DEVELOPMENT_PLAN_LIMITS.activeGoals;
  const waiting = plan.state === "waiting";
  return (
    <div className="max-w-3xl space-y-8" data-testid="development-plan">
      <div className="space-y-3">
        {leader ? (
          plan.teams[0] ? (
            <BackLink href={`/groups/${plan.teams[0].groupId}/development-plans`}>
              {t("developmentPlans.leader.title")}
            </BackLink>
          ) : null
        ) : (
          <BackLink href={developmentHref(plan.as === "person" ? null : plan.person.id)}>
            {plan.as === "person"
              ? t("developmentPlans.title")
              : t("developmentPlans.titleOf", { name })}
          </BackLink>
        )}
        <PageHeading helpTopic="development.plan">
          {t("developmentPlans.titleOf", { name })}
        </PageHeading>
        <p className="text-sm text-muted" data-testid="development-free">
          {t(leader ? "developmentPlans.leader.rule" : "developmentPlans.free")}
        </p>
        <PlanReaders plan={plan} />
      </div>
      {done ? <Notice>{done}</Notice> : null}
      <FormError code={query.error} />
      {waiting ? <Waiting plan={plan} /> : null}
      {plan.state === "ended" || (plan.readOnly && !waiting) ? (
        <section className={cardClass} data-testid="plan-read-only">
          <p className="font-medium">
            {t(
              plan.state === "ended"
                ? "developmentPlans.state.ended"
                : "developmentPlans.state.readOnly",
            )}
          </p>
          {plan.deletedOn ? (
            <p>{t("developmentPlans.state.deletedOn", { date: day(plan.deletedOn) })}</p>
          ) : null}
          <div className="flex flex-wrap gap-3">
            {plan.can.download ? (
              <LinkButton
                href={`${planHref(planId)}/download`}
                look="primary"
                data-testid="plan-download"
              >
                {t("developmentPlans.download.open")}
              </LinkButton>
            ) : null}
            {plan.state === "ended" && plan.as !== "leader" ? <StartAgain plan={plan} /> : null}
          </div>
        </section>
      ) : null}
      {talk.canWrite || talk.items.length > 0 ? (
        <div className="space-y-1">
          <LinkButton href={conversationHref(planId)} data-testid="plan-conversation">
            {t("developmentConversation.open")}
          </LinkButton>
          <p className="text-sm text-muted" data-testid="plan-conversation-new">
            {talk.unread > 0
              ? t("developmentConversation.new", { count: talk.unread })
              : t("developmentConversation.openText")}
          </p>
        </div>
      ) : null}
      {plan.can.propose || plan.can.writeFollowup ? <BeforeWriting plan={plan} /> : null}

      <section className="space-y-4" aria-labelledby="plan-goals">
        <h2 id="plan-goals" className="text-xl font-semibold">
          {t("developmentPlans.goals.title")}
        </h2>
        {active.length > 0 ? (
          <ul className="space-y-4">
            {active.map((g) => (
              <GoalCard key={g.id} plan={plan} goal={g} />
            ))}
          </ul>
        ) : (
          <p className="text-muted">{t("developmentPlans.goals.none")}</p>
        )}
        {proposed.length > 0 ? (
          <div className="space-y-3">
            <h3 className="font-semibold">{t("developmentPlans.goals.proposals")}</h3>
            <p className="text-sm text-muted">
              {plan.can.decide
                ? t("developmentPlans.goals.proposalHint.decides")
                : plan.as === "person"
                  ? t("developmentPlans.goals.proposalHint.guardian")
                  : leader && guardiansRead(plan) !== "alone"
                    ? t("developmentPlans.goals.proposalHint.waitsYoung", { name })
                    : t("developmentPlans.goals.proposalHint.waits", { name })}
            </p>
            <ul className="space-y-4">
              {proposed.map((g) => (
                <GoalCard key={g.id} plan={plan} goal={g} />
              ))}
            </ul>
          </div>
        ) : null}
        {full ? (
          <p className="text-sm text-muted" data-testid="goals-full">
            {t("developmentPlans.goals.three")}
          </p>
        ) : plan.can.propose ? (
          <LinkButton href={`${planHref(planId)}/goals/new`} data-testid="goal-new">
            {t(plan.can.decide ? "developmentPlans.goals.write" : "developmentPlans.goals.propose")}
          </LinkButton>
        ) : null}
        {finished.length > 0 ? (
          <details>
            <summary className={foldClass} data-testid="goals-finished">
              {t("developmentPlans.goals.finished")}
            </summary>
            <ul className="mt-3 space-y-4">
              {finished.map((g) => (
                <GoalCard key={g.id} plan={plan} goal={g} />
              ))}
            </ul>
          </details>
        ) : null}
      </section>

      <section className="space-y-4" aria-labelledby="plan-followups">
        <h2 id="plan-followups" className="text-xl font-semibold">
          {t("developmentPlans.followups.title")}
        </h2>
        {plan.can.writeFollowup ? (
          <WriteFollowup
            plan={plan}
            draft={draft?.draft ?? null}
            templates={templates}
            template={template}
          />
        ) : null}
        <NextFollowup plan={plan} />
        {followups.items.length > 0 ? (
          <ul className="space-y-4" data-testid="followups">
            {followups.items.map((f) => (
              <FollowupRow key={f.id} plan={plan} followup={f} />
            ))}
          </ul>
        ) : cursor ? null : (
          <p className="text-muted">{t("developmentPlans.followups.none")}</p>
        )}
        {cursor || followups.nextCursor ? (
          <nav className="flex flex-wrap gap-3">
            {cursor ? (
              <LinkButton href={planHref(planId)}>
                {t("developmentPlans.followups.latest")}
              </LinkButton>
            ) : null}
            {followups.nextCursor ? (
              <LinkButton
                href={`${planHref(planId)}?cursor=${followups.nextCursor}`}
                data-testid="followups-older"
              >
                {t("developmentPlans.followups.older")}
              </LinkButton>
            ) : null}
          </nav>
        ) : null}
      </section>

      {waiting ? null : <TrainingBeside plan={plan} />}
      {plan.can.teams ? <PlanTeams plan={plan} /> : null}
      {plan.state !== "ended" && !plan.readOnly && (plan.can.download || plan.can.end) ? (
        <section className="space-y-4 border-t border-border pt-6">
          {plan.can.download ? (
            <div className="space-y-1">
              <TextLink href={`${planHref(planId)}/download`} data-testid="plan-download">
                {t("developmentPlans.download.open")}
              </TextLink>
              <p className="text-sm text-muted">{t("developmentPlans.download.text")}</p>
            </div>
          ) : null}
          {plan.can.end ? <EndPlan planId={planId} /> : null}
        </section>
      ) : plan.can.end ? (
        <EndPlan planId={planId} />
      ) : null}
    </div>
  );
}

async function EndPlan({ planId }: { planId: string }) {
  const { t } = await developmentLabels();
  return (
    <details>
      <summary className={foldClass} data-testid="plan-end-open">
        {t("developmentPlans.end.open")}
      </summary>
      <ActionForm action="development-end" className="mt-2 max-w-prose space-y-3">
        <input type="hidden" name="planId" value={planId} />
        <p className="text-sm">{t("developmentPlans.end.text")}</p>
        <button type="submit" className={secondaryButtonClass} data-testid="plan-end">
          {t("developmentPlans.end.confirm")}
        </button>
      </ActionForm>
    </details>
  );
}

/** Whose yes it waits for, or the yes itself with the whole text. */
async function Waiting({ plan }: { plan: DevelopmentPlan }) {
  const { t } = await developmentLabels();
  const name = personLabel(plan.person);
  if (plan.waitingFor.includes("birth_date")) {
    return (
      <section className={cardClass} data-testid="plan-waiting">
        <p>{t("developmentPlans.birthDate.text")}</p>
        {plan.as === "person" ? (
          <LinkButton href="/me/profile">{t("developmentPlans.birthDate.link")}</LinkButton>
        ) : (
          <p className="text-sm">{t("developmentPlans.birthDate.ask")}</p>
        )}
      </section>
    );
  }
  const mine = plan.can.consent;
  const child =
    mine && plan.as === "guardian"
      ? (await getMyDevelopmentPlans(plan.person.id))?.askChild === true
      : false;
  return (
    <section className={cardClass} data-testid="plan-waiting">
      <p className="font-medium">
        {mine
          ? t("developmentPlans.state.waitingYou")
          : plan.waitingFor.includes("guardian")
            ? t("developmentPlans.state.waitingGuardian")
            : t("developmentPlans.state.waitingPerson", { name })}
      </p>
      <p className="text-sm text-muted">{t("developmentPlans.state.meanwhile")}</p>
      {mine ? (
        <>
          {plan.teams.map((g) => (
            <p key={g.groupId}>{t("developmentPlans.start.readsTeam", { group: g.groupName })}</p>
          ))}
          <ActionForm action="development-consent" className="space-y-4" testId="plan-consent-form">
            <input type="hidden" name="planId" value={plan.id} />
            <PlanYes
              child={child ? name : null}
              label={t("developmentPlans.start.yesGoOn")}
              notNow={developmentHref(plan.as === "person" ? null : plan.person.id)}
            />
          </ActionForm>
        </>
      ) : null}
    </section>
  );
}

/** Within the 30 days, by whoever says yes: with the text and a team chosen again. */
async function StartAgain({ plan }: { plan: DevelopmentPlan }) {
  const { t } = await developmentLabels();
  const person = plan.as === "person" ? null : plan.person.id;
  const mine = await getMyDevelopmentPlans(person);
  const item = mine?.items.find((i) => i.clubId === plan.clubId);
  if (!mine?.canConsent || mine.birthDateMissing || !item || item.teams.length === 0) return null;
  const query = new URLSearchParams({ ...(person ? { person } : {}), club: plan.clubId });
  return (
    <LinkButton href={`${DEVELOPMENT}/new?${query.toString()}`} data-testid="plan-start-again">
      {t("developmentPlans.again.open")}
    </LinkButton>
  );
}

/** Which teams' leaders read it: chosen by the person, never by changing team. */
async function PlanTeams({ plan }: { plan: DevelopmentPlan }) {
  const { t } = await developmentLabels();
  const mine = await getMyDevelopmentPlans(plan.as === "person" ? null : plan.person.id);
  const more = (mine?.items.find((i) => i.clubId === plan.clubId)?.teams ?? []).filter(
    (g) => !plan.teams.some((p) => p.groupId === g.groupId),
  );
  const ids = (groupId: string) => (
    <>
      <input type="hidden" name="planId" value={plan.id} />
      <input type="hidden" name="groupId" value={groupId} />
    </>
  );
  return (
    <section className="space-y-3" aria-labelledby="plan-teams" data-testid="plan-teams">
      <h2 id="plan-teams" className="text-lg font-semibold">
        {t("developmentPlans.teams.title")}
      </h2>
      {plan.teams.length === 0 ? <p>{t("developmentPlans.teams.none")}</p> : null}
      <ul className="space-y-3">
        {plan.teams.map((g) => (
          <li key={g.groupId} data-testid="plan-team">
            <p className="font-medium">{g.groupName}</p>
            <details>
              <summary className={foldClass} data-testid="team-remove-open">
                {t("developmentPlans.teams.remove", { group: g.groupName })}
              </summary>
              <ActionForm action="development-team-remove" className="mt-2 max-w-prose space-y-2">
                {ids(g.groupId)}
                <p className="text-sm">{t("developmentPlans.teams.removeText")}</p>
                <button type="submit" className={secondaryButtonClass} data-testid="team-remove">
                  {t("developmentPlans.teams.removeConfirm")}
                </button>
              </ActionForm>
            </details>
          </li>
        ))}
        {more.map((g) => (
          <li key={g.groupId}>
            <details>
              <summary className={foldClass} data-testid="team-add-open">
                {t("developmentPlans.teams.add", { group: g.groupName })}
              </summary>
              <ActionForm action="development-team-add" className="mt-2 max-w-prose space-y-2">
                {ids(g.groupId)}
                <p className="text-sm">{t("developmentPlans.teams.addText")}</p>
                <button type="submit" className={buttonClass} data-testid="team-add">
                  {t("developmentPlans.teams.addConfirm")}
                </button>
              </ActionForm>
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}
