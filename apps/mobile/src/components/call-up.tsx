// SPDX-License-Identifier: AGPL-3.0-only
// Call-ups in the app (P2.10, ADR 0056 as amended): a revoked call-up as the
// person and their guardians see it (the reason and who took it back), and
// for leaders an activity's call-up, one person at a time; a series' standing
// call-up and its sessions, one at a time, are on their own screen
// (activities/series/[activityId]). Changing it needs a connection.

import { personLabel, type PersonSummary } from "@laganda/shared";
import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import {
  type Schemas,
  useCallablePeople,
  useInvitees,
  useSeriesInvitees,
  useSetCallUpMode,
  useSetInvitee,
} from "../api/queries.ts";
import { useFormatter } from "../i18n/use-formatter.ts";
import { useTheme } from "../theme.ts";
import { isCalledUp } from "./activity-logic.ts";
import { CallUpModeChoice } from "./call-up-mode.tsx";
import { FormError, formErrorsOf, TextField, useOnline } from "./form.tsx";
import { PersonName } from "./person-name.tsx";
import { RoleBadge } from "./role-badge.tsx";
import { TextInput } from "./text.tsx";
import { Body, Button, Heading, Muted, Row, Section } from "./ui.tsx";

type Revocation = Schemas["CallUpRevocation"];

/** "Kallelsen återkallades" with the reason, for me and my wards. */
export function RevokedCallUps({
  revocations,
  timeZone,
}: {
  revocations: readonly Revocation[];
  timeZone: string;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const format = useFormatter();
  if (revocations.length === 0) return null;
  return (
    <View style={{ gap: theme.space(2) }} testID="revoked-callups">
      {revocations.map((r) => (
        <View
          key={r.personId}
          style={{
            borderWidth: 1,
            backgroundColor: theme.colors.warning,
            borderColor: theme.colors.warningFg,
            borderRadius: 8,
            padding: theme.space(3),
            gap: theme.space(1),
          }}
          accessibilityRole="summary"
          testID="revoked-callup"
        >
          <Body style={{ fontWeight: "700" }}>{t("invitees.revokedNotice")}</Body>
          {r.person ? <PersonName avatar="xs" person={r.person} /> : null}
          <Body>“{r.reason}”</Body>
          <Muted>
            {r.revokedBy ? `${personLabel(r.revokedBy)} · ` : ""}
            {format.dateTime(new Date(r.revokedAt), {
              dateStyle: "medium",
              timeStyle: "short",
              timeZone,
            })}
          </Muted>
        </View>
      ))}
    </View>
  );
}

export interface CallUpPerson {
  person: PersonSummary;
  on: boolean;
  guest: boolean;
  /** Otherwise than the series' standing call-up. */
  exception?: boolean;
}
type Change = { personId: string; calledUp: boolean; reason?: string };

/**
 * A toggle per person: the group's players, its guests under their own
 * heading, and others of the club found by name. Once the call-up went out,
 * taking one back asks for the reason first.
 */
export function CallUpPeople({
  people,
  groupId,
  announced,
  busy,
  error,
  onSet,
}: {
  people: readonly CallUpPerson[];
  /** The group whose leader looks for others of the club; null: no search. */
  groupId: string | null;
  announced: boolean;
  busy: boolean;
  error: unknown;
  onSet: (change: Change, done: { onSuccess?: () => void }) => void;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const [revoking, setRevoking] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [q, setQ] = useState("");
  const found = useCallablePeople(groupId ?? "", groupId && online ? q.trim() : "");
  const others = (found.data ?? []).filter((o) => !people.some((p) => p.person.id === o.person.id));
  const row = (c: CallUpPerson) => (
    <Row key={c.person.id} last={false}>
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          gap: theme.space(2),
        }}
      >
        <PersonName avatar="xs" person={c.person} />
        {c.exception ? <RoleBadge label={t("seriesInvitees.exception")} /> : null}
      </View>
      <Button
        kind={c.on ? "primary" : "secondary"}
        label={c.on ? t("seriesInvitees.on") : t("seriesInvitees.off")}
        disabled={!online || busy}
        onPress={() => {
          if (c.on && announced) {
            setReason("");
            setRevoking(c.person.id);
          } else {
            onSet({ personId: c.person.id, calledUp: !c.on }, {});
          }
        }}
        testID={`callup-toggle-${c.person.id}`}
      />
      {revoking === c.person.id ? (
        <View style={{ gap: theme.space(2) }}>
          <Muted>{t("invitees.reasonHint")}</Muted>
          <TextInput
            value={reason}
            onChangeText={setReason}
            placeholder={t("invitees.reason")}
            accessibilityLabel={t("invitees.reason")}
            placeholderTextColor={theme.colors.muted}
            maxLength={500}
            multiline
            testID="callup-reason"
            style={{
              borderWidth: 1,
              borderColor: theme.colors.border,
              borderRadius: 8,
              padding: theme.space(3),
              color: theme.colors.fg,
            }}
          />
          <View style={{ flexDirection: "row", gap: theme.space(2) }}>
            <Button
              kind="danger"
              label={t("invitees.revoke")}
              disabled={!online || reason.trim().length === 0}
              busy={busy}
              onPress={() =>
                onSet(
                  { personId: c.person.id, calledUp: false, reason },
                  { onSuccess: () => setRevoking(null) },
                )
              }
              testID="callup-revoke"
            />
            <Button kind="secondary" label={t("mobile.cancel")} onPress={() => setRevoking(null)} />
          </View>
        </View>
      ) : null}
    </Row>
  );
  const guests = people.filter((c) => c.guest);
  return (
    <>
      {people.filter((c) => !c.guest).map(row)}
      {guests.length > 0 ? (
        <View testID="callup-guests">
          <Row last={false}>
            <Heading level={2}>{t("callUp.guests")}</Heading>
          </Row>
          {guests.map(row)}
        </View>
      ) : null}
      {groupId ? (
        <Row last={others.length === 0}>
          <TextField
            label={t("invitees.others")}
            name="callup-search"
            value={q}
            onChange={setQ}
            maxLength={60}
          />
          {q.trim() && found.data && others.length === 0 ? (
            <Muted>{t("invitees.noneFound")}</Muted>
          ) : null}
        </Row>
      ) : null}
      {others.map((o) => (
        <Row key={o.person.id} last={false}>
          <PersonName avatar="xs" person={o.person} />
          <Muted>{o.groups.map((g) => g.name).join(", ")}</Muted>
          <Button
            kind="secondary"
            label={t("invitees.call")}
            disabled={!online || busy}
            onPress={() => onSet({ personId: o.person.id, calledUp: true }, {})}
            testID={`callup-call-${o.person.id}`}
          />
        </Row>
      ))}
      <FormError errors={formErrorsOf(error)} />
    </>
  );
}

/** When a call-up goes out, or that it has, and what a change then does (ADR 0101 decision 5). */
export function CallUpStatus({
  sent,
  goesOutAt,
  announced,
  timeZone,
}: {
  sent: boolean;
  goesOutAt: string | null | undefined;
  announced: boolean;
  timeZone: string;
}) {
  const t = useTranslations();
  const format = useFormatter();
  const online = useOnline();
  return (
    <>
      {goesOutAt && !sent ? (
        <Body testID="callup-goes-out">
          {t("invitees.goesOutAt", {
            when: format.dateTime(new Date(goesOutAt), {
              dateStyle: "full",
              timeStyle: "short",
              timeZone,
            }),
          })}
        </Body>
      ) : null}
      <Muted testID="callup-status">
        {sent
          ? announced
            ? t("invitees.sentHint")
            : t("invitees.graceHint")
          : t("invitees.notSent")}
      </Muted>
      {online ? null : <Muted>{t("mobile.needsConnection")}</Muted>}
    </>
  );
}

/** The activity's call-up for those who manage it. */
export function CallUpToggles({
  activityId,
  groupId,
  timeZone,
}: {
  activityId: string;
  groupId: string | null;
  timeZone: string;
}) {
  const t = useTranslations();
  const online = useOnline();
  const invitees = useInvitees(activityId, true);
  const set = useSetInvitee(activityId);
  const mode = useSetCallUpMode(activityId);
  const pages = invitees.data?.pages ?? [];
  const view = pages[0];
  // Fetched before it is asked for: the series' sessions open at once.
  useSeriesInvitees(view?.seriesId ?? null);
  if (!view || view.editable === false) return null;
  const announced = view.announced === true;
  return (
    <Section title={t("invitees.title")} collapsible initiallyCollapsed testID="activity-callup">
      <Row last={false}>
        <CallUpStatus
          sent={Boolean(view.callUpSentAt)}
          goesOutAt={view.callUpGoesOutAt}
          announced={announced}
          timeZone={timeZone}
        />
        {view.callUpGoesOutAt ? (
          <Button
            kind="secondary"
            label={t("invitees.changeWhen")}
            onPress={() => router.push(`/activities/edit/${activityId}`)}
            testID="callup-change-when"
          />
        ) : null}
        {view.seriesId ? (
          <Button
            kind="secondary"
            label={t("invitees.seriesLink")}
            onPress={() => router.push(`/activities/series/${activityId}`)}
            testID="callup-series"
          />
        ) : null}
      </Row>
      <CallUpPeople
        people={pages
          .flatMap((page) => page.candidates)
          .map((c) => ({
            person: c.person,
            on: isCalledUp(view.inviteesOnly, { listed: c.invited, guest: c.guest }),
            guest: c.guest === true,
          }))}
        groupId={groupId}
        announced={announced}
        busy={set.isPending}
        error={set.error ?? mode.error}
        onSet={set.mutate}
      />
      {invitees.hasNextPage ? (
        <Row last={false}>
          <Button
            kind="secondary"
            label={t("sectionActivity.next")}
            busy={invitees.isFetchingNextPage}
            onPress={() => void invitees.fetchNextPage()}
            testID="callup-more"
          />
        </Row>
      ) : null}
      <Row last>
        <CallUpModeChoice
          follows={mode.isPending ? mode.variables : view.followsGroups !== false}
          onChange={(follows) => {
            if (online && !mode.isPending) mode.mutate(follows);
          }}
        />
      </Row>
    </Section>
  );
}
