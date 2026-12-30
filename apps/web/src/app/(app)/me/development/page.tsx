// SPDX-License-Identifier: AGPL-3.0-only
// "Min utveckling" (P3.41, ADR 0103): my own plan or my child's in each club,
// an offer, or a way to create one. It exists only when there is something to
// show, and nothing here is said to be missing.
import type { DevelopmentPlanState } from "@laganda/shared";
import { personLabel } from "@laganda/ui";
import { Choices, foldClass, LinkButton, TextLink } from "@laganda/ui/links";
import { notFound } from "next/navigation";

import { ActionForm, secondaryButtonClass } from "../../../../components/action-form.tsx";
import {
  cardClass,
  DEVELOPMENT,
  developmentHref,
  developmentLabels,
  planHref,
} from "../../../../components/development.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import {
  developmentPeople,
  type DevelopmentPerson,
} from "../../../../server/development-people.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await developmentLabels()).t("developmentPlans.title") };
}

export default async function DevelopmentPage({ searchParams }: Props) {
  const [query, { t, told }, people] = await Promise.all([
    searchParams,
    developmentLabels(),
    developmentPeople(),
  ]);
  const who = people.find((p) => p.person.id === query.person) ?? people[0];
  if (!who) notFound();
  const name = personLabel(who.person);
  const done = told(query.told);
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-2">
        <PageHeading helpTopic="development.mine">
          {who.self ? t("developmentPlans.title") : t("developmentPlans.titleOf", { name })}
        </PageHeading>
        <p className="max-w-prose">
          {who.self ? t("developmentPlans.intro.own") : t("developmentPlans.intro.ward", { name })}
        </p>
        <p className="text-sm text-muted" data-testid="development-free">
          {t("developmentPlans.free")}
        </p>
      </div>
      {done ? <Notice>{done}</Notice> : null}
      <FormError code={query.error} />
      {people.length > 1 ? (
        <Choices aria-label={t("developmentPlans.people")} data-testid="development-people">
          {people.map((p) => (
            <a
              key={p.person.id}
              href={developmentHref(p.person.id)}
              aria-current={p === who ? "page" : undefined}
            >
              {personLabel(p.person)}
            </a>
          ))}
        </Choices>
      ) : null}
      <ul className="space-y-4">
        {who.plans.items.map((item) => (
          <ClubPlan key={item.clubId} item={item} who={who} />
        ))}
      </ul>
    </div>
  );
}

async function ClubPlan({ item, who }: { item: DevelopmentPlanState; who: DevelopmentPerson }) {
  const { t, day } = await developmentLabels();
  const { plans, self } = who;
  const name = personLabel(who.person);
  const start = (groupId?: string) =>
    `${DEVELOPMENT}/new?${new URLSearchParams({
      ...(self ? {} : { person: who.person.id }),
      club: item.clubId,
      ...(groupId ? { group: groupId } : {}),
    }).toString()}`;
  const fresh = item.state === "none";
  // Whoever answers may start; without a birth date nobody knows who that is.
  const mayStart = plans.canConsent && !plans.birthDateMissing && item.teams.length > 0;
  return (
    <li className={cardClass} data-testid="development-club">
      <h2 className="text-lg font-semibold">{item.clubName}</h2>
      {item.state === "waiting" ? <Waiting item={item} who={who} /> : null}
      {item.state === "ended" ? <p>{t("developmentPlans.state.ended")}</p> : null}
      {item.state === "open" && item.readOnly ? (
        <p>{t("developmentPlans.state.readOnly")}</p>
      ) : null}
      {item.deletedOn ? (
        <p className="text-sm">
          {t("developmentPlans.state.deletedOn", { date: day(item.deletedOn) })}
        </p>
      ) : null}
      {item.planId ? (
        <LinkButton
          href={planHref(item.planId)}
          look={item.state === "ended" ? undefined : "primary"}
          data-testid="development-open"
        >
          {t("developmentPlans.open")}
        </LinkButton>
      ) : null}
      {item.offers.map((offer) => (
        <Offer
          key={offer.id}
          {...{ offer, item, who }}
          answer={item.planId && !fresh && item.state !== "ended" ? null : start(offer.groupId)}
        />
      ))}
      {(fresh || item.state === "ended") && item.teams.length > 0 ? (
        plans.birthDateMissing ? (
          <div className="space-y-2" data-testid="development-birth-date">
            <p>{t("developmentPlans.birthDate.text")}</p>
            {self ? (
              <LinkButton href="/me/profile">{t("developmentPlans.birthDate.link")}</LinkButton>
            ) : (
              <p className="text-sm">{t("developmentPlans.birthDate.ask")}</p>
            )}
          </div>
        ) : mayStart ? (
          <div className="space-y-2">
            {fresh ? null : <p className="text-sm">{t("developmentPlans.again.text")}</p>}
            {fresh && item.offers.length > 0 ? null : (
              <LinkButton
                href={start(item.teams.length === 1 ? item.teams[0]!.groupId : undefined)}
                data-testid="development-create"
              >
                {t(fresh ? "developmentPlans.create" : "developmentPlans.again.open")}
              </LinkButton>
            )}
          </div>
        ) : (
          <p className="text-sm" data-testid="development-other-answers">
            {self
              ? t("developmentPlans.answers.askGuardian")
              : t("developmentPlans.answers.personAlone", { name })}
          </p>
        )
      ) : null}
    </li>
  );
}

/** Whose yes it waits for; the yes itself is given in the plan. */
async function Waiting({ item, who }: { item: DevelopmentPlanState; who: DevelopmentPerson }) {
  const { t } = await developmentLabels();
  const { waitingFor } = item;
  const mine = waitingFor.includes(who.plans.as) && who.plans.canConsent;
  if (waitingFor.includes("birth_date")) {
    return (
      <div className="space-y-2" data-testid="development-birth-date">
        <p>{t("developmentPlans.birthDate.text")}</p>
        {who.self ? (
          <TextLink href="/me/profile">{t("developmentPlans.birthDate.link")}</TextLink>
        ) : (
          <p className="text-sm">{t("developmentPlans.birthDate.ask")}</p>
        )}
      </div>
    );
  }
  return (
    <div className="space-y-1" data-testid="development-waiting">
      <p className="font-medium">
        {mine
          ? t("developmentPlans.state.waitingYou")
          : waitingFor.includes("guardian")
            ? t("developmentPlans.state.waitingGuardian")
            : t("developmentPlans.state.waitingPerson", { name: personLabel(who.person) })}
      </p>
      <p className="text-sm text-muted">{t("developmentPlans.state.meanwhile")}</p>
    </div>
  );
}

async function Offer({
  offer,
  item,
  who,
  answer,
}: {
  offer: DevelopmentPlanState["offers"][number];
  item: DevelopmentPlanState;
  who: DevelopmentPerson;
  /** Where to say yes; null: there is a plan, where the team can be added. */
  answer: string | null;
}) {
  const { t, date } = await developmentLabels();
  const group = item.teams.find((g) => g.groupId === offer.groupId)?.groupName ?? item.clubName;
  const ward = personLabel(who.person);
  const from = offer.offeredBy ? personLabel(offer.offeredBy) : null;
  const may = who.plans.canConsent && !who.plans.birthDateMissing;
  return (
    <section
      className="space-y-3 rounded-md border border-border bg-bg p-3"
      data-testid="development-offer"
    >
      <p>
        {who.self
          ? from
            ? t("developmentPlans.offer.from", { name: from, group })
            : t("developmentPlans.offer.fromUnknown", { group })
          : from
            ? t("developmentPlans.offer.fromWard", { name: from, ward, group })
            : t("developmentPlans.offer.fromUnknownWard", { ward, group })}
      </p>
      <p className="text-sm text-muted">
        {t("developmentPlans.offer.until", { date: date(offer.expiresAt) })}
      </p>
      {may ? (
        <div className="space-y-3">
          <LinkButton
            href={answer ?? `${planHref(item.planId!)}#plan-teams`}
            look={answer ? "primary" : undefined}
            data-testid="offer-read"
          >
            {t(answer ? "developmentPlans.offer.read" : "developmentPlans.offer.toPlan")}
          </LinkButton>
          <details>
            <summary className={foldClass} data-testid="offer-decline-open">
              {t("developmentPlans.offer.decline")}
            </summary>
            <ActionForm action="development-decline" className="mt-2 space-y-2">
              <input type="hidden" name="offerId" value={offer.id} />
              <input
                type="hidden"
                name="next"
                value={developmentHref(who.self ? null : who.person.id)}
              />
              <p className="text-sm">{t("developmentPlans.offer.declineText")}</p>
              <button type="submit" className={secondaryButtonClass} data-testid="offer-decline">
                {t("developmentPlans.offer.decline")}
              </button>
            </ActionForm>
          </details>
        </div>
      ) : null}
    </section>
  );
}
