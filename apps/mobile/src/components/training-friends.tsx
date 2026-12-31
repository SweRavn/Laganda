// SPDX-License-Identifier: AGPL-3.0-only
// Friends in "Min träning" (P3.25 part E; ADR 0082, docs/dpia-my-training.md
// section 14): the gate of its screens, the consent, what friends get, and
// the questions and friends. Nothing here says or hints that something is held
// back, that somebody said no or that sharing has stopped.
import {
  FRIEND_SHARE_SCOPES,
  type FriendShareScope,
  TRAINING_FRIENDS_TEXT_VERSION,
  type TrainingFriends,
} from "@laganda/shared";
import { router } from "expo-router";
import type { ReactNode } from "react";
import { Alert, View } from "react-native";
import { useTimeZone, useTranslations } from "use-intl";

import { useMe } from "../api/queries.ts";
import { type FriendsChange, useChangeFriends, useFriendsOn } from "../api/training-friends.ts";
import NotFound from "../app/+not-found.tsx";
import { useTheme } from "../theme.ts";
import { ErrorView } from "./error-view.tsx";
import { Choice, FormError, formErrorsOf, useOnline } from "./form.tsx";
import { Body, Button, Heading, LinkButton, Loading, Muted, Row, Screen, Section } from "./ui.tsx";
import { useSharingTexts } from "./workout-sharing.tsx";

/** The screens do not exist while whoever runs the server has friends turned off. */
export function FriendsGate({ children }: { children: ReactNode }) {
  const t = useTranslations("common");
  const me = useMe();
  const on = useFriendsOn();
  if (on) return children;
  if (on === false) return <NotFound />;
  return me.isError ? (
    <Screen>
      <ErrorView error={me.error} onRetry={() => void me.refetch()} />
    </Screen>
  ) : (
    <Loading label={t("loading")} />
  );
}

/**
 * What to show instead of something that is never kept on the phone: without
 * coverage, before the answer, or when it was no. Null: there is an answer.
 */
export function useInstead(
  query: { data: unknown; isError: boolean; error: unknown; refetch: () => unknown },
  testID: string,
  /** A part of a screen, not the whole. */
  part = false,
): ReactNode {
  const t = useTranslations();
  const online = useOnline();
  if (online && query.data !== undefined) return null;
  if (online && !query.isError) return <Loading label={t("common.loading")} />;
  const why = online ? (
    <ErrorView error={query.error} onRetry={() => void query.refetch()} />
  ) : (
    <Muted testID={`${testID}-offline`}>{t("appTrainingFriends.offline")}</Muted>
  );
  return part ? why : <Screen>{why}</Screen>;
}

export function NeedsConnection() {
  const t = useTranslations("mobile");
  return useOnline() ? null : <Muted>{t("needsConnection")}</Muted>;
}

/** One more yes to what cannot be undone, or shows much. */
export const useSure = () => {
  const t = useTranslations("mobile");
  return (
    title: string,
    text: string,
    yes: string,
    onYes: () => void,
    style: "destructive" | "default" = "destructive",
  ) =>
    Alert.alert(title, text, [
      { text: t("cancel"), style: "cancel" },
      { text: yes, style, onPress: onYes },
    ]);
};

// --- The consent ----------------------------------------------------------------------------------

/** The text about friends has been agreed to, as it is now. */
export const hasAgreed = (sharing: TrainingFriends["sharing"]): boolean =>
  sharing !== null && sharing.textVersion >= TRAINING_FRIENDS_TEXT_VERSION;

/** What friends are and get, the text, and one button. Agreeing shows nothing to anybody. */
export function FriendsConsent({ data }: { data: TrainingFriends }) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const timeZone = useTimeZone() ?? "UTC";
  const save = useChangeFriends();
  if (data.allowed === "too_young" || data.allowed === "no_birth_date") {
    return (
      <Body testID="friends-not-allowed">
        {data.allowed === "too_young"
          ? t("joinErrors.training_friends_age")
          : t("appTrainingFriends.noBirthDate")}
      </Body>
    );
  }
  const scope = FRIEND_SHARE_SCOPES.find((s) => s === data.sharing?.scope) ?? "none";
  const errors = formErrorsOf(save.error);
  return (
    <View style={{ gap: theme.space(3) }} testID="friends-consent">
      <Heading level={2}>{t("appTrainingFriends.consent.title")}</Heading>
      {data.sharing ? (
        <Body style={{ fontWeight: "600" }}>{t("joinErrors.training_friends_text")}</Body>
      ) : null}
      <Body>{t("appTrainingFriends.intro.what")}</Body>
      <Body>{t("appTrainingFriends.intro.gets")}</Body>
      <Body>{t("appTrainingFriends.intro.never")}</Body>
      <Body>
        {t(
          data.guardiansRead ? "appTrainingFriends.intro.young" : "appTrainingFriends.intro.adult",
        )}
      </Body>
      <Body style={{ fontWeight: "600" }}>{t("appTrainingFriends.intro.nothingYet")}</Body>
      <Muted testID="friends-consent-text">
        {t(`consentTexts.training_friends.v${TRAINING_FRIENDS_TEXT_VERSION}`)}
      </Muted>
      {/* The newest text that this app has is not the server's. */}
      {errors.form === "training_friends_text" ? (
        <Body style={{ fontWeight: "600" }} testID="friends-old-app">
          {t("appTrainingFriends.consent.updateApp")}
        </Body>
      ) : (
        <FormError errors={errors} />
      )}
      <Button
        label={t("appTrainingFriends.consent.give")}
        disabled={!online}
        busy={save.isPending}
        onPress={() =>
          save.mutate({
            kind: "sharing",
            sharing: { scope, textVersion: TRAINING_FRIENDS_TEXT_VERSION, timeZone },
          })
        }
        testID="friends-consent-give"
      />
      <NeedsConnection />
      {save.error ? (
        <LinkButton label={t("myTraining.title")} onPress={() => router.push("/my-training")} />
      ) : null}
    </View>
  );
}

/** Everything goes, after one more yes. */
export function WithdrawFriends() {
  const t = useTranslations("appTrainingFriends.withdraw");
  const online = useOnline();
  const sure = useSure();
  const change = useChangeFriends();
  return (
    <>
      <Button
        kind="danger"
        label={t("title")}
        disabled={!online}
        busy={change.isPending}
        onPress={() =>
          sure(t("title"), t("text"), t("confirm"), () => change.mutate({ kind: "withdraw" }))
        }
        testID="friends-withdraw"
      />
      <FormError errors={formErrorsOf(change.error)} />
    </>
  );
}

// --- What friends get --------------------------------------------------------------------------------

/** For all friends together: nothing, one at a time, or all from today. */
export function FriendSharing({ sharing }: { sharing: NonNullable<TrainingFriends["sharing"]> }) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const sure = useSure();
  const texts = useSharingTexts();
  const timeZone = useTimeZone() ?? "UTC";
  const save = useChangeFriends();
  const now = FRIEND_SHARE_SCOPES.find((s) => s === sharing.scope);
  const pending =
    save.isPending && save.variables.kind === "sharing" ? save.variables.sharing.scope : undefined;
  const choose = (scope: FriendShareScope) => {
    if (!online || save.isPending || scope === now) return;
    const give = () =>
      save.mutate({
        kind: "sharing",
        sharing: { scope, textVersion: TRAINING_FRIENDS_TEXT_VERSION, timeZone },
      });
    if (scope === "chosen") give();
    else
      sure(
        t(`appTrainingFriends.sharing.${scope}Sure`),
        t(`appTrainingFriends.sharing.${scope}Text`),
        t(`appTrainingFriends.sharing.${scope}Yes`),
        give,
      );
  };
  return (
    <Section title={t("appTrainingFriends.sharing.title")} testID="friends-sharing">
      <View style={{ gap: theme.space(2), paddingVertical: theme.space(3) }}>
        <Choice<string>
          label={t("workoutSharing.choose.scope")}
          name="friends-scope"
          value={pending ?? now ?? ""}
          onChange={(scope) => choose(scope as FriendShareScope)}
          options={FRIEND_SHARE_SCOPES.map((s) => ({
            value: s,
            label: t(`workoutSharing.scopes.${s}`),
          }))}
        />
        <Body testID="friends-scope-now">
          {now === "all" && sharing.since
            ? t("appTrainingFriends.sharing.all", { date: texts.date(sharing.since) })
            : t(`appTrainingFriends.sharing.${now === "chosen" ? "chosen" : "none"}`)}
        </Body>
        <Muted>{t("appTrainingFriends.sharing.together")}</Muted>
        <Muted>{t("appTrainingFriends.intro.never")}</Muted>
        <FormError errors={formErrorsOf(save.error)} />
        <NeedsConnection />
      </View>
    </Section>
  );
}

/** The same for a guardian, to read. */
export function WardSharing({
  sharing,
  name,
}: {
  sharing: NonNullable<TrainingFriends["sharing"]>;
  name: string;
}) {
  const t = useTranslations("appTrainingFriends.ward");
  const texts = useSharingTexts();
  return (
    <Section title={t("sharing")} testID="friends-sharing">
      <Row last>
        <Body testID="friends-scope-now">
          {sharing.scope === "all" && sharing.since
            ? t("all", { date: texts.date(sharing.since) })
            : t(sharing.scope === "chosen" ? "chosen" : "none", { name })}
        </Body>
      </Row>
    </Section>
  );
}

// --- The questions and the friends ----------------------------------------------------------------------

/** The error stands at the one it is about. */
const isAbout = (change: FriendsChange | undefined, personId: string, questionId?: string) =>
  (change?.kind === "end" && change.personId === personId) ||
  (change?.kind === "answer" && change.questionId === questionId);

/** `ward`: the child's name, for whoever only reads. */
export function FriendQuestions({
  data,
  ward,
}: {
  data: Pick<TrainingFriends, "received" | "sent">;
  ward: string | null;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const sure = useSure();
  const texts = useSharingTexts();
  const change = useChangeFriends();
  const { received, sent } = data;
  return (
    <>
      {received.length > 0 ? (
        <Section
          title={
            ward === null
              ? t("appTrainingFriends.questions.title")
              : t("appTrainingFriends.ward.asked", { name: ward })
          }
          testID="friend-questions"
        >
          {received.map(({ id, person }, i) => (
            <Row key={id} last={i === received.length - 1} testID={`friend-question-${id}`}>
              <Body style={{ fontWeight: "600" }}>{person.name}</Body>
              {ward === null ? (
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(2) }}>
                  {([true, false] as const).map((accept) => (
                    <Button
                      key={String(accept)}
                      kind={accept ? "primary" : "secondary"}
                      label={accept ? t("appTrainingFriends.questions.yes") : t("common.no")}
                      accessibilityLabel={t(
                        accept
                          ? "appTrainingFriends.questions.yesTo"
                          : "appTrainingFriends.questions.noTo",
                        { name: person.name },
                      )}
                      disabled={!online || change.isPending}
                      onPress={() => change.mutate({ kind: "answer", questionId: id, accept })}
                      testID={accept ? "friend-yes" : "friend-no"}
                    />
                  ))}
                </View>
              ) : null}
              {isAbout(change.variables, person.personId, id) ? (
                <FormError errors={formErrorsOf(change.error)} />
              ) : null}
            </Row>
          ))}
          {ward === null ? <Muted>{t("appTrainingFriends.questions.noHint")}</Muted> : null}
        </Section>
      ) : null}
      {sent.length > 0 ? (
        <Section
          title={
            ward === null
              ? t("appTrainingFriends.questions.sent")
              : t("appTrainingFriends.ward.sent", { name: ward })
          }
          testID="friend-asked"
        >
          {sent.map(({ id, person, askedAt }, i) => (
            <Row key={id} last={i === sent.length - 1}>
              <Body style={{ fontWeight: "600" }}>{person.name}</Body>
              <Muted>{texts.date(askedAt)}</Muted>
              {ward === null && online ? (
                <LinkButton
                  label={t("appTrainingFriends.questions.takeBack")}
                  accessibilityLabel={t("appTrainingFriends.questions.takeBackFrom", {
                    name: person.name,
                  })}
                  onPress={() =>
                    sure(
                      t("appTrainingFriends.questions.takeBackFrom", { name: person.name }),
                      t("appTrainingFriends.questions.takeBackSure"),
                      t("appTrainingFriends.questions.takeBack"),
                      () => change.mutate({ kind: "end", personId: person.personId }),
                    )
                  }
                  testID="friend-take-back"
                />
              ) : null}
              {isAbout(change.variables, person.personId) ? (
                <FormError errors={formErrorsOf(change.error)} />
              ) : null}
            </Row>
          ))}
          <Muted>{t("appTrainingFriends.questions.sentHint")}</Muted>
        </Section>
      ) : null}
    </>
  );
}

export function FriendList({
  friends,
  ward,
  query,
}: {
  friends: TrainingFriends["friends"];
  ward: string | null;
  /** "personId=…" for a guardian. */
  query: string;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const sure = useSure();
  const texts = useSharingTexts();
  const change = useChangeFriends();
  return (
    <Section
      title={t(
        ward === null ? "appTrainingFriends.friends.title" : "appTrainingFriends.ward.friends",
      )}
      testID="friend-list"
    >
      {friends.length === 0 ? (
        <Row last>
          <Muted>{t("appTrainingFriends.friends.none")}</Muted>
        </Row>
      ) : null}
      {friends.map(({ personId, name, since }, i) => (
        <Row key={personId} last={i === friends.length - 1} testID={`friend-${personId}`}>
          <Body style={{ fontWeight: "600" }}>{name}</Body>
          <Muted>{t("appTrainingFriends.friends.since", { date: texts.date(since) })}</Muted>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(4) }}>
            <LinkButton
              label={t("appTrainingFriends.friends.workoutsShort")}
              accessibilityLabel={t("appTrainingFriends.friends.workouts", { name })}
              onPress={() =>
                router.push(
                  `/my-training/friends/feed?friendId=${personId}${query ? `&${query}` : ""}`,
                )
              }
              testID="friend-workouts"
            />
            {ward === null && online ? (
              <LinkButton
                label={t("appTrainingFriends.friends.end")}
                accessibilityLabel={t("appTrainingFriends.friends.endWith", { name })}
                onPress={() =>
                  sure(
                    t("appTrainingFriends.friends.endWith", { name }),
                    t("appTrainingFriends.friends.endText", { name }),
                    t("appTrainingFriends.friends.end"),
                    () => change.mutate({ kind: "end", personId }),
                  )
                }
                testID="friend-end"
              />
            ) : null}
          </View>
          {isAbout(change.variables, personId) ? (
            <FormError errors={formErrorsOf(change.error)} />
          ) : null}
        </Row>
      ))}
    </Section>
  );
}
