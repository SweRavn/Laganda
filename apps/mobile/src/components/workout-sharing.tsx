// SPDX-License-Identifier: AGPL-3.0-only
// Choosing what a team's leaders get of one's workouts (P3.25 part D; ADR
// 0082, docs/dpia-my-training.md section 13): which kinds, the extra question
// about health, "Så här ser tränaren det" and what one says yes to, before
// anything is saved. The same steps for a team and for one workout. And a
// workout as a leader gets it, drawn once for the preview and for the leader.
import { enumKey } from "@laganda/i18n";
import {
  DEFAULT_SHARE_KINDS,
  HEALTH_SHARE_KINDS,
  SHARE_KINDS,
  SHARE_SCOPES,
  type SharedWorkoutDetail,
  type ShareKind,
  type ShareScope,
  TRAINING_SHARE_TEXT_VERSION,
  type WorkoutSharing,
} from "@laganda/shared";
import { router } from "expo-router";
import { type ReactNode, useState } from "react";
import { Alert, View } from "react-native";
import { useTranslations } from "use-intl";

import type { Workout } from "../api/my-training.ts";
import {
  type ShareChange,
  type TrainingShare,
  useAsShared,
  useChangeSharing,
  useWorkoutSharing,
} from "../api/workout-sharing.ts";
import { useFormatter } from "../i18n/use-formatter.ts";
import { useTheme } from "../theme.ts";
import { ErrorView } from "./error-view.tsx";
import { Choice, FormError, formErrorsOf, SavedMark, SwitchField, useOnline } from "./form.tsx";
import { useSetLabels } from "./gym.tsx";
import { useTrainingLabels } from "./my-training.tsx";
import { PersonName } from "./person-name.tsx";
import { WorkoutSplits } from "./splits.tsx";
import { Body, Button, Heading, LinkButton, Muted, Row, Section } from "./ui.tsx";

const isKind = (kind: string): kind is ShareKind =>
  (SHARE_KINDS as readonly string[]).includes(kind);
/** What this app knows of; a newer server's kinds are kept by leaving `kinds` alone. */
const knownKinds = (kinds: readonly string[]): ShareKind[] => kinds.filter(isKind);

export function useSharingTexts() {
  const t = useTranslations();
  const format = useFormatter();
  return {
    /** "sträcka och tid, puls" */
    kinds: (kinds: readonly string[]) =>
      [
        ...new Set(
          kinds.map((kind) => {
            const key = enumKey("workoutSharing.kindsShort", kind);
            return t(key === "common.other" ? "workoutSharing.kindsShort.other" : key);
          }),
        ),
      ].join(", "),
    date: (at: string) => format.dateTime(new Date(at), { dateStyle: "medium" }),
  };
}

// --- A workout as a leader gets it ------------------------------------------------------------

type SharedBody = Pick<
  SharedWorkoutDetail,
  "form" | "day" | "durationS" | "distanceM" | "climbM" | "exercises"
> &
  // The splits only for a leader who is given that kind (P3.38 part D).
  Partial<Pick<SharedWorkoutDetail, "measures" | "pulse" | "feeling" | "splits">>;

/**
 * What there is, and nothing about what there is not: a null is not shown at
 * all. Also as a friend gets it (part E), who is never sent the last three.
 */
export function SharedWorkoutBody({ workout }: { workout: SharedBody }) {
  const t = useTranslations();
  const format = useFormatter();
  const { formName, facts } = useTrainingLabels();
  const labels = useSetLabels();
  const named = (label: string, scope: Parameters<typeof enumKey>[0], value: unknown) => {
    if (typeof value !== "string") return [];
    const key = enumKey(scope, value);
    return key === "common.other" ? [] : [{ label, value: t(key) }];
  };
  const { stroke } = (workout.measures ?? {}) as { stroke?: unknown };
  const rows = [
    ...facts(workout),
    ...named(t("myTraining.form.stroke"), "myTraining.strokes", stroke),
    ...named(t("myTraining.facts.feeling"), "myTraining.feelings", workout.feeling),
  ];
  return (
    <>
      <Heading level={2}>{formName(workout.form)}</Heading>
      <Muted>
        {format.dateTime(new Date(`${workout.day}T12:00:00Z`), {
          dateStyle: "full",
          timeZone: "UTC",
        })}
      </Muted>
      {rows.length > 0 ? (
        <Section testID="shared-facts">
          {rows.map((f, i) => (
            <Row key={f.label} last={i === rows.length - 1}>
              <Muted>{f.label}</Muted>
              <Body style={{ fontWeight: "600" }}>{f.value}</Body>
            </Row>
          ))}
        </Section>
      ) : null}
      {workout.exercises.length > 0 ? (
        <Section title={t("myTraining.exercises.title")} testID="shared-exercises">
          {workout.exercises.map((e, i, all) => (
            <Row key={i} last={i === all.length - 1}>
              <Body style={{ fontWeight: "600" }}>
                {e.name ?? t("myTraining.exercises.hidden")}
              </Body>
              <Muted>{labels.all(e.sets)}</Muted>
            </Row>
          ))}
        </Section>
      ) : null}
      <WorkoutSplits form={workout.form} splits={workout.splits} />
    </>
  );
}

/** "Så här ser tränaren det", for what is chosen just now. */
function Preview({
  workoutId,
  example,
  kinds,
}: {
  workoutId: string | null;
  /** It stands for all of them. */
  example: boolean;
  kinds: readonly ShareKind[];
}) {
  const t = useTranslations("workoutSharing.preview");
  const theme = useTheme();
  const shown = useAsShared(workoutId, kinds);
  return (
    <View style={{ gap: theme.space(2) }} testID="share-preview">
      <Body style={{ fontWeight: "700" }}>{t("title")}</Body>
      {workoutId === null ? <Muted>{t("none")}</Muted> : null}
      {workoutId !== null && example ? <Muted>{t("example")}</Muted> : null}
      {shown.data ? (
        <SharedWorkoutBody workout={shown.data} />
      ) : shown.isError ? (
        <ErrorView error={shown.error} onRetry={() => void shown.refetch()} />
      ) : null}
    </View>
  );
}

// --- The steps ----------------------------------------------------------------------------------

/** What is being asked: the choice, once more about health, and what one says yes to. */
type Step = "choose" | "health" | "review";

/**
 * Kinds, health, preview and yes. Nothing is sent before the last button; the
 * switches keep what was chosen when one goes back.
 */
function ShareSteps({
  title,
  groupName,
  from,
  before,
  chooser,
  ready,
  review,
  give,
  preview,
  busy,
  error,
  onGive,
  onCancel,
}: {
  title: string;
  groupName: string;
  /** The kinds the switches begin with. */
  from: readonly string[];
  /** What the leaders get already: only what is new of pulse and feeling is asked about. */
  before: readonly string[];
  /** What is chosen besides the kinds. */
  chooser?: ReactNode;
  /** There is something to say yes to. */
  ready: boolean;
  /** What is said yes to, in words. */
  review: ReactNode;
  give: string;
  preview: { workoutId: string | null; example: boolean };
  busy: boolean;
  error: unknown;
  onGive: (kinds: ShareKind[], confirmHealth: boolean) => void;
  onCancel: () => void;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const texts = useSharingTexts();
  const [step, setStep] = useState<Step>("choose");
  const [kinds, setKinds] = useState<ShareKind[]>(() => [
    ...new Set<ShareKind>(["basic", ...knownKinds(from)]),
  ]);
  const health = HEALTH_SHARE_KINDS.filter((k) => kinds.includes(k) && !before.includes(k));
  const what = health.length === 1 ? health[0]! : "both";
  const inOrder = (chosen: readonly ShareKind[]) => SHARE_KINDS.filter((k) => chosen.includes(k));
  return (
    <View style={{ gap: theme.space(3) }} testID="share-steps">
      <Heading level={2}>{title}</Heading>
      {step === "choose" ? (
        <>
          {chooser}
          {ready ? (
            <View style={{ gap: theme.space(1) }}>
              <Body style={{ fontWeight: "600" }}>{t("workoutSharing.choose.kinds")}</Body>
              <Body>{t("workoutSharing.kinds.basic")}</Body>
              <Muted>{t("workoutSharing.choose.always")}</Muted>
              {SHARE_KINDS.filter((k) => k !== "basic").map((kind) => (
                <View key={kind}>
                  <SwitchField
                    label={t(`workoutSharing.kinds.${kind}`)}
                    value={kinds.includes(kind)}
                    onChange={(on) =>
                      setKinds((now) => (on ? [...now, kind] : now.filter((k) => k !== kind)))
                    }
                    name={`share-kind-${kind}`}
                  />
                  {kind === "exercise_names" || kind === "pulse" || kind === "feeling" ? (
                    <Muted>{t(`workoutSharing.kindHints.${kind}`)}</Muted>
                  ) : null}
                </View>
              ))}
              <Muted>{t("workoutSharing.choose.never")}</Muted>
            </View>
          ) : null}
          {ready ? (
            <>
              <Button
                label={t("workoutSharing.choose.next")}
                onPress={() => setStep(health.length > 0 ? "health" : "review")}
                testID="share-next"
              />
              <Muted>{t("workoutSharing.choose.nextHint")}</Muted>
            </>
          ) : null}
        </>
      ) : null}
      {step === "health" ? (
        <View style={{ gap: theme.space(2) }} testID="share-health">
          <Body style={{ fontWeight: "700" }}>{t("workoutSharing.health.title")}</Body>
          <Body>{t("workoutSharing.health.text", { what, group: groupName })}</Body>
          <Button
            kind="secondary"
            label={t("workoutSharing.health.yes", { what })}
            onPress={() => setStep("review")}
            testID="share-health-yes"
          />
          <Button
            kind="secondary"
            label={t("workoutSharing.health.no")}
            onPress={() => {
              setKinds((now) => now.filter((k) => !health.includes(k)));
              setStep("review");
            }}
            testID="share-health-no"
          />
        </View>
      ) : null}
      {step === "review" ? (
        <View style={{ gap: theme.space(3) }} testID="share-review">
          <Body style={{ fontWeight: "700" }}>{t("workoutSharing.review.title")}</Body>
          <Muted>{t("workoutSharing.review.notYet")}</Muted>
          {review}
          <Body>{t("workoutSharing.see", { kinds: texts.kinds(inOrder(kinds)) })}</Body>
          <Preview {...preview} kinds={inOrder(kinds)} />
          <Muted testID="share-consent-text">
            {t(`consentTexts.training_share.v${TRAINING_SHARE_TEXT_VERSION}`)}
          </Muted>
          <Muted>{t("workoutSharing.taken")}</Muted>
          <FormError errors={formErrorsOf(error)} />
          <Button
            label={give}
            busy={busy}
            disabled={!online}
            // Past the health step, what is new of it has been said yes to.
            onPress={() => onGive(inOrder(kinds), health.length > 0)}
            testID="share-give"
          />
          <Button
            kind="secondary"
            label={t("workoutSharing.review.change")}
            onPress={() => setStep("choose")}
            testID="share-back"
          />
        </View>
      ) : null}
      {online ? null : <Muted>{t("mobile.needsConnection")}</Muted>}
      <LinkButton label={t("mobile.cancel")} onPress={onCancel} testID="share-cancel" />
    </View>
  );
}

// --- A team ---------------------------------------------------------------------------------------

/** Which workouts, then the steps. */
function ShareTeamForm({
  share,
  personId,
  exampleId,
  stop,
  onSaved,
  onCancel,
}: {
  share: TrainingShare;
  personId: string;
  exampleId: string | null;
  /** The button that ends it. */
  stop: ReactNode;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const texts = useSharingTexts();
  const save = useChangeSharing();
  const [scope, setScope] = useState<ShareScope>(
    share.scope === "all" || share.scope === "chosen" ? share.scope : "none",
  );
  const all = share.scope === "all";
  const [older, setOlder] = useState(all && share.since === null);
  const group = share.groupName;
  return (
    <ShareSteps
      title={t("workoutSharing.choose.title", { group })}
      groupName={group}
      from={share.scope === "none" ? DEFAULT_SHARE_KINDS : share.kinds}
      before={share.scope === "none" ? [] : share.kinds}
      ready={scope !== "none"}
      chooser={
        <View style={{ gap: theme.space(2) }}>
          <Choice<ShareScope>
            label={t("workoutSharing.choose.scope")}
            name="share-scope"
            value={scope}
            onChange={setScope}
            options={SHARE_SCOPES.map((s) => ({
              value: s,
              label: t(`workoutSharing.scopes.${s}`),
            }))}
            hint={t(`workoutSharing.scopeHints.${scope}`)}
          />
          {scope === "all" ? (
            <SwitchField
              label={t("workoutSharing.older.label")}
              value={older}
              onChange={setOlder}
              name="share-older"
            />
          ) : null}
          {scope === "none" ? stop : null}
        </View>
      }
      review={
        <Body testID="share-review-scope">
          {scope === "chosen"
            ? t("workoutSharing.review.scope.chosen", { group })
            : older
              ? t("workoutSharing.review.scope.allOlder", { group })
              : all && share.since
                ? t("workoutSharing.review.scope.allSince", {
                    group,
                    date: texts.date(share.since),
                  })
                : t("workoutSharing.review.scope.all", { group })}
        </Body>
      }
      give={t("workoutSharing.review.give", { group })}
      preview={{ workoutId: exampleId, example: true }}
      busy={save.isPending}
      error={save.error}
      onGive={(kinds, confirmHealth) =>
        save.mutate(
          {
            groupId: share.groupId,
            personId,
            share: {
              scope,
              kinds,
              includeOlder: scope === "all" && older,
              textVersion: TRAINING_SHARE_TEXT_VERSION,
              confirmHealth,
            },
          },
          { onSuccess: onSaved },
        )
      }
      onCancel={onCancel}
    />
  );
}

/** Ends it at once, after saying what that does. */
function StopSharing({
  group,
  busy,
  error,
  onStop,
}: {
  group: string;
  busy: boolean;
  error: unknown;
  onStop: () => void;
}) {
  const t = useTranslations();
  const online = useOnline();
  return (
    <>
      <Button
        kind="danger"
        label={t("workoutSharing.stop.open")}
        accessibilityLabel={t("workoutSharing.stop.confirm", { group })}
        disabled={!online}
        busy={busy}
        onPress={() =>
          Alert.alert(
            t("workoutSharing.stop.confirm", { group }),
            `${t("workoutSharing.stop.text", { group })} ${t("workoutSharing.taken")}`,
            [
              { text: t("mobile.cancel"), style: "cancel" },
              { text: t("workoutSharing.stop.open"), style: "destructive", onPress: onStop },
            ],
          )
        }
        testID="share-stop"
      />
      <FormError errors={formErrorsOf(error)} />
    </>
  );
}

/** One team: what is shared, who can read it now, and the choice. */
export function TeamShare({
  share,
  personId,
  /** The child's name, for a guardian; null for oneself. */
  wardName,
  canChoose,
  exampleId,
}: {
  share: TrainingShare;
  personId: string;
  wardName: string | null;
  canChoose: boolean;
  exampleId: string | null;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const texts = useSharingTexts();
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  // Here and not beside its button, which is gone once nothing is shared.
  const stop = useChangeSharing();
  const shares = share.scope !== "none";
  const stopButton = shares ? (
    <StopSharing
      group={share.groupName}
      busy={stop.isPending}
      error={stop.error}
      onStop={() => {
        setSaved(false);
        stop.mutate(
          { groupId: share.groupId, personId, share: { scope: "none" } },
          { onSuccess: () => setEditing(false) },
        );
      }}
    />
  ) : null;
  const kinds = texts.kinds(share.kinds);
  return (
    <Section title={share.groupName} testID={`team-share-${share.groupId}`}>
      <View style={{ gap: theme.space(3), paddingVertical: theme.space(3) }}>
        <Muted>{share.clubName}</Muted>
        {share.endedAtThirteen ? (
          <Body testID="share-ended-at-thirteen">
            {wardName === null
              ? t("workoutSharing.endedAtThirteen.self")
              : t("workoutSharing.endedAtThirteen.ward", { name: wardName })}
          </Body>
        ) : null}
        <View style={{ gap: theme.space(1) }}>
          <Body style={{ fontWeight: "600" }} testID="share-state">
            {share.scope === "all"
              ? share.since
                ? t("workoutSharing.state.allSince", { date: texts.date(share.since) })
                : t("workoutSharing.state.all")
              : t(shares ? "workoutSharing.state.chosen" : "workoutSharing.state.none")}
          </Body>
          {shares ? (
            <Muted>
              {t(share.scope === "all" ? "workoutSharing.see" : "workoutSharing.seeChosen", {
                kinds,
              })}
            </Muted>
          ) : null}
          {share.open ? null : <Body testID="share-club-off">{t("workoutSharing.clubOff")}</Body>}
        </View>
        <Leaders share={share} />
        {canChoose && editing ? (
          <ShareTeamForm
            share={share}
            personId={personId}
            exampleId={exampleId}
            stop={stopButton}
            onSaved={() => {
              setEditing(false);
              setSaved(true);
            }}
            onCancel={() => setEditing(false)}
          />
        ) : null}
        {canChoose && !editing ? (
          <>
            {saved ? <SavedMark testID="share-saved" /> : null}
            {stop.isSuccess && !shares ? (
              <Muted testID="share-stopped">{t("workoutSharing.stop.done")}</Muted>
            ) : null}
            {share.open ? (
              <Button
                kind="secondary"
                label={t(shares ? "workoutSharing.choose.change" : "workoutSharing.choose.open")}
                accessibilityLabel={`${t(
                  shares ? "workoutSharing.choose.change" : "workoutSharing.choose.open",
                )}: ${share.groupName}`}
                disabled={!online}
                onPress={() => {
                  setSaved(false);
                  stop.reset();
                  setEditing(true);
                }}
                testID="share-choose"
              />
            ) : null}
            {stopButton}
            {online ? null : <Muted>{t("mobile.needsConnection")}</Muted>}
          </>
        ) : null}
      </View>
    </Section>
  );
}

/** Who can read what is shared with the team, by name, before and after the choice. */
function Leaders({ share }: { share: TrainingShare }) {
  const t = useTranslations("workoutSharing.leaders");
  const theme = useTheme();
  const { leaders, leadersHidden: hidden } = share;
  return (
    <View style={{ gap: theme.space(1) }} testID="share-leaders">
      <Body style={{ fontWeight: "600" }}>{t("title")}</Body>
      {leaders.length === 0 && hidden === 0 ? <Muted>{t("none")}</Muted> : null}
      {leaders.map((person) => (
        <PersonName key={person.id} person={person} avatar="xs" />
      ))}
      {hidden > 0 ? (
        <Muted>
          {leaders.length > 0 ? t("more", { count: hidden }) : t("hidden", { count: hidden })}
        </Muted>
      ) : null}
      <Muted>{t("only")}</Muted>
      <Muted>{t("new")}</Muted>
    </View>
  );
}

// --- One workout ------------------------------------------------------------------------------------

/**
 * Who sees a workout, in plain words, and for each team one shares with: what
 * its leaders get, and changing that for this workout.
 */
export function WorkoutAudience({
  workout,
  wardName,
  friends = false,
}: {
  workout: Pick<Workout, "id" | "personId" | "audience">;
  wardName: string | null;
  /** Whether friends see it too (part E). */
  friends?: boolean | "loading" | "unknown";
}) {
  const t = useTranslations();
  const theme = useTheme();
  const sharing = useWorkoutSharing(workout.id);
  const online = useOnline();
  const { data } = sharing;
  const readers = (data?.items ?? []).filter((i) => i.open && i.kinds !== null);
  const groups = readers.map((i) => i.groupName).join(", ");
  const audience =
    wardName !== null
      ? "ward"
      : workout.audience === "self" || workout.audience === "guardians"
        ? workout.audience
        : "guardiansLimited";
  const name = wardName ?? "";
  return (
    <Section title={t("workoutSharing.workout.title")} testID="workout-sharing">
      <View style={{ gap: theme.space(2), paddingVertical: theme.space(3) }}>
        {/* Until it is known, never "only you". */}
        <Muted testID="workout-audience">
          {!data
            ? t(sharing.isError || !online ? "workoutSharingApp.audienceUnknown" : "common.loading")
            : friends === "loading" || friends === "unknown"
              ? t(friends === "loading" ? "common.loading" : "appTrainingFriends.audience.unknown")
              : readers.length > 0
                ? [
                    t(`workoutSharing.audience.${audience}`, { groups, name }),
                    ...(friends ? [t("appTrainingFriends.audience.also")] : []),
                  ].join(" ")
                : friends
                  ? t(`appTrainingFriends.audience.${audience}`, { name })
                  : t(`myTraining.audience.${audience}`, { name })}
        </Muted>
      </View>
      {data?.items.map((item) => (
        <WorkoutTeam
          key={item.groupId}
          item={item}
          workoutId={workout.id}
          canChoose={data.canChoose}
        />
      ))}
      {data ? (
        <LinkButton
          label={t(data.canChoose ? "workoutSharing.workout.toAll" : "workoutSharing.title")}
          onPress={() =>
            router.push(
              `/my-training/sharing${wardName === null ? "" : `?personId=${workout.personId}`}`,
            )
          }
          testID="workout-sharing-all"
        />
      ) : null}
    </Section>
  );
}

function WorkoutTeam({
  item,
  workoutId,
  canChoose,
}: {
  item: WorkoutSharing["items"][number];
  workoutId: string;
  canChoose: boolean;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const texts = useSharingTexts();
  const save = useChangeSharing();
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const { groupId, groupName: group } = item;
  const shown = item.open && item.kinds !== null;
  const choose = (sharing: Extract<ShareChange, { workoutId: string }>["sharing"]) =>
    save.mutate(
      { groupId, workoutId, sharing },
      {
        onSuccess: () => {
          setEditing(false);
          setSaved(true);
        },
      },
    );
  const button = (label: string, testID: string, onPress: () => void) => (
    <Button
      kind="secondary"
      label={label}
      accessibilityLabel={`${label}: ${group}`}
      disabled={!online}
      busy={save.isPending}
      onPress={() => {
        setSaved(false);
        onPress();
      }}
      testID={testID}
    />
  );
  return (
    <View
      style={{
        gap: theme.space(2),
        paddingVertical: theme.space(3),
        borderTopWidth: 1,
        borderTopColor: theme.colors.border,
      }}
      testID={`workout-team-${groupId}`}
    >
      <Body style={{ fontWeight: "600" }}>{group}</Body>
      <Muted testID="workout-team-state">
        {!item.open
          ? t("workoutSharing.clubOff")
          : item.otherClub
            ? t("workoutSharing.workout.otherClub")
            : shown
              ? t("workoutSharing.see", { kinds: texts.kinds(item.kinds ?? []) })
              : t("workoutSharing.workout.notShown")}
      </Muted>
      {canChoose && item.open && !item.otherClub ? (
        editing ? (
          <ShareSteps
            title={t("workoutSharing.workout.shareTitle", { group })}
            groupName={group}
            from={item.kinds ?? item.teamKinds}
            before={[...item.teamKinds, ...(item.kinds ?? [])]}
            ready
            review={<Body>{t("workoutSharing.workout.only")}</Body>}
            give={t("workoutSharing.workout.give")}
            preview={{ workoutId, example: false }}
            busy={save.isPending}
            error={save.error}
            onGive={(kinds, confirmHealth) => choose({ choice: "shared", kinds, confirmHealth })}
            onCancel={() => setEditing(false)}
          />
        ) : (
          <>
            {saved ? <SavedMark testID="workout-share-saved" /> : null}
            {button(
              t(shown ? "workoutSharing.workout.change" : "workoutSharing.workout.show"),
              "workout-share",
              () => {
                save.reset();
                setEditing(true);
              },
            )}
            {shown
              ? button(t("workoutSharing.workout.hide"), "workout-hide", () =>
                  choose({ choice: "left_out" }),
                )
              : null}
            {/* One by one, the team gets nothing unless it is chosen: that is "hide". */}
            {item.scope === "all" && item.choice !== "team"
              ? button(t("workoutSharing.workout.asTeam"), "workout-as-team", () =>
                  choose({ choice: "team" }),
                )
              : null}
            <FormError errors={formErrorsOf(save.error)} />
            {online ? null : <Muted>{t("mobile.needsConnection")}</Muted>}
          </>
        )
      ) : null}
    </View>
  );
}
