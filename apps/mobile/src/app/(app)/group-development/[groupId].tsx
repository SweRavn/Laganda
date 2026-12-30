// SPDX-License-Identifier: AGPL-3.0-only
// The team's plans, for a leader (P3.41): those the team has a plan with, and
// nothing about anybody else. An offer looks the same whatever comes of it:
// no answer looks like a no, and the page never says who has none.
import { personLabel } from "@laganda/shared";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import { useOfferPlan, useSentOffers, useTeamPlans } from "../../../api/development-plans.ts";
import { useRoster } from "../../../api/queries.ts";
import { DataAge } from "../../../components/data-age.tsx";
import {
  Done,
  NeedsConnection,
  PlanError,
  usePlanDates,
} from "../../../components/development-parts.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import { useOnline } from "../../../components/form.tsx";
import { PersonName } from "../../../components/person-name.tsx";
import { useProtectScreen } from "../../../components/protect-screen.ts";
import { useIdParam } from "../../../components/route-id.ts";
import {
  Body,
  Button,
  Heading,
  LinkButton,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../components/ui.tsx";
import { useTheme } from "../../../theme.ts";
import NotFound from "../../+not-found.tsx";

export default function GroupDevelopmentScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <GroupDevelopment groupId={groupId} />;
}

function GroupDevelopment({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const tt = useTranslations("developmentPlans.leader");
  const dates = usePlanDates();
  const plans = useTeamPlans(groupId);
  const pages = plans.data?.pages;
  const items = pages?.flatMap((page) => page?.items ?? []) ?? [];
  useProtectScreen(
    items.some((p) => p.person.protected),
    `group-development-${groupId}`,
  );
  if (!pages)
    return plans.isError ? (
      <Screen>
        <ErrorView error={plans.error} onRetry={() => void plans.refetch()} />
      </Screen>
    ) : (
      <Loading label={t("common.loading")} />
    );
  if (pages[0] === null) return <NotFound />;
  return (
    <Screen
      testID="group-development-screen"
      refreshing={plans.isRefetching}
      onRefresh={() => void plans.refetch()}
    >
      <DataAge updatedAt={plans.dataUpdatedAt} />
      <Body>{tt("rule")}</Body>
      {items.length === 0 ? <Muted testID="team-plans-none">{tt("empty")}</Muted> : null}
      {items.length > 0 ? (
        <Section title={tt("plans")} testID="team-plans">
          {items.map((p, i) => (
            <Row
              key={p.id}
              last={i === items.length - 1}
              onPress={() => router.push(`/development-plans/${p.id}`)}
              accessibilityLabel={personLabel(p.person)}
              testID={`team-plan-${p.id}`}
            >
              <PersonName person={p.person} avatar="xs" />
              <Muted>{tt("changed", { date: dates.at(p.changedAt) })}</Muted>
            </Row>
          ))}
        </Section>
      ) : null}
      {plans.hasNextPage ? (
        <Button
          kind="secondary"
          label={tt("more")}
          busy={plans.isFetchingNextPage}
          onPress={() => void plans.fetchNextPage()}
          testID="team-plans-more"
        />
      ) : null}
      <Offers groupId={groupId} />
    </Screen>
  );
}

function Offers({ groupId }: { groupId: string }) {
  const t = useTranslations("developmentPlans");
  const theme = useTheme();
  const online = useOnline();
  const dates = usePlanDates();
  const [choosing, setChoosing] = useState(false);
  const [person, setPerson] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const offer = useOfferPlan(groupId);
  const sent = useSentOffers(groupId, true);
  const offers = sent.data?.pages.flatMap((page) => page?.items ?? []) ?? [];
  useProtectScreen(
    offers.some((o) => o.person.protected),
    `development-offers-${groupId}`,
  );
  const send = () =>
    person &&
    offer.mutate(person, {
      onSuccess: () => {
        setChoosing(false);
        setPerson(null);
        setDone(t("done.offered"));
      },
    });
  return (
    <View style={{ gap: theme.space(3) }}>
      <Heading level={2}>{t("leader.offerTitle")}</Heading>
      <Body>{t("leader.offerText")}</Body>
      <Done text={done} />
      {choosing ? (
        <>
          <Body style={{ fontWeight: "600" }}>{t("leader.offerTo")}</Body>
          <People groupId={groupId} chosen={person} onChoose={setPerson} />
          <PlanError error={offer.error} retry={() => void send()} />
          <Button
            label={t("leader.offerSend")}
            disabled={!online || person === null}
            busy={offer.isPending}
            onPress={() => void send()}
            testID="offer-send"
          />
        </>
      ) : (
        <Button
          kind="secondary"
          label={t("leader.choose")}
          disabled={!online}
          onPress={() => {
            offer.reset();
            setDone(null);
            setChoosing(true);
          }}
          testID="offer-choose"
        />
      )}
      <NeedsConnection />
      {offers.length > 0 ? (
        <Section title={t("leader.sentTitle")} testID="offers-sent">
          <Muted style={{ paddingTop: theme.space(2) }}>{t("leader.sentText")}</Muted>
          {offers.map((o, i) => (
            <Row key={o.id} last={i === offers.length - 1}>
              <PersonName person={o.person} avatar="xs" />
              <Muted>{t("leader.sentOn", { date: dates.at(o.createdAt) })}</Muted>
            </Row>
          ))}
        </Section>
      ) : null}
      {sent.hasNextPage ? (
        <LinkButton label={t("leader.more")} onPress={() => void sent.fetchNextPage()} />
      ) : null}
    </View>
  );
}

/** Those who take part in the team, all of them alike: nothing is said of who has a plan. */
function People({
  groupId,
  chosen,
  onChoose,
}: {
  groupId: string;
  chosen: string | null;
  onChoose: (personId: string) => void;
}) {
  const t = useTranslations();
  const roster = useRoster(groupId);
  const people = (roster.data?.pages.flatMap((page) => page.items) ?? [])
    .filter((e) => e.functions.includes("member"))
    .map((e) => e.person);
  useProtectScreen(
    people.some((p) => p.protected),
    `offer-people-${groupId}`,
  );
  return (
    <Section testID="offer-people">
      {people.map((p, i) => (
        <Row
          key={p.id}
          last={i === people.length - 1}
          onPress={() => onChoose(p.id)}
          accessibilityLabel={
            p.id === chosen ? `${personLabel(p)}, ${t("mobile.selected")}` : personLabel(p)
          }
          testID={`offer-person-${p.id}`}
        >
          <PersonName person={p} avatar="xs" />
          {p.id === chosen ? <Muted>{t("mobile.selected")}</Muted> : null}
        </Row>
      ))}
      {roster.hasNextPage ? (
        <LinkButton label={t("common.loadMore")} onPress={() => void roster.fetchNextPage()} />
      ) : null}
    </Section>
  );
}
