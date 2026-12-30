// SPDX-License-Identifier: AGPL-3.0-only
// The activity form (P2.7g) for a new activity of a group and for changing
// one: kind, the title that follows the kind until one is written (P2.7e),
// date and times with the phone's pickers in the club's time zone, place,
// meeting, match details, answers, transport and the way home, notes, and
// for a new one the call-up list (the players ticked, the guests not, and
// others of the club found by name, ADR 0101). Needs a connection: offline, the button says so. The API's field
// errors are shown next to their fields.

import { enumKey, type GroupTexts, groupTexts, profileKindName } from "@laganda/i18n";
import {
  defaultResponseMode,
  offeredKinds,
  type PersonSummary,
  type ProfileField,
  type ProfileKind,
  type SectionReach,
} from "@laganda/shared";
import { type ReactNode, useState } from "react";
import { Pressable, View } from "react-native";
import { useTranslations } from "use-intl";

import { type Location, useCallablePeople } from "../api/queries.ts";
import { useTheme } from "../theme.ts";
import {
  activityBody,
  type ActivityValues,
  type ChosenCallUp,
  chosenCallUp,
  errorsByField,
  followTitle,
  HOME_AWAY_VALUES,
  type Kind,
  KINDS,
  kindTitle,
  type OwnKind,
  REQUEST_KINDS,
  RESPONSE_MODE_VALUES,
  sectionChoice,
  TRANSPORT_VALUES,
} from "./activity-logic.ts";
import { CallUpModeChoice } from "./call-up-mode.tsx";
import {
  Choice,
  DateTimeField,
  FormError,
  type FormErrors,
  formErrorsOf,
  SwitchField,
  TextField,
  useOnline,
} from "./form.tsx";
import { PersonName } from "./person-name.tsx";
import { chosenPlace, PlaceCheck, placeOf, usePlaceOptions } from "./place-check.tsx";
import { DetailInputs, detailPatch, type DetailTexts } from "./profile-details.tsx";
import { Text } from "./text.tsx";
import { Button, Heading, Muted, Section } from "./ui.tsx";

export function useKindTitles(): Record<Kind, string> {
  const t = useTranslations();
  return Object.fromEntries(KINDS.map((k) => [k, t(enumKey("activityKinds", k))])) as Record<
    Kind,
    string
  >;
}

/** The kinds of a group's activity profile (P3.23), named. */
export function useOwnKinds(kinds: readonly ProfileKind[] = []) {
  const t = useTranslations();
  return kinds.map((k) => ({ key: k.key, name: profileKindName(t, k), base: k.base }));
}

export function ActivityForm({
  clubId,
  activityId,
  initial,
  timeZone,
  locations,
  players,
  guests = [],
  groupId,
  section,
  submitLabel,
  busy,
  error,
  onSubmit,
  edit,
  decided,
  profile,
  details = {},
}: {
  clubId: string;
  /** The activity that is changed: what it has booked is not in its way. */
  activityId?: string;
  initial: ActivityValues;
  timeZone: string;
  locations: readonly Location[];
  /** The group's players for the call-up list (new activities only). */
  players?: readonly PersonSummary[];
  /** The group's guests: called up only when ticked. */
  guests?: readonly PersonSummary[];
  /** The group whose leader looks for others of the club to call up. */
  groupId?: string;
  /** A section's new activity (ADR 0101): whom it is for, instead of the call-up list. */
  section?: SectionGroups;
  submitLabel: string;
  busy: boolean;
  /** The failed request's error, if any. */
  error: unknown;
  onSubmit: (body: Record<string, unknown>, callUp: ChosenCallUp) => void;
  /** Changing an activity: empty fields clear, no "all day" (as the API). */
  edit?: boolean;
  /**
   * A match whose time and opponent, and perhaps place, its calendar decides
   * (P3.43): those fields are not here. A part of the place still is.
   */
  decided?: { place: boolean } | undefined;
  /** The group's activity profile (P3.23): its own kinds and details. */
  profile?:
    | {
        kinds: readonly ProfileKind[];
        fields: readonly ProfileField[];
        shows?: readonly string[] | undefined;
      }
    | undefined;
  /** The details filled in before. */
  details?: DetailTexts;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const titles = useKindTitles();
  const [v, setV] = useState<ActivityValues>(initial);
  const [typed, setTyped] = useState<DetailTexts>(details);
  const [local, setLocal] = useState<Record<string, string>>({});
  const [ticked, setTicked] = useState<ReadonlySet<string>>(
    () => new Set((players ?? []).map((p) => p.id)),
  );
  const [follows, setFollows] = useState(true);
  const [reach, setReach] = useState<SectionReach>("all");
  const [reached, setReached] = useState<ReadonlySet<string>>(new Set());
  const remote = formErrorsOf(error);
  const errors: FormErrors = {
    form: remote.form,
    fields: errorsByField({ ...remote.fields, ...local }),
  };
  const { bookable, options: places } = usePlaceOptions(clubId, locations);
  const e = (name: keyof ActivityValues) => errors.fields[name];
  const set = <K extends keyof ActivityValues>(name: K, value: ActivityValues[K]) =>
    setV((old) => ({ ...old, [name]: value }));
  const setKind = (kind: Kind, kindLabel = v.kindLabel, own: OwnKind | null = null) =>
    setV((old) => ({
      ...old,
      own,
      kind,
      kindLabel,
      title: followTitle(
        old.title,
        kindTitle(old.kind, old.kindLabel, titles, old.own),
        kindTitle(kind, kindLabel, titles, own),
        titles,
      ),
      // Answers follow the kind of a new activity until one chooses.
      ...(!edit && old.responseMode === defaultResponseMode(old.kind)
        ? { responseMode: defaultResponseMode(kind) }
        : {}),
    }));

  const submit = () => {
    const result = activityBody(v, timeZone, titles, edit === true, bookable, initial);
    const more = detailPatch(profile?.fields ?? [], "activity", typed, edit === true);
    const audience = section ? sectionChoice(reach, reached) : {};
    if ("fields" in result || "fields" in more || audience === null) {
      setLocal({
        ...(audience === null ? { groupIds: t("joinErrors.section_groups_required") } : {}),
        ...("fields" in result ? result.fields : {}),
        ...("fields" in more ? more.fields : {}),
      });
      return;
    }
    setLocal({});
    onSubmit(
      {
        ...result.body,
        ...audience,
        ...(Object.keys(more.patch).length > 0 ? { fields: more.patch } : {}),
      },
      chosenCallUp(
        (players ?? []).map((p) => p.id),
        ticked,
        follows,
      ),
    );
  };

  // The usual kinds that suit the group, then the profile's own; "Other" last.
  // One it no longer has stays while the activity has it.
  const own = useOwnKinds(profile?.kinds);
  if (initial.own && !own.some((k) => k.key === initial.own?.key)) {
    own.push({ ...initial.own, base: initial.kind });
  }
  const offered = offeredKinds(profile);
  const kinds = [
    ...KINDS.filter(
      (k) => k !== "other" && (offered.includes(k) || (k === initial.kind && !initial.own)),
    ).map((k) => ({ value: k, label: titles[k] })),
    ...own.map((k) => ({ value: `profile.${k.key}`, label: k.name })),
    { value: "other", label: titles.other },
  ];
  const chooseKind = (value: string) => {
    const chosen = own.find((k) => value === `profile.${k.key}`);
    if (chosen) setKind(chosen.base, "", { key: chosen.key, name: chosen.name });
    else setKind(KINDS.find((k) => k === value) ?? "other");
  };

  // A place that is decided elsewhere: only which part of it.
  const placeChoices = decided?.place
    ? places.filter((p) => initial.locationId && placeOf(p.value).locationId === initial.locationId)
    : [...places, { value: "", label: t("activities.otherPlace") }];

  return (
    <View style={{ gap: theme.space(3) }} testID="activity-form">
      {decided ? null : (
        <Choice
          label={t("activities.kind")}
          name="activity-kind"
          value={v.own ? `profile.${v.own.key}` : v.kind}
          onChange={chooseKind}
          options={kinds}
          error={e("kind")}
        />
      )}
      {v.kind === "other" && !v.own ? (
        <TextField
          label={t("activities.kindLabel")}
          name="kindLabel"
          value={v.kindLabel}
          onChange={(label) => setKind("other", label)}
          maxLength={60}
          error={e("kindLabel")}
        />
      ) : null}
      <TextField
        label={t("activities.titleField")}
        name="title"
        value={v.title}
        onChange={(title) => set("title", title)}
        maxLength={120}
        error={e("title")}
      />
      {decided ? null : (
        <DateTimeField
          label={t("activities.date")}
          mode="date"
          name="date"
          value={v.date}
          onChange={(date) => set("date", date)}
          error={e("date")}
          hint={t("activities.timeZoneHint", { zone: timeZone })}
        />
      )}
      {edit ? null : (
        <SwitchField
          label={t("activities.allDay")}
          name="activity-allDay"
          value={v.allDay}
          onChange={(allDay) => set("allDay", allDay)}
        />
      )}
      {v.allDay || decided ? null : (
        <View style={{ flexDirection: "row", gap: theme.space(3) }}>
          <View style={{ flex: 1 }}>
            <DateTimeField
              label={t("activities.startTime")}
              mode="time"
              name="startTime"
              date={v.date}
              value={v.startTime}
              onChange={(time) => set("startTime", time)}
              error={e("startTime")}
            />
          </View>
          <View style={{ flex: 1 }}>
            <DateTimeField
              label={t("activities.endTime")}
              mode="time"
              name="endTime"
              date={v.date}
              value={v.endTime}
              onChange={(time) => set("endTime", time)}
              error={e("endTime")}
            />
          </View>
        </View>
      )}
      {decided?.place && placeChoices.length < 2 ? null : (
        <Choice
          label={t("activities.location")}
          name="activity-location"
          value={chosenPlace(places, v)}
          onChange={(value) => setV((old) => ({ ...old, ...placeOf(value) }))}
          options={placeChoices}
          error={e("locationId")}
        />
      )}
      {v.locationId === "" && !decided?.place ? (
        <TextField
          label={t("activities.locationText")}
          name="locationText"
          value={v.locationText}
          onChange={(text) => set("locationText", text)}
          maxLength={200}
          error={e("locationText")}
        />
      ) : null}
      {v.allDay ? null : (
        <PlaceCheck
          clubId={clubId}
          places={bookable}
          values={v}
          timeZone={timeZone}
          {...(activityId ? { activityId } : {})}
          onChoose={(chosen) => setV((old) => ({ ...old, ...chosen }))}
        />
      )}
      {v.allDay ? null : (
        <DateTimeField
          label={t("activities.meetTime")}
          mode="time"
          name="meetTime"
          date={v.date}
          optional
          value={v.meetTime}
          onChange={(time) => set("meetTime", time)}
          error={e("meetTime")}
        />
      )}
      <TextField
        label={t("activities.meetPlace")}
        name="meetPlace"
        value={v.meetPlace}
        onChange={(text) => set("meetPlace", text)}
        maxLength={200}
        error={e("meetPlace")}
      />
      {v.kind === "match" ? (
        <>
          {decided ? null : (
            <>
              <TextField
                label={t("activities.opponent")}
                name="opponent"
                value={v.opponent}
                onChange={(text) => set("opponent", text)}
                maxLength={120}
                error={e("opponent")}
              />
              <Choice
                label={t("activities.homeAway")}
                name="activity-homeAway"
                value={v.homeAway}
                onChange={(value) => set("homeAway", value)}
                options={[
                  { value: "" as const, label: t("activities.notGiven") },
                  ...HOME_AWAY_VALUES.map((h) => ({ value: h, label: t(enumKey("homeAway", h)) })),
                ]}
                error={e("homeAway")}
              />
            </>
          )}
          <TextField
            label={t("activities.competition")}
            name="competition"
            value={v.competition}
            onChange={(text) => set("competition", text)}
            maxLength={120}
            error={e("competition")}
          />
        </>
      ) : null}
      <DetailInputs
        fields={profile?.fields ?? []}
        on="activity"
        texts={typed}
        errors={errors.fields}
        onChange={(field, text) => setTyped((old) => ({ ...old, [field.key]: text }))}
      />
      <Choice
        label={t("responses.mode")}
        name="activity-responseMode"
        value={v.responseMode}
        onChange={(mode) => set("responseMode", mode)}
        options={RESPONSE_MODE_VALUES.map((m) => ({
          value: m,
          label: t(enumKey("responseModes", m)),
        }))}
        error={e("responseMode")}
      />
      {v.responseMode === "none" ? null : (
        <View style={{ flexDirection: "row", gap: theme.space(3) }}>
          <View style={{ flex: 1 }}>
            <DateTimeField
              label={`${t("mobile.respondBy")}: ${t("responses.respondByDate")}`}
              mode="date"
              name="respondByDate"
              optional
              value={v.respondByDate}
              onChange={(date) => set("respondByDate", date)}
              error={e("respondByDate")}
              hint={t("responses.respondByDateHint")}
            />
          </View>
          <View style={{ flex: 1 }}>
            <DateTimeField
              label={t("responses.respondByTime")}
              mode="time"
              name="respondByTime"
              optional
              date={v.respondByDate}
              value={v.respondByTime}
              onChange={(time) => set("respondByTime", time)}
            />
          </View>
        </View>
      )}
      <Choice
        label={t("invitees.goesOut")}
        name="activity-requestKind"
        value={v.requestKind}
        onChange={(kind) => set("requestKind", kind)}
        options={REQUEST_KINDS.map((k) => ({
          value: k,
          label: t(
            k === "none"
              ? "invitees.leadNone"
              : k === "days"
                ? "invitees.leadDays"
                : "invitees.leadHours",
          ),
        }))}
        error={e("requestKind")}
      />
      {v.requestKind === "days" ? (
        <View style={{ flexDirection: "row", gap: theme.space(3) }}>
          <View style={{ flex: 1 }}>
            <TextField
              label={t("invitees.leadDaysField")}
              name="requestDays"
              keyboardType="number-pad"
              value={v.requestDays}
              onChange={(text) => set("requestDays", text.replace(/[^0-9]/g, ""))}
              maxLength={2}
              error={e("requestDays")}
            />
          </View>
          <View style={{ flex: 1 }}>
            <DateTimeField
              label={t("invitees.leadTimeField")}
              mode="time"
              name="requestTime"
              date={v.date}
              value={v.requestTime}
              onChange={(time) => set("requestTime", time)}
            />
          </View>
        </View>
      ) : null}
      {v.requestKind === "hours" ? (
        <TextField
          label={t("invitees.leadHoursField")}
          name="requestHours"
          keyboardType="number-pad"
          value={v.requestHours}
          onChange={(text) => set("requestHours", text.replace(/[^0-9]/g, ""))}
          maxLength={2}
          error={e("requestHours")}
        />
      ) : null}
      <Choice
        label={t("carpool.transportMode")}
        name="activity-transportMode"
        value={v.transportMode}
        onChange={(mode) => set("transportMode", mode)}
        options={[
          { value: "" as const, label: t("activities.notGiven") },
          ...TRANSPORT_VALUES.map((m) => ({
            value: m,
            label: t(enumKey("carpool.transportModes", m)),
          })),
        ]}
        hint={t("carpool.transportModeHint")}
        error={e("transportMode")}
      />
      {v.transportMode === "shared" ? null : (
        <TextField
          label={t("carpool.returnMinutes")}
          name="carpoolReturnMinutes"
          keyboardType="number-pad"
          value={v.carpoolReturnMinutes}
          onChange={(text) => set("carpoolReturnMinutes", text.replace(/[^0-9]/g, ""))}
          maxLength={3}
          hint={t("carpool.returnMinutesHint")}
          error={e("carpoolReturnMinutes")}
        />
      )}
      <TextField
        label={t("activities.notes")}
        name="notes"
        multiline
        value={v.notes}
        onChange={(text) => set("notes", text)}
        maxLength={2000}
        error={e("notes")}
      />
      <TextField
        label={t("activities.leaderNotes")}
        name="leaderNotes"
        multiline
        value={v.leaderNotes}
        onChange={(text) => set("leaderNotes", text)}
        maxLength={2000}
        hint={t("activities.leaderNotesHint")}
        error={e("leaderNotes")}
      />
      {section ? (
        <SectionAudience
          section={section}
          reach={reach}
          onReach={setReach}
          chosen={reached}
          onToggle={(id) => setReached(toggled(id))}
          error={errors.fields.groupIds}
        />
      ) : null}
      {players && groupId ? (
        <CallUpList
          groupId={groupId}
          players={players}
          guests={guests}
          follows={follows}
          onFollows={setFollows}
          count={groupTexts(profile).calledUp}
          ticked={ticked}
          onToggle={(id) => setTicked(toggled(id))}
        />
      ) : null}
      <FormError errors={errors} />
      {online ? null : <Muted testID="needs-connection">{t("mobile.needsConnection")}</Muted>}
      <Button
        label={submitLabel}
        busy={busy}
        disabled={!online}
        onPress={submit}
        testID="activity-submit"
      />
    </View>
  );
}

/** The set with somebody or a group added, or taken away. */
const toggled = (id: string) => (old: ReadonlySet<string>) => {
  const next = new Set(old);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
};

export interface SectionGroups {
  name: string;
  /** Those below it, each after the one above, from depth 1. */
  groups: readonly { id: string; name: string; depth: number }[];
}

/** Whom a section's activity is for (ADR 0101 decision 7). */
function SectionAudience({
  section,
  reach,
  onReach,
  chosen,
  onToggle,
  error,
}: {
  section: SectionGroups;
  reach: SectionReach;
  onReach: (reach: SectionReach) => void;
  chosen: ReadonlySet<string>;
  onToggle: (id: string) => void;
  error?: string | undefined;
}) {
  const t = useTranslations();
  const theme = useTheme();
  return (
    <View style={{ gap: theme.space(2) }} testID="section-audience">
      <Choice
        label={t("sectionActivity.legend")}
        name="section-reach"
        value={reach}
        onChange={onReach}
        options={[
          { value: "all", label: t("sectionActivity.all", { section: section.name }) },
          ...(section.groups.length > 0
            ? [{ value: "chosen" as const, label: t("sectionActivity.chosen") }]
            : []),
          { value: "own", label: t("sectionActivity.own", { section: section.name }) },
        ]}
        hint={
          reach === "all"
            ? t("sectionActivity.allHint")
            : reach === "own"
              ? t("sectionActivity.ownHint")
              : undefined
        }
        error={error}
      />
      {reach === "chosen"
        ? section.groups.map((g) => (
            <View key={g.id} style={{ paddingLeft: theme.space(4) * (g.depth - 1) }}>
              <TickRow
                on={chosen.has(g.id)}
                onToggle={() => onToggle(g.id)}
                testID={`section-group-${g.id}`}
              >
                <Text style={{ flexShrink: 1 }}>{g.name}</Text>
              </TickRow>
            </View>
          ))
        : null}
      <Muted>{t("sectionActivity.callUp")}</Muted>
    </View>
  );
}

/**
 * Who is called up (P2.7e, ADR 0101): the players, all ticked; the group's
 * guests under their own heading, not ticked; others of the club, by name;
 * and whether those who join the group later are called up too.
 */
function CallUpList({
  groupId,
  players,
  guests,
  count,
  ticked,
  onToggle,
  follows,
  onFollows,
}: {
  groupId: string;
  players: readonly PersonSummary[];
  guests: readonly PersonSummary[];
  count: GroupTexts["calledUp"];
  ticked: ReadonlySet<string>;
  onToggle: (id: string) => void;
  follows: boolean;
  onFollows: (follows: boolean) => void;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const [q, setQ] = useState("");
  // Found before and ticked: they stay in the list when something else is looked for.
  const [others, setOthers] = useState<readonly PersonSummary[]>([]);
  const found = useCallablePeople(groupId, q.trim());
  const chosen = others.filter((p) => ticked.has(p.id));
  const matches = (found.data ?? []).filter((o) => !chosen.some((p) => p.id === o.person.id));
  return (
    <Section title={`${t("callUp.title")} · ${t(count, { count: ticked.size })}`}>
      <Muted style={{ paddingTop: theme.space(2) }}>{t("callUp.hint")}</Muted>
      {players.map((p) => (
        <Tick key={p.id} person={p} on={ticked.has(p.id)} onToggle={() => onToggle(p.id)} />
      ))}
      {guests.length > 0 ? (
        <View testID="call-up-guests">
          <Heading level={2}>{t("callUp.guests")}</Heading>
          <Muted>{t("callUp.guestsHint")}</Muted>
          {guests.map((p) => (
            <Tick key={p.id} person={p} on={ticked.has(p.id)} onToggle={() => onToggle(p.id)} />
          ))}
        </View>
      ) : null}
      <TextField
        label={t("callUp.others")}
        name="call-up-search"
        value={q}
        onChange={setQ}
        maxLength={60}
        hint={t("callUp.othersHint")}
      />
      {chosen.map((p) => (
        <Tick key={p.id} person={p} on onToggle={() => onToggle(p.id)} />
      ))}
      {matches.map((o) => (
        <Tick
          key={o.person.id}
          person={o.person}
          on={false}
          about={o.groups.map((g) => g.name).join(", ")}
          onToggle={() => {
            setOthers((old) => [...old.filter((p) => p.id !== o.person.id), o.person]);
            onToggle(o.person.id);
          }}
        />
      ))}
      {q.trim() && found.data && matches.length === 0 ? (
        <Muted>{t("invitees.noneFound")}</Muted>
      ) : null}
      <CallUpModeChoice follows={follows} onChange={onFollows} />
    </Section>
  );
}

function Tick({
  person,
  on,
  about,
  onToggle,
}: {
  person: PersonSummary;
  on: boolean;
  about?: string;
  onToggle: () => void;
}) {
  return (
    <TickRow on={on} onToggle={onToggle} testID={`call-up-${person.id}`}>
      <PersonName person={person} />
      {about ? <Muted style={{ flexShrink: 1 }}>{about}</Muted> : null}
    </TickRow>
  );
}

function TickRow({
  on,
  onToggle,
  testID,
  children,
}: {
  on: boolean;
  onToggle: () => void;
  testID: string;
  children: ReactNode;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={onToggle}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      testID={testID}
      style={{
        minHeight: theme.touch,
        flexDirection: "row",
        alignItems: "center",
        gap: theme.space(3),
      }}
    >
      <Text
        style={{
          width: 24,
          textAlign: "center",
          fontSize: theme.type.h2,
          color: on ? theme.colors.accent : theme.colors.muted,
        }}
      >
        {on ? "☑" : "☐"}
      </Text>
      {children}
    </Pressable>
  );
}
