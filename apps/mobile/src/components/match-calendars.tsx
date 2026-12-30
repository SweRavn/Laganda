// SPDX-License-Identifier: AGPL-3.0-only
// The parts of "Hämta matcher" (P3.43 part A, ADR 0105): the guide and the
// field, what a calendar holds before anyone says yes, one of the team's
// links with what waits for an answer, and what an activity says about a
// match whose time is decided elsewhere.
import { enumKey, type MessageKey } from "@laganda/i18n";
import {
  type ActivityDetail,
  type DecideMatchEntryInput,
  MATCH_CALENDAR_LIMITS,
  MATCH_LEFT_REASONS,
  MATCH_SYSTEMS,
  type MatchCalendar,
  type MatchCalendarEntry,
  type MatchCalendarPreview,
} from "@laganda/shared";
import { useState } from "react";
import { Linking, View } from "react-native";
import { useTranslations } from "use-intl";

import { type MatchCalendarChange, useChangeMatchCalendar } from "../api/match-calendars.ts";
import { useFormatter } from "../i18n/use-formatter.ts";
import { useTheme } from "../theme.ts";
import { Choice, FormError, formErrorsOf, SwitchField, TextField, useOnline } from "./form.tsx";
import { Body, Button, LinkButton, Muted, Row, Section } from "./ui.tsx";

/** Dates and times in the club's zone, whatever the phone's. */
function useTimes(timeZone: string) {
  const format = useFormatter();
  return (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short", timeZone });
}
const versus = (m: { home: string; away: string }) => `${m.home} – ${m.away}`;

/** Where to find the link, and the field for it. */
export function AddMatchCalendar({
  busy,
  error,
  onShow,
}: {
  busy: boolean;
  error: unknown;
  onShow: (address: string) => void;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const [address, setAddress] = useState("");
  return (
    <View style={{ gap: theme.space(3) }}>
      {MATCH_SYSTEMS.map((system) => (
        <Section key={system.key} title={t("matchCalendar.guide", { name: system.name })}>
          {Array.from({ length: system.steps }, (_, i) => (
            <Row key={i} last={i === system.steps - 1}>
              <Body>
                {`${i + 1}. ${t(`matchCalendar.guides.${system.key}.${i + 1}` as MessageKey)}`}
              </Body>
            </Row>
          ))}
        </Section>
      ))}
      <FormError errors={formErrorsOf(error)} />
      <TextField
        label={t("matchCalendar.address")}
        name="address"
        value={address}
        onChange={setAddress}
        maxLength={MATCH_CALENDAR_LIMITS.address}
        hint={t("matchCalendar.addressHint")}
      />
      <Button
        label={t("matchCalendar.show")}
        busy={busy}
        disabled={!online || address.trim() === ""}
        onPress={() => onShow(address.trim())}
        testID="match-calendar-show"
      />
      <Muted>{t("matchCalendar.otherSystems")}</Muted>
    </View>
  );
}

/** What the calendar holds; nothing is stored until the button at the end. */
export function MatchCalendarPreviewView({
  preview,
  busy,
  error,
  onTeam,
  onConnect,
  onBack,
}: {
  preview: MatchCalendarPreview;
  busy: boolean;
  error: unknown;
  onTeam: (name: string) => void;
  onConnect: (body: { token: string; teamName: string; leaveOut: string[] }) => void;
  onBack: () => void;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const when = useTimes(preview.timeZone);
  const [out, setOut] = useState<ReadonlySet<string>>(new Set());
  const { teamName, matches, left, token } = preview;
  const take = (key: string, on: boolean) =>
    setOut((old) => new Set(on ? [...old].filter((k) => k !== key) : [...old, key]));
  return (
    <View style={{ gap: theme.space(3) }} testID="match-preview">
      <Body style={{ fontWeight: "600" }}>
        {t("matchCalendar.preview.title", { name: preview.name })}
      </Body>
      <Muted>{t("matchCalendar.preview.nothingYet")}</Muted>
      <FormError errors={formErrorsOf(error)} />
      {preview.teamNames.length > 0 ? (
        <Choice
          name="match-preview-team"
          label={t("matchCalendar.preview.team")}
          hint={t("matchCalendar.preview.teamHint")}
          value={teamName ?? ""}
          options={preview.teamNames.map((name) => ({ value: name, label: name }))}
          onChange={(name) => {
            if (online && !busy && name !== teamName) onTeam(name);
          }}
        />
      ) : null}
      {teamName ? (
        <Section title={t("matchCalendar.preview.matches", { count: matches.length })}>
          {matches.length > 0 ? <Muted>{t("matchCalendar.preview.leaveOutHint")}</Muted> : null}
          {matches.map((m, i) => (
            <Row key={m.key} last={i === matches.length - 1} testID="match-preview-match">
              <SwitchField
                label={versus(m)}
                name={`match-${i}`}
                value={!out.has(m.key)}
                onChange={(on) => take(m.key, on)}
              />
              <Muted>
                {[when(m.startsAt), t(enumKey("homeAway", m.homeAway)), m.locationName ?? m.place]
                  .filter(Boolean)
                  .join(" · ")}
              </Muted>
              {m.existing ? (
                <Muted>
                  {t("matchCalendar.preview.existing", {
                    title: m.existing.title,
                    when: when(m.existing.startsAt),
                  })}
                </Muted>
              ) : null}
            </Row>
          ))}
        </Section>
      ) : null}
      {left.length > 0 ? (
        <Section
          title={t("matchCalendar.preview.left", { count: left.length })}
          collapsible
          initiallyCollapsed
          testID="match-preview-left"
        >
          {MATCH_LEFT_REASONS.map((reason) => ({
            reason,
            entries: left.filter((l) => l.reason === reason),
          }))
            .filter(({ entries }) => entries.length > 0)
            .map(({ reason, entries }, i, all) => (
              <Row key={reason} last={i === all.length - 1}>
                <Body>{t(`matchCalendar.reasons.${reason}`)}</Body>
                {entries.slice(0, 20).map((e, n) => (
                  <Muted key={n}>{e.title ?? t("matchCalendar.preview.untitled")}</Muted>
                ))}
                {entries.length > 20 ? <Muted>…</Muted> : null}
              </Row>
            ))}
        </Section>
      ) : null}
      {teamName ? (
        <>
          <Muted>{t("matchCalendar.preview.told")}</Muted>
          <Button
            label={t("matchCalendar.preview.connect")}
            busy={busy}
            disabled={!online || matches.length === 0}
            onPress={() =>
              onConnect({
                token,
                teamName,
                leaveOut: matches.map((m) => m.key).filter((k) => out.has(k)),
              })
            }
            testID="match-preview-connect"
          />
        </>
      ) : null}
      <Button kind="secondary" label={t("matchCalendar.preview.back")} onPress={onBack} />
    </View>
  );
}

/** One of the team's links: what waits, what is coming, what is left out, and taking it away. */
export function MatchCalendarCard({
  calendar,
  timeZone,
  busy,
  onChange,
  onActivity,
}: {
  calendar: MatchCalendar;
  timeZone: string;
  busy: boolean;
  onChange: (change: MatchCalendarChange) => void;
  onActivity: (activityId: string) => void;
}) {
  const t = useTranslations("matchCalendar");
  const theme = useTheme();
  const online = useOnline();
  const when = useTimes(timeZone);
  const { entries, name, id: calendarId } = calendar;
  const asks = entries.filter((e) => e.missing || e.state === "waiting");
  const coming = entries.filter((e) => e.state === "linked" && !e.missing);
  const leftOut = entries.filter((e) => e.state === "left_out");
  const off = busy || !online;
  const match = (e: MatchCalendarEntry) => (
    <Match entry={e} name={name} when={when} onActivity={onActivity} />
  );
  const decide = (e: MatchCalendarEntry) => (
    <View style={{ gap: theme.space(2) }}>
      {optionsOf(e).map(({ decision, label }) => (
        <Button
          key={label}
          kind="secondary"
          label={t(`actions.${label}`)}
          accessibilityLabel={`${t(`actions.${label}`)}: ${versus(e)}`}
          disabled={off}
          onPress={() => onChange({ kind: "decide", calendarId, entryId: e.id, decision })}
          testID={`match-calendar-${decision.action}`}
        />
      ))}
    </View>
  );
  return (
    <View style={{ gap: theme.space(3) }} testID="match-calendar">
      <View>
        <Body style={{ fontWeight: "600" }}>{name}</Body>
        <Body>{t("calledThere", { team: calendar.teamName })}</Body>
        {calendar.failingSince ? (
          <Body>{t("failing", { when: when(calendar.failingSince) })}</Body>
        ) : calendar.checkedAt ? (
          <Muted>{t("checked", { when: when(calendar.checkedAt) })}</Muted>
        ) : null}
        {calendar.notUnderstood > 0 ? (
          <Muted>{t("notUnderstood", { count: calendar.notUnderstood })}</Muted>
        ) : null}
      </View>
      <Button
        kind="secondary"
        label={t("checkNow")}
        disabled={off}
        onPress={() => onChange({ kind: "check", calendarId })}
        testID="match-calendar-check"
      />
      {asks.length > 0 ? (
        <Section title={t("asks.title")}>
          {asks.map((e, i) => (
            <Row key={e.id} last={i === asks.length - 1} testID="match-calendar-ask">
              {match(e)}
              <Body>{askOf(t, e, name, when)}</Body>
              {decide(e)}
            </Row>
          ))}
        </Section>
      ) : null}
      {coming.length > 0 ? (
        <Section title={t("coming")}>
          {coming.map((e, i) => (
            <Row key={e.id} last={i === coming.length - 1} testID="match-calendar-match">
              {match(e)}
            </Row>
          ))}
        </Section>
      ) : null}
      {leftOut.length > 0 ? (
        <Section title={t("leftOut")} collapsible initiallyCollapsed>
          {leftOut.map((e, i) => (
            <Row key={e.id} last={i === leftOut.length - 1}>
              {match(e)}
              {decide(e)}
            </Row>
          ))}
        </Section>
      ) : null}
      <Section
        title={t("remove.title")}
        collapsible
        initiallyCollapsed
        testID="match-calendar-remove"
      >
        <Body>{t("remove.question")}</Body>
        {(["keep", "remove"] as const).map((matches) => (
          <View key={matches} style={{ gap: theme.space(1), paddingTop: theme.space(2) }}>
            <Button
              kind={matches === "remove" ? "danger" : "secondary"}
              label={t(`remove.${matches}`)}
              disabled={off}
              onPress={() => onChange({ kind: "remove", calendarId, matches })}
              testID={`match-calendar-remove-${matches}`}
            />
            <Muted>{t(`remove.${matches}Hint`)}</Muted>
          </View>
        ))}
      </Section>
    </View>
  );
}

function askOf(
  t: ReturnType<typeof useTranslations<"matchCalendar">>,
  e: MatchCalendarEntry,
  name: string,
  when: (iso: string) => string,
): string {
  if (e.missing) return t("asks.missing", { name });
  if (e.waitingFor === "begun") return t("asks.begun");
  return e.existing
    ? t("asks.same_day", { title: e.existing.title, when: when(e.existing.startsAt) })
    : t("asks.same_day_gone");
}

/** What a leader may say about a match, the likeliest first. */
type ActionLabel = "cancel" | "keep" | "link" | "addOther" | "add" | "leaveOut";
function optionsOf(
  e: MatchCalendarEntry,
): { decision: DecideMatchEntryInput; label: ActionLabel }[] {
  if (e.missing) {
    return [
      { decision: { action: "cancel" }, label: "cancel" },
      { decision: { action: "keep" }, label: "keep" },
    ];
  }
  const out =
    e.state === "waiting"
      ? [{ decision: { action: "leave_out" } as const, label: "leaveOut" as const }]
      : [];
  return e.existing
    ? [
        { decision: { action: "link", activityId: e.existing.id }, label: "link" },
        { decision: { action: "add" }, label: "addOther" },
        ...out,
      ]
    : [{ decision: { action: "add" }, label: "add" }, ...out];
}

function Match({
  entry: e,
  name,
  when,
  onActivity,
}: {
  entry: MatchCalendarEntry;
  name: string;
  when: (iso: string) => string;
  onActivity: (activityId: string) => void;
}) {
  const t = useTranslations("matchCalendar");
  const { activityId } = e;
  const from = e.moved?.fromStartsAt ? when(e.moved.fromStartsAt) : null;
  const place = e.moved?.fromPlace ?? null;
  return (
    <View>
      {activityId ? (
        <LinkButton label={versus(e)} onPress={() => onActivity(activityId)} />
      ) : (
        <Body>{versus(e)}</Body>
      )}
      <Body>{[when(e.startsAt), e.place].filter(Boolean).join(" · ")}</Body>
      {from || place ? (
        <Muted>
          {from && place
            ? t("moves.both", { from, place })
            : from
              ? t("moves.time", { from })
              : t("moves.place", { place: place! })}
        </Muted>
      ) : null}
      <MatchPageLink link={e.link} name={name} />
    </View>
  );
}

/** The match's page in the federation's system, in the phone's browser. */
export function MatchPageLink({ link, name }: { link: string | null; name: string }) {
  const t = useTranslations("matchCalendar");
  if (!link) return null;
  return (
    <LinkButton
      label={t("pageThere", { name })}
      onPress={() => void Linking.openURL(link)}
      testID="match-page-link"
    />
  );
}

/** Above the form of a match whose time and place come from its calendar: what they are, and why. */
export function DecidedElsewhere({
  activity,
}: {
  activity: Pick<
    ActivityDetail,
    | "matchCalendar"
    | "startsAt"
    | "timeZone"
    | "opponent"
    | "homeAway"
    | "location"
    | "locationText"
  >;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const when = useTimes(activity.timeZone);
  const link = activity.matchCalendar;
  if (!link) return null;
  const place = link.place ? (activity.location?.name ?? activity.locationText) : null;
  const opponent = activity.opponent
    ? activity.opponent +
      (activity.homeAway ? ` (${t(enumKey("homeAway", activity.homeAway))})` : "")
    : null;
  return (
    <View style={{ gap: theme.space(1) }} testID="match-decided">
      <Body style={{ fontWeight: "600" }}>
        {[when(activity.startsAt), opponent, place].filter(Boolean).join(" · ")}
      </Body>
      <Body>
        {`${t(link.place ? "matchCalendar.activity.fromPlace" : "matchCalendar.activity.from", { name: link.name })} ${t("matchCalendar.activity.rest")}`}
      </Body>
      <MatchPageLink link={link.link} name={link.name} />
    </View>
  );
}

/** Below the form: the team decides everything about the match itself again. */
export function UnlinkMatch({
  link,
  onDone,
}: {
  link: NonNullable<ActivityDetail["matchCalendar"]>;
  onDone: () => void;
}) {
  const { entry } = link;
  return entry ? <Unlink entry={entry} name={link.name} onDone={onDone} /> : null;
}

function Unlink({
  entry,
  name,
  onDone,
}: {
  entry: { groupId: string; calendarId: string; entryId: string };
  name: string;
  onDone: () => void;
}) {
  const t = useTranslations("matchCalendar.activity");
  const theme = useTheme();
  const online = useOnline();
  const change = useChangeMatchCalendar(entry.groupId);
  return (
    <View style={{ gap: theme.space(1) }}>
      <FormError errors={formErrorsOf(change.error)} />
      <Button
        kind="secondary"
        label={t("unlink")}
        busy={change.isPending}
        disabled={!online}
        onPress={() =>
          change.mutate(
            {
              kind: "decide",
              calendarId: entry.calendarId,
              entryId: entry.entryId,
              decision: { action: "leave_out" },
            },
            { onSuccess: onDone },
          )
        }
        testID="match-unlink"
      />
      <Muted>{t("unlinkHint", { name })}</Muted>
    </View>
  );
}
