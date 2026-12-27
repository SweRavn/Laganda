// SPDX-License-Identifier: AGPL-3.0-only
// What an activity profile (P3.23, ADR 0073) is called, for the web and the
// app: the shipped profiles' texts by their keys, a club's own as written.
// A key this client does not know yet is shown with the text it came with.

import {
  assignmentField,
  isForMeetings,
  isOwnProfileKey,
  type OwnProfileContent,
  type ProfileField,
  type ProfileFieldValue,
  type ProfileKind,
  type ProfileWords,
  shows,
} from "@laganda/shared";

import { enumKey, type MessageKey } from "./messages.ts";

type Translate = (key: MessageKey) => string;
type ProfileNamespace = Parameters<typeof enumKey>[0];

const shipped = (
  t: Translate,
  namespace: ProfileNamespace,
  key: string | null,
  fallback: string,
) => {
  const message = key === null || isOwnProfileKey(key) ? "common.other" : enumKey(namespace, key);
  return message === "common.other" ? fallback : t(message);
};

export const profileName = (t: Translate, profile: { key: string | null; name: string }): string =>
  shipped(t, "profiles.names", profile.key, profile.name);

/** What an activity is: one of a profile's kinds, what "Other" was called, or its kind. */
export function activityKindName(
  t: Translate,
  activity: {
    kind: string;
    kindLabel?: string | null | undefined;
    profileKind?: string | null | undefined;
  },
): string {
  const plain = activity.kindLabel ?? t(enumKey("activityKinds", activity.kind));
  return shipped(t, "profiles.kinds", activity.profileKind ?? null, plain);
}

export const profileKindName = (t: Translate, kind: Pick<ProfileKind, "key" | "name">): string =>
  shipped(t, "profiles.kinds", kind.key, kind.name);

/** What a member, a leader or a part is called there; null: the common word. */
export function profileWord(
  t: Translate,
  words: ProfileWords | undefined,
  which: keyof ProfileWords,
): { one: string; many: string } | null {
  const word = words?.[which];
  if (!word) return null;
  return {
    one: shipped(t, "profiles.wordOne", word.key, word.one),
    many: shipped(t, "profiles.wordMany", word.key, word.many),
  };
}

export const profileFieldName = (t: Translate, field: Pick<ProfileField, "key" | "name">): string =>
  shipped(t, "profiles.fields", field.key, field.name);
export const profileChoiceName = (t: Translate, choice: { key: string; name: string }): string =>
  shipped(t, "profiles.choices", choice.key, choice.name);

/** A detail as text; dates as the caller writes them. */
export function fieldValueText(
  t: Translate,
  field: ProfileField,
  value: ProfileFieldValue,
  dateText: (date: string) => string,
): string {
  if (typeof value === "boolean") return t(value ? "common.yes" : "common.no");
  if (field.type === "date") return dateText(String(value));
  const choice = field.choices.find((c) => c.key === value);
  return choice ? profileChoiceName(t, choice) : String(value);
}

/**
 * A profile's texts and choices as the beginning of a club's own: written in
 * the reader's language, with keys of its own.
 */
export function copiedProfile(
  t: Translate,
  profile: { key: string | null; content: OwnProfileContent },
): OwnProfileContent {
  const { content } = profile;
  const own = (key: string) => (isOwnProfileKey(key) ? key : `own_${key}`.slice(0, 40));
  const word = (which: keyof ProfileWords) => {
    const texts = profileWord(t, content.words, which);
    return texts && { key: null, ...texts };
  };
  const name = profileName(t, { key: profile.key, name: content.name });
  return {
    ...content,
    name,
    sport: content.sport === null ? null : name,
    words: { member: word("member"), leader: word("leader"), part: word("part") },
    kinds: content.kinds.map((k) => ({ ...k, key: own(k.key), name: profileKindName(t, k) })),
    fields: content.fields.map((f) => ({
      ...f,
      key: own(f.key),
      name: profileFieldName(t, f),
      choices: f.choices.map((c) => ({ key: own(c.key), name: profileChoiceName(t, c) })),
    })),
  };
}

export interface GroupTexts {
  /** The tab with the calendar. */
  activities: MessageKey;
  next: MessageKey;
  newOne: MessageKey;
  newSeries: MessageKey;
  seriesIntro: MessageKey;
  documents: MessageKey;
  documentsIntro: MessageKey;
  /** Who is called up, counted. */
  calledUp: MessageKey;
  cashDesk: MessageKey;
  noCashDesk: MessageKey;
  newCashDesk: MessageKey;
  heldHelp: MessageKey;
  contributionsIntro: MessageKey;
  budgetDrafts: MessageKey;
  budgetDraftsHelp: MessageKey;
  budgetLines: MessageKey;
}
const TEAM = {
  calledUp: "callUp.count",
  cashDesk: "cashDesks.groupTitle",
  noCashDesk: "cashDesks.noDesk",
  newCashDesk: "cashDesks.create.title",
  heldHelp: "cashDesks.heldHelp",
  contributionsIntro: "cashDesks.contributions.intro",
  budgetDrafts: "budgets.drafts",
  budgetDraftsHelp: "budgets.draftsHelp",
  budgetLines: "budgets.app.lines",
} as const satisfies Partial<GroupTexts>;
/** The same without a team, its players and their families. */
const ANY_GROUP = {
  calledUp: "callUp.countPeople",
  cashDesk: "cashDesks.anyGroup.title",
  noCashDesk: "cashDesks.anyGroup.noDesk",
  newCashDesk: "cashDesks.anyGroup.create",
  heldHelp: "cashDesks.anyGroup.heldHelp",
  contributionsIntro: "cashDesks.anyGroup.contributionsIntro",
  budgetDrafts: "budgets.anyGroup.drafts",
  budgetDraftsHelp: "budgets.anyGroup.draftsHelp",
  budgetLines: "budgets.anyGroup.lines",
} as const satisfies Partial<GroupTexts>;
const PRACTICES: GroupTexts = {
  ...TEAM,
  activities: "group.tabs.activities",
  next: "group.next",
  newOne: "activities.newTitle",
  newSeries: "series.newTitle",
  seriesIntro: "series.intro",
  documents: "documents.groupTitle",
  documentsIntro: "documents.groupIntro",
};
const ANYTHING: GroupTexts = {
  ...PRACTICES,
  ...ANY_GROUP,
  newSeries: "series.newOther",
  seriesIntro: "series.introAny",
};
const MEETINGS: GroupTexts = {
  ...ANYTHING,
  activities: "group.tabs.meetings",
  next: "group.nextMeetings",
  newOne: "activities.newMeeting",
  newSeries: "series.newMeetings",
  documents: "group.tabs.documents",
  documentsIntro: "documents.minutesIntro",
};

/** What things are called in a group (ADR 0093): a board has meetings, a team trains and has players. */
export const groupTexts = (profile: Parameters<typeof isForMeetings>[0]): GroupTexts =>
  isForMeetings(profile) ? MEETINGS : shows(profile, "training") ? PRACTICES : ANYTHING;

type GroupWords = { words?: ProfileWords | undefined; shows?: readonly string[] | undefined };

/** What a club calls a role, per language (the API's `roleNames`); null: the built-in name. */
type RoleTexts =
  { sv?: string | undefined; en?: string | undefined; nb?: string | undefined } | null | undefined;

/**
 * The club's own name of a role in the reader's language, else in the club's
 * (Swedish or Norwegian: an own role is always named in it), else in English.
 */
export const ownRoleName = (locale: string, names: RoleTexts): string | null =>
  names?.[locale as "sv" | "en" | "nb"] ?? names?.sv ?? names?.nb ?? names?.en ?? null;

/** A role in the club as it is shown: by the club's own name, else the built-in one. */
export const clubRoleName = (
  t: Translate,
  locale: string,
  role: string,
  names: RoleTexts,
): string => ownRoleName(locale, names) ?? t(enumKey("roles", role));

/** A role in a group: the club's own name; else, where there are no coaches, by the profile's words ("Ledamot", "Ansvarig"). */
export function groupFunctionName(
  t: Translate,
  profile: GroupWords | null | undefined,
  fn: string,
  own?: string | null,
): string {
  if (own) return own;
  const which = fn === "member" ? "member" : fn === "other_leader" ? "leader" : null;
  const word = which && !shows(profile, "coaching") ? profileWord(t, profile?.words, which) : null;
  return word?.one ?? t(enumKey("functions", fn));
}

/** What a member is in a board or committee ("Kassör"); null: nothing said, or no such group. */
export function assignmentName(
  t: Translate,
  profile: Parameters<typeof assignmentField>[0],
  values: Readonly<Record<string, unknown>> | undefined,
): string | null {
  const field = assignmentField(profile);
  const choice = field?.choices.find((c) => c.key === values?.[field.key]);
  return choice ? profileChoiceName(t, choice) : null;
}

type NamedForm = { key: string | null; name: string; series?: string | null | undefined };

/** A form of play: a shipped one by its key, a club's own as written. */
export function matchFormName(t: Translate, form: Pick<NamedForm, "key" | "name">): string {
  const key = form.key ? enumKey("matches.formats", form.key) : "common.other";
  return key === "common.other" ? form.name : t(key);
}

/**
 * What a form is called among the sport's others: six against six has the
 * sport's own name, so it says its series ("Volleyboll 6 mot 6").
 */
export function matchFormChoiceName(
  t: Translate,
  form: NamedForm,
  profile: { key: string | null; name: string },
): string {
  const name = matchFormName(t, form);
  const series = form.series ? enumKey("matches.series", form.series) : "common.other";
  return name === profileName(t, profile) && series !== "common.other" ? t(series) : name;
}

/** What a group does, in one line: "Volleyboll, 4 mot 4 nivå 6", "Fotboll 7 mot 7". */
export function activityName(
  t: Translate,
  profile: { key: string | null; name: string },
  forms: readonly NamedForm[],
): string {
  const sport = profileName(t, profile);
  const names = forms.map((f) => matchFormChoiceName(t, f, profile));
  return [...(names[0]?.startsWith(sport) ? [] : [sport]), ...names].join(", ");
}
