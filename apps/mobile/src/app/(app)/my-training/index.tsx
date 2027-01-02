// SPDX-License-Identifier: AGPL-3.0-only
// "Min träning" (P3.25 part A, ADR 0082): a week or a month of own workouts
// and the clubs' sessions beside them, mine or my child's. The first time:
// what it is, what is kept and the consent. From the cache at once; workouts
// written without coverage are in the list while they wait.
import {
  dayBefore,
  isUuid,
  localDate,
  personLabel,
  TRAINING_CONSENT_TEXT_VERSION,
} from "@laganda/shared";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Alert, View } from "react-native";
import { useTimeZone, useTranslations } from "use-intl";

import {
  type MyTraining,
  type TrainingUnit,
  useChangeTraining,
  useMyTraining,
} from "../../../api/my-training.ts";
import { usePendingWrites } from "../../../api/outbox.ts";
import { usePrefetchDevelopment } from "../../../api/training-development.ts";
import { useFriendsOn, usePrefetchFriends } from "../../../api/training-friends.ts";
import { usePrefetchProgrammes } from "../../../api/training-programmes.ts";
import { usePrefetchShares } from "../../../api/workout-sharing.ts";
import { DataAge } from "../../../components/data-age.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import { Choice, FormError, formErrorsOf, useOnline } from "../../../components/form.tsx";
import { Offers } from "../../../components/given-programmes.tsx";
import { useTrainingLabels } from "../../../components/my-training.tsx";
import { OutboxBanner } from "../../../components/outbox-banner.tsx";
import { todayDate } from "../../../components/today.ts";
import { MyTips } from "../../../components/training-tips.tsx";
import {
  Body,
  Button,
  EmptyState,
  LinkButton,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../components/ui.tsx";
import { useFormatter } from "../../../i18n/use-formatter.ts";
import { useSession } from "../../../state/session.tsx";
import { useTheme } from "../../../theme.ts";

type Person = MyTraining["people"][number];

export default function MyTrainingScreen() {
  const t = useTranslations();
  const { viewingAs } = useSession();
  const timeZone = useTimeZone() ?? "UTC";
  const [unit, setUnit] = useState<TrainingUnit>("week");
  const [day, setDay] = useState(todayDate());
  // From a programme that somebody wants to add: whose, and back to it after the yes.
  const params = useLocalSearchParams<{ personId?: string; back?: string }>();
  const [chosen, setChosen] = useState<string | null>(
    isUuid(params.personId ?? "") ? params.personId! : null,
  );
  const training = useMyTraining(unit, day, timeZone, viewingAs ? null : chosen);
  usePrefetchProgrammes(training.isSuccess && !chosen);
  const { data, period } = training;
  const person = data?.people.find((p) => p.person.id === data.personId);
  if (!data || !person) {
    if (training.isError)
      return (
        <Screen>
          <ErrorView error={training.error} onRetry={() => void training.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  return (
    <Screen
      testID="my-training-screen"
      refreshing={training.isRefetching}
      onRefresh={() => void training.refetch()}
    >
      <DataAge updatedAt={training.dataUpdatedAt} />
      <OutboxBanner />
      {data.people.length > 1 && !viewingAs ? (
        <Choice<string>
          label={t("myTraining.people")}
          name="training-person"
          value={person.person.id}
          onChange={setChosen}
          options={data.people.map((p) => ({ value: p.person.id, label: personLabel(p.person) }))}
        />
      ) : null}
      {/* Also before the yes to "Min träning": what one has got is there anyway. */}
      <Offers personId={viewingAs || person.self ? null : person.person.id} state="new" />
      {person.consentedAt ? (
        <Overview
          data={data}
          person={person}
          unit={unit}
          onUnit={setUnit}
          onDay={setDay}
          period={period}
          timeZone={timeZone}
        />
      ) : (
        <Consent person={person} back={params.back === "1"} />
      )}
    </Screen>
  );
}

/** The first time: what it is, what is kept, who sees it, and one button. */
function Consent({ person, back }: { person: Person; back: boolean }) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const change = useChangeTraining();
  const name = personLabel(person.person);
  return (
    <View style={{ gap: theme.space(3) }} testID="training-consent">
      <Body>{t("myTraining.consent.what")}</Body>
      <Body>{t("myTraining.consent.stored")}</Body>
      <Body>
        {person.self
          ? t(person.audience === "self" ? "myTraining.consent.who" : "myTraining.consent.whoChild")
          : t("myTraining.consent.whoWard", { name })}
      </Body>
      {person.birthDateMissing ? (
        <Body style={{ fontWeight: "600" }} testID="training-birth-date">
          {t("myTraining.consent.birthDate")}
        </Body>
      ) : person.canConsent ? (
        <>
          <Muted>{t(`consentTexts.my_training.v${TRAINING_CONSENT_TEXT_VERSION}`)}</Muted>
          <Button
            label={t(person.self ? "myTraining.consent.give" : "myTraining.consent.giveWard")}
            disabled={!online}
            busy={change.isPending}
            onPress={() =>
              change.mutate(
                {
                  consent: true,
                  personId: person.person.id,
                  textVersion: TRAINING_CONSENT_TEXT_VERSION,
                },
                back ? { onSuccess: () => router.back() } : {},
              )
            }
            testID="training-consent-give"
          />
          <Muted>{t("myTraining.consent.back")}</Muted>
          {online ? null : <Muted>{t("mobile.needsConnection")}</Muted>}
          <FormError errors={formErrorsOf(change.error)} />
        </>
      ) : (
        <Body style={{ fontWeight: "600" }} testID="training-consent-other">
          {person.self
            ? t("myTraining.consent.guardianDecides")
            : t("myTraining.consent.personDecides", { name })}
        </Body>
      )}
    </View>
  );
}

function Overview({
  data,
  person,
  unit,
  onUnit,
  onDay,
  period,
  timeZone,
}: {
  data: MyTraining;
  person: Person;
  unit: TrainingUnit;
  onUnit: (unit: TrainingUnit) => void;
  onDay: (day: string) => void;
  period: { from: string; to: string };
  timeZone: string;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const format = useFormatter();
  const online = useOnline();
  const { viewingAs } = useSession();
  usePrefetchShares(true, viewingAs || person.self ? null : person.person.id);
  // From 13 years (part E); "guardians" is for those under.
  const friends = useFriendsOn() === true && person.audience !== "guardians";
  usePrefetchFriends(friends && person.self);
  // One's own figures over time (P3.38 part D): only about oneself, never while
  // acting for a child, and nothing at all where the server says nothing.
  const development = person.self && !viewingAs ? (data.development ?? null) : null;
  usePrefetchDevelopment(development?.on === true);
  const openDevelopment = () => router.push("/my-training/development");
  const change = useChangeTraining();
  const { formName, facts, rowFacts, hours } = useTrainingLabels();
  const saved = new Set(data.workouts.map((w) => w.clientId));
  const waiting = usePendingWrites().flatMap((w) =>
    w.kind === "workout" &&
    (w.workout.personId ?? data.personId) === data.personId &&
    !saved.has(w.workout.clientId)
      ? [w.workout]
      : [],
  );
  const today = todayDate();
  const atNow = today >= period.from && today < period.to;
  const date = (day: string, options: { dateStyle: "medium" | "full" }) =>
    format.dateTime(new Date(`${day}T12:00:00Z`), { ...options, timeZone: "UTC" });
  const clock = (value: string, zone: string) =>
    format.dateTime(new Date(value), { timeStyle: "short", timeZone: zone });
  const title =
    unit === "month"
      ? format.dateTime(new Date(`${period.from}T12:00:00Z`), {
          month: "long",
          year: "numeric",
          timeZone: "UTC",
        })
      : t("myTraining.weekTitle", {
          from: date(period.from, { dateStyle: "medium" }),
          to: date(dayBefore(period.to), { dateStyle: "medium" }),
        });
  const results = new Set([...data.workouts, ...waiting].map((w) => w.activityId));
  const add = (day: string, session?: MyTraining["sessions"][number]) => {
    const query = new URLSearchParams({ day });
    if (!person.self) query.set("personId", person.person.id);
    if (session) {
      query.set("activityId", session.activityId);
      query.set("title", session.title);
      query.set("time", clock(session.startsAt, timeZone));
    }
    router.push(`/my-training/new?${query.toString()}`);
  };
  const rows = [
    ...data.workouts.map((w) => ({
      key: w.id,
      at: w.startedAt,
      day: localDate(new Date(w.startedAt), w.timeZone),
      title: w.title ?? formName(w.form),
      text: [
        clock(w.startedAt, w.timeZone),
        ...(w.title ? [formName(w.form)] : []),
        ...rowFacts(w),
      ],
      testID: "training-workout",
      onPress: () => router.push(`/my-training/${w.id}`),
      result: null,
    })),
    ...waiting.map((w) => ({
      key: w.clientId,
      at: w.startedAt,
      day: localDate(new Date(w.startedAt), w.timeZone),
      title: w.title ?? formName(w.form),
      text: [clock(w.startedAt, w.timeZone), t("myTraining.form.waiting")],
      testID: "training-waiting",
      onPress: undefined,
      result: null,
    })),
    ...data.sessions.map((s) => ({
      key: s.activityId,
      at: s.startsAt,
      day: localDate(new Date(s.startsAt), timeZone),
      title: s.title,
      text: [
        ...(s.allDay ? [] : [`${clock(s.startsAt, timeZone)}–${clock(s.endsAt, timeZone)}`]),
        s.clubName,
        ...(s.place ? [s.place] : []),
        s.state === "attended"
          ? t("myTraining.state.attended")
          : s.state === "said_yes"
            ? t("myTraining.state.said_yes")
            : t("myTraining.state.coming"),
      ],
      testID: "training-session",
      onPress: () => router.push(`/activities/${s.activityId}`),
      result: person.canManage && s.state !== "coming" && !results.has(s.activityId) ? s : null,
    })),
  ]
    .filter((r) => r.day >= period.from && r.day < period.to)
    .sort((a, b) => a.at.localeCompare(b.at));
  const days = [...new Set(rows.map((r) => r.day))].sort().reverse();
  const { forms, sessions } = data.sums;
  const query = person.self ? "" : `?personId=${person.person.id}`;
  return (
    <>
      <MyTips
        personId={viewingAs || person.self ? null : person.person.id}
        name={person.self ? null : personLabel(person.person)}
        query={query}
        canManage={person.canManage}
      />
      {person.canManage ? (
        <Button
          label={t("myTraining.add")}
          onPress={() => add(atNow ? today : period.from)}
          testID="training-add"
        />
      ) : null}
      <LinkButton
        label={t("trainingProgrammes.title")}
        onPress={() => router.push(`/my-training/programmes${query}`)}
        testID="training-programmes"
      />
      <Choice<TrainingUnit>
        label={t("myTraining.period")}
        name="training-unit"
        value={unit}
        onChange={onUnit}
        options={[
          { value: "week", label: t("myTraining.week") },
          { value: "month", label: t("myTraining.month") },
        ]}
      />
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <LinkButton
          label={t("myTraining.earlier")}
          onPress={() => onDay(dayBefore(period.from))}
          testID="training-earlier"
        />
        {atNow ? null : (
          <LinkButton
            label={t("myTraining.now")}
            onPress={() => onDay(today)}
            testID="training-now"
          />
        )}
        <LinkButton
          label={t("myTraining.later")}
          onPress={() => onDay(period.to)}
          testID="training-later"
        />
      </View>
      {forms.length > 0 || sessions.count > 0 ? (
        <Section title={title} testID="training-sums">
          {forms.map((f, i) => (
            <Row key={f.form} last={i === forms.length - 1 && sessions.count === 0}>
              <Body style={{ fontWeight: "600" }}>{formName(f.form)}</Body>
              <Muted>
                {[
                  t("myTraining.sums.workouts", { count: f.count }),
                  ...(f.distanceM > 0
                    ? facts({ form: f.form, distanceM: f.distanceM, durationS: null }).map(
                        (x) => x.value,
                      )
                    : []),
                  ...(f.durationS > 0 ? [hours(f.durationS)] : []),
                ].join(" · ")}
              </Muted>
            </Row>
          ))}
          {sessions.count > 0 ? (
            <Row last testID="training-sum-sessions">
              <Body style={{ fontWeight: "600" }}>{t("myTraining.sums.sessions")}</Body>
              <Muted>
                {[
                  t("myTraining.sums.sessionCount", { count: sessions.count }),
                  ...(sessions.durationS > 0 ? [hours(sessions.durationS)] : []),
                ].join(" · ")}
              </Muted>
            </Row>
          ) : null}
        </Section>
      ) : (
        <Body style={{ fontSize: theme.type.h2, fontWeight: "700" }}>{title}</Body>
      )}
      {days.length === 0 ? (
        <EmptyState title={t(person.canManage ? "myTraining.empty" : "myTraining.emptyWard")} />
      ) : null}
      {days.map((d) => (
        <Section key={d} title={date(d, { dateStyle: "full" })}>
          {rows
            .filter((r) => r.day === d)
            .map((r, i, all) => (
              <Row
                key={r.key}
                last={i === all.length - 1}
                testID={r.testID}
                {...(r.onPress ? { onPress: r.onPress } : {})}
              >
                <Body style={{ fontWeight: "600" }}>{r.title}</Body>
                <Muted>{r.text.join(" · ")}</Muted>
                {r.result ? (
                  <LinkButton
                    label={t("myTraining.addResult")}
                    onPress={() => add(d, r.result ?? undefined)}
                    testID="training-add-result"
                  />
                ) : null}
              </Row>
            ))}
        </Section>
      ))}
      {data.more ? <Muted>{t("myTraining.more")}</Muted> : null}
      <LinkButton
        label={t("myTraining.exercises.mine")}
        onPress={() => router.push(`/my-training/exercises${query}`)}
        testID="training-exercises"
      />
      <LinkButton
        label={t("workoutSharing.title")}
        onPress={() => router.push(`/my-training/sharing${query}`)}
        testID="training-sharing"
      />
      {/* Once it is on; while it is off it is a row among the settings below. */}
      {development?.on ? (
        <LinkButton
          label={t("trainingDevelopment.title")}
          onPress={openDevelopment}
          testID="training-development"
        />
      ) : null}
      {friends ? (
        <LinkButton
          label={t("appTrainingFriends.title")}
          onPress={() => router.push(`/my-training/friends${query}`)}
          testID="training-friends"
        />
      ) : null}
      {development?.on === false ? (
        <Section title={t("myTraining.settings")} testID="training-development-settings">
          <Row last onPress={openDevelopment} testID="training-development">
            <Body>{t("trainingDevelopment.title")}</Body>
          </Row>
        </Section>
      ) : null}
      {person.canConsent ? (
        <View style={{ gap: theme.space(2) }}>
          <Muted>{t("myTraining.stop.body")}</Muted>
          <LinkButton
            label={t("myTraining.stop.download")}
            onPress={() => router.push("/settings/privacy")}
          />
          <Button
            label={t("myTraining.stop.title")}
            kind="danger"
            disabled={!online}
            busy={change.isPending}
            onPress={() =>
              Alert.alert(t("myTraining.stop.title"), t("myTraining.stop.body"), [
                { text: t("mobile.cancel"), style: "cancel" },
                {
                  text: t("myTraining.stop.confirm"),
                  style: "destructive",
                  onPress: () => change.mutate({ consent: false, personId: person.person.id }),
                },
              ])
            }
            testID="training-stop"
          />
          <FormError errors={formErrorsOf(change.error)} />
        </View>
      ) : null}
    </>
  );
}
