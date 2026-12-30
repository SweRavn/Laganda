// SPDX-License-Identifier: AGPL-3.0-only
// "Min utveckling" (P3.41): one's own plan in each club, or a child's, with
// what waits for an answer. A leader's offer is answered here, and a plan is
// started, with the whole text before the yes. Nobody is told of a no.
import { type DevelopmentPlanState, isUuid, personLabel } from "@laganda/shared";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import {
  type DevelopmentOf,
  useAnswerOffer,
  useMyDevelopment,
} from "../../../api/development-plans.ts";
import { DataAge } from "../../../components/data-age.tsx";
import {
  BirthDate,
  Done,
  NeedsConnection,
  PlanConsent,
  PlanError,
  PlanState,
  usePlanDates,
} from "../../../components/development-parts.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import { Choice, useOnline } from "../../../components/form.tsx";
import { useProtectScreen } from "../../../components/protect-screen.ts";
import { Body, Button, Heading, Loading, Muted, Screen, Section } from "../../../components/ui.tsx";
import { useTheme } from "../../../theme.ts";
import NotFound from "../../+not-found.tsx";

/** Something waits for the reader's answer. */
const asks = ({ mine }: DevelopmentOf) =>
  mine.items.some((i) => i.offers.length > 0 || i.waitingFor.includes(mine.as));

export default function DevelopmentScreen() {
  const t = useTranslations();
  const params = useLocalSearchParams<{ personId?: string }>();
  const all = useMyDevelopment();
  const [picked, setPicked] = useState(isUuid(params.personId ?? "") ? params.personId! : null);
  const { items } = all;
  useProtectScreen(
    items.some(
      ({ person, mine }) =>
        person.protected || mine.items.some((i) => i.offers.some((o) => o.offeredBy?.protected)),
    ),
    "development",
  );
  const one = items.find((i) => i.person.id === picked) ?? items.find(asks) ?? items[0];
  if (!one) {
    if (all.pending) return <Loading label={t("common.loading")} />;
    if (all.error)
      return (
        <Screen>
          <ErrorView error={all.error} onRetry={all.refetch} />
        </Screen>
      );
    // As any address where there is nothing for the reader.
    return <NotFound />;
  }
  const name = personLabel(one.person);
  return (
    <Screen testID="development-screen" refreshing={all.refetching} onRefresh={all.refetch}>
      <DataAge updatedAt={all.updatedAt} />
      {items.length > 1 ? (
        <Choice<string>
          label={t("developmentPlans.people")}
          name="development-person"
          value={one.person.id}
          onChange={setPicked}
          options={items.map(({ person }) => ({ value: person.id, label: personLabel(person) }))}
        />
      ) : null}
      <View>
        {one.self ? null : <Heading>{t("developmentPlans.titleOf", { name })}</Heading>}
        <Body>
          {one.self ? t("developmentPlans.intro.own") : t("developmentPlans.intro.ward", { name })}
        </Body>
        <Muted>{t("developmentPlans.free")}</Muted>
      </View>
      {one.mine.items.map((item) => (
        <InClub key={`${one.person.id}-${item.clubId}`} of={one} item={item} />
      ))}
    </Screen>
  );
}

function InClub({ of, item }: { of: DevelopmentOf; item: DevelopmentPlanState }) {
  const t = useTranslations("developmentPlans");
  const theme = useTheme();
  const online = useOnline();
  const dates = usePlanDates();
  const answer = useAnswerOffer();
  const { mine, self, person } = of;
  const name = personLabel(person);
  /** The team that was asked about; "" when it is still to be chosen. */
  const [starting, setStarting] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const { state, planId, teams, offers } = item;
  const again = state === "ended";
  const mayStart = (state === "none" || again) && teams.length > 0;
  const group = teams.find((g) => g.groupId === starting) ?? (teams.length === 1 ? teams[0] : null);
  const open = (groupId: string) => {
    answer.reset();
    setDone(null);
    setStarting(groupId);
  };
  if (starting !== null && mayStart && mine.canConsent)
    return (
      <PlanConsent
        title={t(again ? "start.again" : "start.title")}
        readsTeam={group?.groupName ?? null}
        self={self}
        name={name}
        askChild={mine.askChild}
        ready={Boolean(group)}
        chooser={
          teams.length > 1 ? (
            <Choice<string>
              label={t("start.team")}
              name="plan-team"
              value={starting}
              onChange={setStarting}
              options={teams.map((g) => ({ value: g.groupId, label: g.groupName }))}
            />
          ) : null
        }
        yes={t(again ? "start.yesAgain" : "start.yes")}
        busy={answer.isPending}
        error={answer.error}
        onYes={(yes) =>
          group &&
          answer.mutate(
            {
              start: {
                ...(self ? {} : { personId: person.id }),
                clubId: item.clubId,
                groupId: group.groupId,
                ...yes,
              },
            },
            {
              onSuccess: (id) => {
                setStarting(null);
                setDone(t("done.started"));
                if (id) router.push(`/development-plans/${id}`);
              },
            },
          )
        }
        onCancel={() => setStarting(null)}
      />
    );
  return (
    <Section title={item.clubName} testID={`development-club-${item.clubId}`}>
      <View style={{ gap: theme.space(3), paddingVertical: theme.space(3) }}>
        <Done text={done} />
        {planId ? <PlanState plan={{ ...item, as: mine.as }} self={self} name={name} /> : null}
        {offers.map((offer) => {
          const groupName =
            teams.find((g) => g.groupId === offer.groupId)?.groupName ?? item.clubName;
          const by = offer.offeredBy ? personLabel(offer.offeredBy) : null;
          return (
            <View key={offer.id} testID={`development-offer-${offer.id}`}>
              <Body style={{ fontWeight: "600" }}>
                {by
                  ? self
                    ? t("offer.from", { name: by, group: groupName })
                    : t("offer.fromWard", { name: by, ward: name, group: groupName })
                  : self
                    ? t("offer.fromUnknown", { group: groupName })
                    : t("offer.fromUnknownWard", { ward: name, group: groupName })}
              </Body>
              <Muted>{t("offer.until", { date: dates.at(offer.expiresAt) })}</Muted>
              {mayStart && mine.canConsent ? (
                <Button
                  label={t("offer.read")}
                  onPress={() => open(offer.groupId)}
                  testID="development-offer-read"
                />
              ) : planId && state === "open" ? (
                <Button
                  label={t("offer.toPlan")}
                  onPress={() => router.push(`/development-plans/${planId}`)}
                  testID="development-offer-plan"
                />
              ) : null}
              {mine.canConsent ? (
                <>
                  <Button
                    kind="secondary"
                    label={t("offer.decline")}
                    disabled={!online || answer.isPending}
                    onPress={() =>
                      answer.mutate(
                        { decline: offer.id },
                        { onSuccess: () => setDone(t("done.declined")) },
                      )
                    }
                    testID="development-offer-decline"
                  />
                  <Muted>{t("offer.declineText")}</Muted>
                </>
              ) : null}
            </View>
          );
        })}
        <PlanError
          error={answer.error}
          retry={() => answer.variables && answer.mutate(answer.variables)}
        />
        {planId ? (
          <Button
            kind={offers.length > 0 || again ? "secondary" : "primary"}
            label={t("open")}
            onPress={() => router.push(`/development-plans/${planId}`)}
            testID="development-open"
          />
        ) : null}
        {!mayStart ? null : mine.birthDateMissing ? (
          <BirthDate self={self} />
        ) : !mine.canConsent ? (
          <Body testID="development-who-answers">
            {self ? t("answers.askGuardian") : t("answers.personAlone", { name })}
          </Body>
        ) : again ? (
          <>
            <Muted>{t("again.text")}</Muted>
            <Button label={t("again.open")} onPress={() => open("")} testID="development-again" />
          </>
        ) : offers.length === 0 ? (
          <Button label={t("create")} onPress={() => open("")} testID="development-create" />
        ) : null}
        {offers.length > 0 ? <NeedsConnection /> : null}
      </View>
    </Section>
  );
}
