// SPDX-License-Identifier: AGPL-3.0-only
// What a group shows (ADR 0093): a closed list of functions beside the tools
// (tools.ts). A queue, sizes and birth years suit a team, not a board. The
// profile's family says which are shown from the beginning, and a club turns
// each on and off per profile, as it does with the tools. This decides what
// is shown, never who may do it: permissions do.

import type { ActivityKind } from "../domain/activities.ts";
import type { GroupFunction } from "../domain/core.ts";
import { ACTIVITY_TOOL_KEYS, ACTIVITY_TOOLS, type ActivityToolKey } from "./tools.ts";

interface ShownFunction {
  /** The families of profiles that show it until the club says otherwise. */
  families: readonly string[];
}

const teams: ShownFunction = { families: ["sport", "music", "scouting"] };
const notAssociation: ShownFunction = { families: ["general", "sport", "music", "scouting"] };

export const SHOWN_FUNCTIONS = {
  /** The kind "practice", and a series of them. */
  training: teams,
  /** The kind "match". */
  matches: teams,
  /** Coach, team manager and physiotherapist among the roles one gives. */
  coaching: teams,
  /** Someone from another group who trains along. */
  guests: teams,
  /** How many there is room for, also per season. */
  places: teams,
  /** How one gets in: applying, the queue and its settings. */
  waitlist: teams,
  /** Birth years and class (girls, boys, mixed). */
  birth_years: teams,
  level: teams,
  sizes: teams,
  jersey_numbers: teams,
  /** Patrols, voices, lines. */
  parts: notAssociation,
  /** Camps, cups and other days with several items. */
  programmes: notAssociation,
  /** Who has driven and who came along, summed up. The rides are on the activity whatever this says. */
  carpools: notAssociation,
  /** Shifts to staff. */
  duties: notAssociation,
  /** What the members and guardians have said about pictures and names. */
  consents: notAssociation,
} as const satisfies Record<string, ShownFunction>;
export type ShownFunctionKey = keyof typeof SHOWN_FUNCTIONS;
export const SHOWN_FUNCTION_KEYS = Object.keys(SHOWN_FUNCTIONS) as [
  ShownFunctionKey,
  ...ShownFunctionKey[],
];

/** What a club turns on and off per profile: the tools and the functions, in one list. */
export const PROFILE_SWITCH_KEYS = [...ACTIVITY_TOOL_KEYS, ...SHOWN_FUNCTION_KEYS] as [
  ActivityToolKey | ShownFunctionKey,
  ...(ActivityToolKey | ShownFunctionKey)[],
];

/** What a club has said about a tool or function: for one profile, or for all (`profile` null). */
export interface ToolSwitch {
  tool: string;
  profile: { key: string } | { id: string } | null;
  enabled: boolean;
}

type Reference = { key: string } | { id: string };

/** What the club says for the profile, else for all profiles; undefined: nothing. */
function said(key: string, profile: Reference, switches: readonly ToolSwitch[]) {
  const same = (p: ToolSwitch["profile"]) =>
    p !== null &&
    ("key" in p
      ? "key" in profile && p.key === profile.key
      : "id" in profile && p.id === profile.id);
  const mine = switches.filter((s) => s.tool === key);
  return {
    own: mine.find((s) => same(s.profile))?.enabled,
    all: mine.find((s) => s.profile === null)?.enabled,
  };
}

/**
 * Those in use for a profile. What the club says about the profile decides;
 * otherwise one is on when the profile offers it, unless the club has turned
 * it off for all.
 */
function inUse<K extends string>(
  keys: readonly K[],
  offered: (key: K) => boolean,
  profile: Reference,
  switches: readonly ToolSwitch[],
): K[] {
  return keys.filter((key) => {
    const { own, all } = said(key, profile, switches);
    return own ?? (offered(key) && (all ?? true));
  });
}

export const enabledActivityTools = (
  offered: readonly ActivityToolKey[],
  profile: Reference,
  switches: readonly ToolSwitch[],
): ActivityToolKey[] =>
  inUse(ACTIVITY_TOOL_KEYS, (tool) => offered.includes(tool), profile, switches);

/**
 * The tools a write is accepted for: those in use, and those of a neutral
 * profile that are only left out of the menus. What the club has turned off
 * stays off.
 */
export function usableActivityTools(
  content: { family: string; tools: readonly ActivityToolKey[] },
  profile: Reference,
  switches: readonly ToolSwitch[],
): ActivityToolKey[] {
  const neutral = isNeutralFamily(content.family);
  return inUse(
    ACTIVITY_TOOL_KEYS,
    (tool) => content.tools.includes(tool) || (neutral && HIDDEN_NOT_REFUSED.includes(tool)),
    profile,
    switches,
  );
}
/** What every group could do before ADR 0093 unless its club had turned it off. */
const HIDDEN_NOT_REFUSED: readonly ActivityToolKey[] = [
  "playing_time",
  "score",
  "notes",
  "training_plans",
];

/** Families whose groups are no teams: most of what suits a team is left out. */
export const NEUTRAL_FAMILIES: readonly string[] = ["general", "association"];
const isNeutralFamily = (family: string) => NEUTRAL_FAMILIES.includes(family);

/**
 * The functions that a profile's groups show; `shows` adds to those of its
 * family. A club's own general profile that says nothing was made before
 * ADR 0093, for a chess team as likely as for anything: it shows all, as it did.
 */
export const shownFunctions = (
  content: { family: string; shows?: readonly string[] | undefined },
  profile: Reference,
  switches: readonly ToolSwitch[],
): ShownFunctionKey[] =>
  inUse(
    SHOWN_FUNCTION_KEYS,
    (key) =>
      SHOWN_FUNCTIONS[key].families.includes(content.family) ||
      (content.shows ?? []).includes(key) ||
      ("id" in profile && content.family === "general" && content.shows === undefined),
    profile,
    switches,
  );

/**
 * What is shown because there is something of it in the group, whatever the
 * profile says (decision 4). `app.group_contents` names the functions, and
 * `works` for the repertoire. A tool that the club has turned off is off:
 * what it kept can still be read where it is.
 */
export function withContents(
  shown: { tools: readonly ActivityToolKey[]; shows: readonly ShownFunctionKey[] },
  contents: readonly string[],
  content: { family: string },
  profile: Reference,
  switches: readonly ToolSwitch[],
): { tools: ActivityToolKey[]; shows: ShownFunctionKey[] } {
  const has = (tool: ActivityToolKey) =>
    (ACTIVITY_TOOLS[tool].families as readonly string[]).includes(content.family) &&
    (tool === "repertoire"
      ? contents.includes("works")
      : ACTIVITY_TOOLS[tool].attachesTo === "match" && contents.includes("matches"));
  const off = (tool: ActivityToolKey) => {
    const { own, all } = said(tool, profile, switches);
    return (own ?? all) === false;
  };
  return {
    tools: ACTIVITY_TOOL_KEYS.filter(
      (tool) => shown.tools.includes(tool) || (has(tool) && !off(tool)),
    ),
    shows: SHOWN_FUNCTION_KEYS.filter((k) => shown.shows.includes(k) || contents.includes(k)),
  };
}

// --- What pages and the app ask -------------------------------------------------------

type Shown = { shows?: readonly string[] | undefined } | null | undefined;
type WithTools =
  | { shows?: readonly string[] | undefined; tools?: readonly string[] | undefined }
  | null
  | undefined;

/** Whether the group shows the function. Not said (an older API, or kept from it): yes, as it was. */
export const shows = (profile: Shown, key: ShownFunctionKey): boolean =>
  profile?.shows?.includes(key) ?? true;

/** The tools that document a match. */
export const MATCH_DOCUMENTATION_TOOLS: readonly string[] = ACTIVITY_TOOL_KEYS.filter(
  (tool) => ACTIVITY_TOOLS[tool].attachesTo === "match",
);

/**
 * Whether the group plays matches as a team does: it shows them and has a tool
 * that documents them. Such a group is offered the match calendar (ADR 0105).
 * A choir can have a match among its activities, but no tool for it.
 */
export const playsMatches = (profile: WithTools): boolean =>
  shows(profile, "matches") &&
  (profile?.tools?.some((tool) => MATCH_DOCUMENTATION_TOOLS.includes(tool)) ?? true);

/** What any of these groups shows, for an activity they have together. */
export const showsTogether = (profiles: readonly Shown[]): string[] | undefined => {
  const said = profiles.map((p) => p?.shows);
  return said.every((s) => s !== undefined) ? [...new Set(said.flat())] : undefined;
};

/** The ordinary kinds a new activity can be; the profile's own come beside them. */
export const offeredKinds = (profile: Shown): ActivityKind[] => [
  ...(shows(profile, "training") ? (["training"] as const) : []),
  ...(shows(profile, "matches") ? (["match"] as const) : []),
  "meeting",
  "other",
];

export interface StartKind {
  kind: ActivityKind;
  profileKind: string | null;
}
type WithKinds =
  | {
      shows?: readonly string[] | undefined;
      family?: string | undefined;
      kinds?: readonly { key: string; base: ActivityKind }[] | undefined;
    }
  | null
  | undefined;

/** What the first activity is proposed as: practice, else the profile's own first kind, else a meeting. */
export function firstKind(profile: WithKinds): StartKind {
  if (shows(profile, "training")) return { kind: "training", profileKind: null };
  const own = profile?.kinds?.[0];
  return own ? { kind: own.base, profileKind: own.key } : { kind: "meeting", profileKind: null };
}

/**
 * Whether what the group added last is always what comes next. Not in
 * association work, where a practice was only a proposal nobody changed.
 */
export const repeatsLast = (family: string | null | undefined): boolean => family !== "association";

/**
 * What a new activity is proposed as: what the group added last, except in
 * association work, where a practice or a match was only ever a proposal
 * that nobody changed.
 */
export function proposedKind(profile: WithKinds, last: StartKind | null): StartKind {
  if (!last) return firstKind(profile);
  if (repeatsLast(profile?.family) || last.profileKind) return last;
  return offeredKinds(profile).includes(last.kind) ? last : firstKind(profile);
}

/** Whether what the group does together is meetings: then its calendar is called that. */
export const isForMeetings = (profile: WithKinds): boolean => {
  const first = firstKind(profile);
  return first.kind === "meeting" && first.profileKind === null;
};

const COACHING: readonly GroupFunction[] = [
  "head_coach",
  "assistant_coach",
  "team_manager",
  "physio",
];
/**
 * Whether a role is one to choose in the group: a coach is not, in a board,
 * nor a guest. The club's own roles (no template) are. Whoever has one keeps it.
 */
export const roleSuits = (
  profile: Shown,
  role: { templateKey: string | null; guest?: boolean | undefined },
): boolean =>
  (shows(profile, "coaching") || !(COACHING as readonly unknown[]).includes(role.templateKey)) &&
  (shows(profile, "guests") || role.guest !== true);

/**
 * The members by their assignment, in the order the profile lists the
 * choices, where the group has assignments; others stay as they came.
 */
export function byAssignment<
  T extends { fieldValues?: Readonly<Record<string, unknown>> | undefined },
>(profile: AssignmentProfile, entries: readonly T[]): T[] {
  const field = assignmentField(profile);
  if (!field) return [...entries];
  const place = (e: T) => {
    const at = field.choices.findIndex((c) => c.key === e.fieldValues?.[field.key]);
    return at === -1 ? field.choices.length : at;
  };
  return entries
    .map((entry, index) => ({ entry, index, place: place(entry) }))
    .sort((a, b) => a.place - b.place || a.index - b.index)
    .map((e) => e.entry);
}

interface Assignment {
  key: string;
  on: string;
  type: string;
  choices: readonly { key: string; name: string }[];
}
type AssignmentProfile =
  { family?: string | undefined; fields?: readonly Assignment[] | undefined } | null | undefined;

/** The detail that says what somebody is in a board or committee; it gives no rights (ADR 0093). */
export const assignmentField = <F extends Assignment>(
  profile: { family?: string | undefined; fields?: readonly F[] | undefined } | null | undefined,
): F | null =>
  profile?.family === "association"
    ? (profile.fields?.find((f) => f.on === "member" && f.type === "choice") ?? null)
    : null;
