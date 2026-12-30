// SPDX-License-Identifier: AGPL-3.0-only
// One development plan (P3.41, ADR 0103): goals, how it goes, who reads it
// (always one tap away, by name), the teams it is with, a copy to take along
// and the end of it; its conversation is a tab beside it. The same page for the person, a guardian and a leader;
// the server says what each may do. The plan read last is there without
// coverage; one that is not the reader's any more looks like any other 404.
import { type DevelopmentPlan, personLabel, type PersonSummary } from "@laganda/shared";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useTranslations } from "use-intl";

import {
  useChangePlan,
  useConversation,
  useDevelopmentOf,
  useDevelopmentPlan,
  useDownloadPlan,
} from "../../../api/development-plans.ts";
import { useMe } from "../../../api/queries.ts";
import { useSharedWorkouts } from "../../../api/workout-sharing.ts";
import { DataAge } from "../../../components/data-age.tsx";
import { PlanConversation } from "../../../components/development-conversation.tsx";
import { PlanFollowups } from "../../../components/development-followups.tsx";
import { PlanGoals } from "../../../components/development-goals.tsx";
import {
  Done,
  NeedsConnection,
  PlanConsent,
  PlanError,
  PlanState,
  useConfirm,
  usePlanDates,
} from "../../../components/development-parts.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import { useOnline } from "../../../components/form.tsx";
import { useTrainingLabels } from "../../../components/my-training.tsx";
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

export default function DevelopmentPlanScreen() {
  const planId = useIdParam("planId");
  if (!planId) return <NotFound />;
  return <Plan key={planId} planId={planId} />;
}

function Plan({ planId }: { planId: string }) {
  const t = useTranslations();
  const theme = useTheme();
  const found = useDevelopmentPlan(planId);
  const plan = found.data;
  const change = useChangePlan(planId);
  const mine = useDevelopmentOf(plan ?? null);
  const [done, setDone] = useState<string | null>(null);
  // A notice about the conversation opens it (state/push.ts).
  const wanted = useLocalSearchParams<{ tab?: string }>().tab;
  const [tab, setTab] = useState<Tab>(wanted === "conversation" ? "conversation" : "plan");
  useProtectScreen(
    plan != null &&
      (plan.person.protected ||
        plan.readers.some((r) => r.person.protected) ||
        plan.goals.some((g) => g.proposedBy?.protected)),
    `development-plan-${planId}`,
  );
  if (plan === null) return <NotFound />;
  if (!plan)
    return found.isError ? (
      <Screen>
        <ErrorView error={found.error} onRetry={() => void found.refetch()} />
      </Screen>
    ) : (
      <Loading label={t("common.loading")} />
    );
  const self = plan.as === "person";
  const name = personLabel(plan.person);
  return (
    <Screen
      testID="development-plan-screen"
      refreshing={found.isRefetching}
      onRefresh={() => void found.refetch()}
    >
      <DataAge updatedAt={found.dataUpdatedAt} />
      <View style={{ gap: theme.space(1) }}>
        {self ? null : <Heading>{t("developmentPlans.titleOf", { name })}</Heading>}
        <Body>
          {plan.as === "leader"
            ? t("developmentPlans.leader.rule")
            : self
              ? t("developmentPlans.intro.own")
              : t("developmentPlans.intro.ward", { name })}
        </Body>
        {plan.as === "leader" ? null : <Muted>{t("developmentPlans.free")}</Muted>}
      </View>
      <PlanState plan={plan} self={self} name={name} />
      <PlanTabs plan={plan} tab={tab} onChoose={setTab} />
      {tab === "conversation" ? (
        <PlanConversation plan={plan} />
      ) : (
        <>
          <Done text={done} />
          {plan.can.consent ? (
            <PlanConsent
              title={t("developmentPlans.start.title")}
              readsTeam={plan.teams.length === 1 ? plan.teams[0]!.groupName : null}
              self={self}
              name={name}
              askChild={mine?.askChild ?? false}
              yes={t("developmentPlans.start.yesGoOn")}
              busy={change.isPending}
              error={change.error}
              onYes={(consent) =>
                change.mutate(
                  { consent },
                  { onSuccess: () => setDone(t("developmentPlans.done.started")) },
                )
              }
            />
          ) : null}
          <Readers plan={plan} />
          <PlanGoals plan={plan} />
          <PlanFollowups plan={plan} />
          {plan.as === "leader" ? <SharedBeside plan={plan} teams={plan.teams} /> : null}
          {self ? <OwnBeside /> : null}
          {plan.as === "leader" ? null : <Teams plan={plan} choices={mine?.items} />}
          {plan.state === "ended" && mine?.canConsent ? (
            <View>
              <Muted>{t("developmentPlans.again.text")}</Muted>
              <LinkButton
                label={t("developmentPlans.again.open")}
                onPress={() => router.push(`/development?personId=${plan.person.id}`)}
                testID="plan-again"
              />
            </View>
          ) : null}
          <TakeAlongAndEnd plan={plan} onEnded={() => setDone(t("developmentPlans.done.ended"))} />
        </>
      )}
    </Screen>
  );
}

type Tab = "plan" | "conversation";

/** The plan and its conversation, with how much is new in it. */
function PlanTabs({
  plan,
  tab,
  onChoose,
}: {
  plan: DevelopmentPlan;
  tab: Tab;
  onChoose: (tab: Tab) => void;
}) {
  const t = useTranslations("developmentConversation");
  const theme = useTheme();
  // Asked for with the plan, so that it is there without coverage too.
  const unread = useConversation(plan.id).data?.pages[0]?.unread ?? 0;
  const label = {
    plan: t("plan"),
    conversation:
      unread > 0 && tab === "plan" ? `${t("open")}: ${t("new", { count: unread })}` : t("open"),
  };
  return (
    <View
      style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(2) }}
      accessibilityRole="tablist"
    >
      {(["plan", "conversation"] as const).map((of) => (
        <Pressable
          key={of}
          onPress={() => onChoose(of)}
          accessibilityRole="tab"
          accessibilityState={{ selected: tab === of }}
          testID={`plan-tab-${of}`}
          style={{
            minHeight: theme.touch,
            maxWidth: "100%",
            justifyContent: "center",
            borderWidth: 1,
            borderColor: tab === of ? theme.colors.accent : theme.colors.border,
            backgroundColor: tab === of ? theme.colors.accentSoft : "transparent",
            borderRadius: 999,
            paddingHorizontal: theme.space(3),
          }}
        >
          <Body>{label[of]}</Body>
        </Pressable>
      ))}
    </View>
  );
}

/** One tap away, for everybody who reads it. */
function Readers({ plan }: { plan: DevelopmentPlan }) {
  const t = useTranslations("developmentPlans.readers");
  const theme = useTheme();
  const role = ({ as, groupId }: DevelopmentPlan["readers"][number]) => {
    const group = plan.teams.find((g) => g.groupId === groupId)?.groupName;
    if (as === "leader" && group) return t("leaderOf", { group });
    return t(`as.${as === "person" || as === "guardian" || as === "leader" ? as : "other"}`);
  };
  // One row for each person, also for whoever leads two of the teams.
  const people = new Map<string, { person: PersonSummary; roles: Set<string> }>();
  for (const reader of plan.readers) {
    const { id } = reader.person;
    const found = people.get(id) ?? { person: reader.person, roles: new Set<string>() };
    found.roles.add(role(reader));
    people.set(id, found);
  }
  return (
    <Section title={t("open")} collapsible initiallyCollapsed testID="plan-readers">
      {[...people.values()].map(({ person, roles }) => (
        <Row key={person.id}>
          <PersonName person={person} avatar="xs" />
          <Muted>{[...roles].join(", ")}</Muted>
        </Row>
      ))}
      <View style={{ gap: theme.space(1), paddingVertical: theme.space(2) }}>
        {plan.readersHidden > 0 ? (
          <Body testID="plan-readers-hidden">{t("more", { count: plan.readersHidden })}</Body>
        ) : null}
        <Muted>{t("only")}</Muted>
        {plan.as === "leader" ? null : <Muted>{t("new")}</Muted>}
      </View>
    </Section>
  );
}

function OwnBeside() {
  const t = useTranslations("developmentPlans.training");
  if (useMe().data?.myTraining !== true) return null;
  return (
    <Section title={t("title")} testID="plan-training">
      <Row last onPress={() => router.push("/my-training")} testID="plan-training-own">
        <Body>{t("toOwn")}</Body>
        <Muted>{t("own")}</Muted>
      </Row>
    </Section>
  );
}

/** How many workouts are shown beside the plan. */
const BESIDE = 3;

/**
 * What the person has chosen to show the leaders of the first of the teams
 * where there is something. Where there is nothing, nothing is said.
 */
function SharedBeside({ plan, teams }: { plan: DevelopmentPlan; teams: DevelopmentPlan["teams"] }) {
  const on = useMe().data?.myTraining === true;
  const online = useOnline();
  const [team, ...rest] = teams;
  if (!on || !online || !team) return null;
  return <SharedWithTeam key={team.groupId} plan={plan} team={team} rest={rest} />;
}

function SharedWithTeam({
  plan,
  team,
  rest,
}: {
  plan: DevelopmentPlan;
  team: DevelopmentPlan["teams"][number];
  rest: DevelopmentPlan["teams"];
}) {
  const t = useTranslations("developmentPlans.training");
  const theme = useTheme();
  const dates = usePlanDates();
  const { formName, rowFacts } = useTrainingLabels();
  const shared = useSharedWorkouts(team.groupId, plan.person.id);
  const items = shared.data?.pages.flatMap((page) => page.items) ?? [];
  if (items.length === 0)
    return shared.isPending ? null : <SharedBeside plan={plan} teams={rest} />;
  return (
    <Section title={t("title")} testID="plan-training">
      <Muted style={{ paddingTop: theme.space(2) }}>
        {t("shared", { name: personLabel(plan.person) })}
      </Muted>
      {items.slice(0, BESIDE).map((w) => (
        <Row
          key={w.id}
          onPress={() => router.push(`/shared-workouts/${team.groupId}/${w.id}`)}
          testID={`plan-workout-${w.id}`}
        >
          <Body>{formName(w.form)}</Body>
          <Muted>{[dates.day(w.day), ...rowFacts(w)].join(" · ")}</Muted>
        </Row>
      ))}
      <LinkButton
        label={t("all")}
        onPress={() => router.push(`/shared-workouts/${team.groupId}?personId=${plan.person.id}`)}
        testID="plan-training-all"
      />
    </Section>
  );
}

/** Which teams' leaders read it: whoever says yes to the plan chooses. */
function Teams({
  plan,
  choices,
}: {
  plan: DevelopmentPlan;
  choices: { planId: string | null; teams: { groupId: string; groupName: string }[] }[] | undefined;
}) {
  const t = useTranslations("developmentPlans");
  const theme = useTheme();
  const online = useOnline();
  const cancel = useTranslations("mobile")("cancel");
  const confirm = useConfirm();
  const change = useChangePlan(plan.id);
  const [adding, setAdding] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const others = (choices?.find((c) => c.planId === plan.id)?.teams ?? []).filter(
    (g) => !plan.teams.some((has) => has.groupId === g.groupId),
  );
  if (plan.state === "ended") return null;
  const run = (what: Parameters<typeof change.mutate>[0], text: string) => {
    setDone(null);
    change.mutate(what, {
      onSuccess: () => {
        setAdding(null);
        setDone(text);
      },
    });
  };
  return (
    <View style={{ gap: theme.space(3) }} testID="plan-teams">
      <Heading level={2}>{t("teams.title")}</Heading>
      <Done text={done} />
      {plan.teams.length === 0 ? <Muted>{t("teams.none")}</Muted> : null}
      {plan.teams.map((g) => (
        <View key={g.groupId} style={{ gap: theme.space(1) }}>
          <Body style={{ fontWeight: "600" }}>{g.groupName}</Body>
          {plan.can.teams ? (
            <Button
              kind="secondary"
              label={t("teams.remove", { group: g.groupName })}
              disabled={!online || change.isPending}
              onPress={() =>
                confirm(
                  t("teams.remove", { group: g.groupName }),
                  t("teams.removeText"),
                  t("teams.removeConfirm"),
                  () => run({ removeTeam: g.groupId }, t("done.teamRemoved")),
                )
              }
              testID={`plan-team-remove-${g.groupId}`}
            />
          ) : null}
        </View>
      ))}
      {plan.can.teams
        ? others.map((g) =>
            adding === g.groupId ? (
              <View key={g.groupId} style={{ gap: theme.space(2) }} testID="plan-team-adding">
                <Body style={{ fontWeight: "600" }}>{t("teams.addText")}</Body>
                <Button
                  label={t("teams.addConfirm")}
                  disabled={!online}
                  busy={change.isPending}
                  onPress={() => run({ addTeam: g.groupId }, t("done.team"))}
                  testID="plan-team-add-yes"
                />
                <LinkButton label={cancel} onPress={() => setAdding(null)} />
              </View>
            ) : (
              <LinkButton
                key={g.groupId}
                label={t("teams.add", { group: g.groupName })}
                onPress={() => {
                  change.reset();
                  setDone(null);
                  setAdding(g.groupId);
                }}
                testID={`plan-team-add-${g.groupId}`}
              />
            ),
          )
        : null}
      <PlanError
        error={change.error}
        retry={() => change.variables && change.mutate(change.variables)}
      />
      {plan.can.teams ? <NeedsConnection /> : null}
    </View>
  );
}

/** A copy is offered before the end of it, too. */
function TakeAlongAndEnd({ plan, onEnded }: { plan: DevelopmentPlan; onEnded: () => void }) {
  const t = useTranslations("developmentPlans");
  const theme = useTheme();
  const online = useOnline();
  const cancel = useTranslations("mobile")("cancel");
  const download = useDownloadPlan(plan.id);
  const change = useChangePlan(plan.id);
  const [ending, setEnding] = useState(false);
  const { can } = plan;
  if (!can.download && !can.end) return null;
  const end = () =>
    change.mutate(
      { end: true },
      {
        onSuccess: () => {
          setEnding(false);
          onEnded();
        },
      },
    );
  return (
    <View style={{ gap: theme.space(3) }} testID="plan-take-along">
      {ending && can.end ? <Body testID="plan-end-text">{t("end.text")}</Body> : null}
      {can.download ? (
        <View style={{ gap: theme.space(1) }}>
          <Button
            kind="secondary"
            label={t("download.open")}
            disabled={!online}
            busy={download.isPending}
            onPress={() => download.mutate()}
            testID="plan-download"
          />
          <Muted>{t("download.text")}</Muted>
          <PlanError error={download.error} retry={() => download.mutate()} />
        </View>
      ) : null}
      {!can.end ? null : ending ? (
        <>
          <PlanError error={change.error} retry={end} />
          <Button
            kind="danger"
            label={t("end.confirm")}
            disabled={!online}
            busy={change.isPending}
            onPress={end}
            testID="plan-end-yes"
          />
          <LinkButton label={cancel} onPress={() => setEnding(false)} testID="plan-end-no" />
        </>
      ) : (
        <LinkButton
          label={t("end.open")}
          onPress={() => {
            change.reset();
            setEnding(true);
          }}
          testID="plan-end"
        />
      )}
      <NeedsConnection />
    </View>
  );
}
