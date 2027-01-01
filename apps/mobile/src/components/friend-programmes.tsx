// SPDX-License-Identifier: AGPL-3.0-only
// Training programmes between friends (P3.38 part C, ADR 0100;
// docs/dpia-my-training.md, section 12, K1 to K7): what one is offered, what
// one has given, and "Anmäl". Nothing here tells or hints to whoever gave one
// what became of it, nor why something is refused; whoever gets one is put
// under no pressure of time; and a copy without a name says nothing about why.
import {
  FRIEND_PROGRAMME_DAYS,
  type FriendProgrammeOrigin,
  type GivenToFriend,
} from "@laganda/shared";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import {
  useChangeGivenToFriend,
  useFriendOffers,
  useReportFriendProgramme,
} from "../api/friend-programmes.ts";
import { useFriendsOn } from "../api/training-friends.ts";
import { useUnsentProgrammes } from "../api/training-programmes.ts";
import { useTheme } from "../theme.ts";
import { FormError, formErrorsOf, useOnline } from "./form.tsx";
import { NeedsConnection, useSure } from "./training-friends.tsx";
import { Body, Button, LinkButton, Muted, Row, Section } from "./ui.tsx";
import { ReportForm } from "./workout-comments.tsx";
import { useSharingTexts } from "./workout-sharing.tsx";

/** "Program från Vera Ek", or from a friend who is not named any more. */
export function useFromFriend() {
  const t = useTranslations("appFriendProgrammes");
  return (origin: Pick<FriendProgrammeOrigin, "person">): string =>
    origin.person ? t("from", { name: origin.person.name }) : t("fromSomebody");
}

/** What friends have given and is not added; nothing at all when there is none. */
export function FriendOffers({
  personId,
  state,
  enabled = true,
}: {
  /** Null: one's own, or whoever one is viewing as. */
  personId: string | null;
  state: "new" | "put_aside";
  enabled?: boolean;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const texts = useSharingTexts();
  const from = useFromFriend();
  const online = useOnline();
  const on = useFriendsOn() === true;
  const offers = useFriendOffers(personId, on && enabled).data?.items;
  // What friends give is not shown from before.
  if (!on || !online || !offers) return null;
  const later = state === "put_aside";
  // Another state is from a newer server: shown, never lost.
  const items = offers.filter((o) => (o.state === "put_aside") === later);
  if (items.length === 0) return null;
  return (
    <Section
      title={t(later ? "appFriendProgrammes.offers.later" : "appFriendProgrammes.offers.new")}
      testID={`friend-offers-${state}`}
    >
      {later ? (
        <Muted style={{ paddingTop: theme.space(2) }}>
          {t("appFriendProgrammes.offers.laterText")}
        </Muted>
      ) : null}
      {items.map((offer, i) => (
        <Row
          key={offer.id}
          last={i === items.length - 1}
          onPress={() => router.push(`/my-training/friends/programmes/${offer.id}`)}
          testID="friend-offer"
        >
          <Body style={{ fontWeight: "600" }}>{from(offer)}</Body>
          <Body>{offer.title}</Body>
          <Muted>
            {[
              t("trainingProgrammes.sessionCount", { count: offer.sessions }),
              texts.date(offer.givenAt),
            ].join(" · ")}
          </Muted>
        </Row>
      ))}
    </Section>
  );
}

// --- What one gives -----------------------------------------------------------------------------------

/** What is said before anything is given: what stays behind, and who reads it. */
export function useBeforeGiving() {
  const t = useTranslations("appFriendProgrammes.give");
  return (young: boolean, hasMedia: boolean) => ({
    /** Null: there are no pictures or films. */
    media: young ? t("mediaYoung") : hasMedia ? t("mediaAdult") : null,
    readers: t(young ? "readersYoung" : "readersAdult"),
  });
}

/** Whether it was given so long ago that its text is gone, whatever became of it. */
export const isPast = (given: Pick<GivenToFriend, "givenAt" | "changedAt">, now = Date.now()) =>
  now - Date.parse(given.changedAt ?? given.givenAt) > FRIEND_PROGRAMME_DAYS * 24 * 60 * 60 * 1000;

/** To whom, when, and for whoever gave it the newest version and "Ta tillbaka". */
export function GivenRows({
  items,
  canChange,
  young,
  titled,
}: {
  items: readonly GivenToFriend[];
  /** One's own; a guardian reads. */
  canChange: boolean;
  young: boolean;
  /** Of several programmes: says which. */
  titled: boolean;
}) {
  const t = useTranslations("appFriendProgrammes");
  const theme = useTheme();
  const texts = useSharingTexts();
  const online = useOnline();
  const sure = useSure();
  const before = useBeforeGiving();
  const change = useChangeGivenToFriend();
  const unsent = useUnsentProgrammes();
  const busy = change.isPending ? change.variables : null;
  return items.map((given, i) => {
    const { id, person, title, givenAt, changedAt, mediaLeftOut, newer } = given;
    const { name } = person;
    const { media, readers } = before(young, true);
    // What is written here and not sent would not be in it.
    const canRenew = canChange && newer && !unsent.some((p) => p.id === given.programmeId);
    return (
      <Row key={id} last={i === items.length - 1} testID={`given-to-${person.personId}`}>
        {titled ? <Body style={{ fontWeight: "600" }}>{title}</Body> : null}
        <Body style={titled ? {} : { fontWeight: "600" }}>
          {titled ? t("given.to", { name }) : name}
        </Body>
        <Muted>
          {[
            t("given.on", { date: texts.date(givenAt) }),
            ...(changedAt ? [t("given.newestOn", { date: texts.date(changedAt) })] : []),
          ].join(" · ")}
        </Muted>
        {mediaLeftOut ? <Muted>{t("given.leftOut")}</Muted> : null}
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(4) }}>
          <LinkButton
            label={t("given.show")}
            accessibilityLabel={t("given.showOne", { title, name })}
            onPress={() => router.push(`/my-training/friends/programmes/${id}`)}
            testID="given-show"
          />
          {canChange && online ? (
            <LinkButton
              label={t("takeBack.title")}
              accessibilityLabel={t("takeBack.from", { title, name })}
              onPress={() =>
                sure(
                  t("takeBack.from", { title, name }),
                  t("takeBack.text"),
                  t("takeBack.title"),
                  () => change.mutate({ kind: "takeBack", id }),
                )
              }
              testID="given-take-back"
            />
          ) : null}
        </View>
        {canRenew ? (
          <Button
            kind="secondary"
            label={t("newest.title")}
            accessibilityLabel={t("newest.to", { title, name })}
            disabled={!online || (busy !== null && busy.id !== id)}
            busy={busy?.kind === "newest" && busy.id === id}
            onPress={() =>
              sure(
                t("newest.to", { title, name }),
                [t("newest.text"), media, readers].filter(Boolean).join(" "),
                t("newest.title"),
                () => change.mutate({ kind: "newest", id }),
                "default",
              )
            }
            testID="given-newest"
          />
        ) : null}
        {change.variables?.id === id ? <FormError errors={formErrorsOf(change.error)} /> : null}
      </Row>
    );
  });
}

// --- "Anmäl" -------------------------------------------------------------------------------------------

/** For whoever got it and a child's guardians, on what is offered and on a copy. */
export function ReportFriendProgramme({
  id,
  copy,
  young,
  onSent,
}: {
  id: string;
  /** The copy is what was read: it may be older than what is offered. */
  copy: boolean;
  young: boolean;
  onSent: () => void;
}) {
  const t = useTranslations("appFriendProgrammes.report");
  const report = useReportFriendProgramme(id, copy);
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <LinkButton
        label={t("open")}
        onPress={() => setOpen(true)}
        testID="friend-programme-report"
      />
    );
  return (
    <Section title={t("open")}>
      <ReportForm
        commentId={id}
        change={{
          mutate: ({ reason, note }, options) =>
            report.mutate(
              { reason, note },
              {
                onSuccess: () => {
                  options?.onSuccess?.();
                  onSent();
                },
              },
            ),
          isPending: report.isPending,
        }}
        about={t(young ? "young" : "adult")}
        sent={t("sent")}
        onDone={() => setOpen(false)}
      />
      <FormError errors={formErrorsOf(report.error)} />
      <NeedsConnection />
    </Section>
  );
}
