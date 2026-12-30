// SPDX-License-Identifier: AGPL-3.0-only
// People in a text (P3.11, ADR 0077 decision 9; chat: P3.44). What is kept
// holds `@{id}`; whoever writes and reads sees `@Name`. Posts send the text
// with its tokens; a chat's message goes both ways with the names in it and
// where they are, so that an app that knows nothing of this shows names too.
// An entry of its own (`@laganda/shared/mentions`) for the browser: no Zod.
import { isUuid } from "./ids/uuidv7.ts";
import type { ShownMention } from "./mention-parts.ts";

/** Somebody written about: `@{id}`; `@{}` is somebody taken away. */
export const mentionToken = (id: string): string => `@{${id}}`;
/** A token in a text, as the source of a pattern; the ID is its first group. */
export const MENTION_TOKEN = "@\\{([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\\}";

/** The people a text mentions, each once. */
export function mentionedIds(body: string): string[] {
  const ids = body.toLowerCase().matchAll(new RegExp(MENTION_TOKEN, "g"));
  return [...new Set([...ids].map((m) => m[1]!))];
}

export interface MentionLabel {
  id: string;
  label: string;
}

/** A label each, also for two with the same name. */
export function mentionLabels(people: readonly MentionLabel[]): MentionLabel[] {
  const used = new Set<string>();
  const ids = new Set<string>();
  return people.flatMap(({ id, label: name }) => {
    if (ids.has(id)) return [];
    ids.add(id);
    let label = name;
    for (let n = 2; used.has(label); n++) label = `${name} ${n}`;
    used.add(label);
    return [{ id, label }];
  });
}

/**
 * The text as it is edited. Somebody the reader may not see is `someone`
 * and stays in the text; somebody taken away is only the word.
 */
export function toEditable(
  body: string,
  people: readonly MentionLabel[],
  someone: string,
): { text: string; labels: MentionLabel[] } {
  const known = new Set(people.map((p) => p.id));
  const unseen = [...body.matchAll(/@\{([^{}\n]+)\}/g)]
    .map((m) => m[1]!)
    .filter((id) => isUuid(id) && !known.has(id));
  const labels = mentionLabels([...people, ...unseen.map((id) => ({ id, label: someone }))]);
  const byId = new Map(labels.map((l) => [l.id, l.label]));
  const text = body.replace(/@\{([^{}\n]*)\}/g, (_token, id: string) => {
    const label = byId.get(id);
    return label ? `@${label}` : someone;
  });
  return { text, labels };
}

/** A name found in a text: `@Anna Berg`, with its place (UTF-16 units). */
export interface FoundName {
  id: string;
  start: number;
  length: number;
}

/** The names in a text: a full name, or a first name only one of them has. */
export function findNames(text: string, labels: readonly MentionLabel[]): FoundName[] {
  const names = new Map<string, string | null>();
  for (const { id, label } of labels) {
    const first = label.split(" ")[0]!.toLocaleLowerCase("sv");
    names.set(first, names.has(first) ? null : id);
  }
  for (const { id, label } of labels) names.set(label.toLocaleLowerCase("sv"), id);
  // The longest first: "Anna Berg" before "Anna".
  const sorted = [...names].sort(([a], [b]) => b.length - a.length);
  const low = text.toLocaleLowerCase("sv");
  const result: FoundName[] = [];
  if (low.length !== text.length) return result;
  for (let at = text.indexOf("@"); at >= 0; at = text.indexOf("@", at + 1)) {
    // "alva@..." is an address, which the check looks for as it is.
    if (/[\p{L}\p{N}._-]/u.test(text[at - 1] ?? "")) continue;
    const found = sorted.find(
      ([name]) =>
        low.startsWith(name, at + 1) &&
        // The whole name, or in the genitive ("@Alvas mål").
        /^s?(?![\p{L}\p{N}])/iu.test(text.slice(at + 1 + name.length)),
    );
    if (found?.[1]) result.push({ id: found[1], start: at, length: 1 + found[0].length });
  }
  return result;
}

/** The text with something else in the places given (in order, none over another). */
function replaceAt<P extends { start: number; length: number }>(
  text: string,
  places: readonly P[],
  by: (place: P, written: string) => string,
): string {
  let out = "";
  let at = 0;
  for (const place of places) {
    const end = place.start + place.length;
    out += text.slice(at, place.start) + by(place, text.slice(place.start, end));
    at = end;
  }
  return out + text.slice(at);
}

/** The text as it is kept (posts): see `findNames`. */
export const fromEditable = (text: string, labels: readonly MentionLabel[]): string =>
  replaceAt(text, findNames(text, labels), (name) => mentionToken(name.id));

// --- Texts that go both ways with the names in them (chat, P3.44) --------------------------

/** The most names in one text; whoever is named after that is only a word. */
export const MENTIONS_MAX = 50;

/**
 * What is kept, as somebody reads it: `nameOf` gives who a token is and what
 * they are called, or null for nobody the reader may see (`someone`).
 */
export function withNamesIn(
  body: string,
  nameOf: (id: string) => { personId: string; name: string } | null,
  someone: string,
): { text: string; mentions: ShownMention[] } {
  const mentions: ShownMention[] = [];
  let text = "";
  let at = 0;
  for (const token of body.matchAll(new RegExp(MENTION_TOKEN, "g"))) {
    const id = token[1]!;
    const shown = nameOf(id);
    const word = shown ? `@${shown.name}` : someone;
    text += body.slice(at, token.index);
    mentions.push({
      id,
      personId: shown?.personId ?? null,
      start: text.length,
      length: word.length,
    });
    text += word;
    at = token.index + token[0].length;
  }
  return { text: text + body.slice(at), mentions };
}

/** Whether the places are in order, inside the text, apart, and each at an "@". */
export const placesFit = (
  text: string,
  places: readonly { start: number; length: number }[],
): boolean =>
  places.every(
    (p, i) =>
      p.start >= (i === 0 ? 0 : places[i - 1]!.start + places[i - 1]!.length) &&
      p.start + p.length <= text.length &&
      text[p.start] === "@",
  );

/** What is written, as it is kept: a token where `id` is given, else the word as it was written. */
export const withTokensIn = (
  text: string,
  places: readonly { id: string | null; start: number; length: number }[],
): string =>
  replaceAt(text, places, ({ id }, written) => (id === null ? written : mentionToken(id)));

/**
 * A text to edit: with the labels that tell two of the same name apart, and
 * `@någon` for whoever the writer may not see. `labels` then also has those
 * who are named in it but not among `people`.
 */
export function toDraft(
  text: string,
  mentions: readonly ShownMention[],
  people: readonly MentionLabel[],
  someone: string,
): { text: string; labels: MentionLabel[] } {
  const labels = mentionLabels([
    ...people,
    ...mentions.map(({ id, personId, start, length }) => ({
      id: personId ?? id,
      label: personId ? text.slice(start + 1, start + length) : someone,
    })),
  ]);
  const byId = new Map(labels.map((l) => [l.id, l.label]));
  return {
    text: replaceAt(text, mentions, ({ id, personId }) => `@${byId.get(personId ?? id)!}`),
    labels,
  };
}

/**
 * A draft as it is sent: the text, trimmed, and who is named where. Somebody
 * whose label has a number (`Anna Berg 2`) is written by their name.
 */
export function fromDraft(
  draft: string,
  labels: readonly MentionLabel[],
  people: readonly MentionLabel[],
): { body: string; names: FoundName[] } {
  const text = draft.trim();
  const byId = new Map(people.map((p) => [p.id, p.label]));
  const label = new Map(labels.map((l) => [l.id, l.label]));
  const names: FoundName[] = [];
  let moved = 0;
  const body = replaceAt(text, findNames(text, labels).slice(0, MENTIONS_MAX), (found, written) => {
    const whole = written.length === 1 + label.get(found.id)!.length;
    const word = whole ? `@${byId.get(found.id) ?? label.get(found.id)!}` : written;
    names.push({ id: found.id, start: found.start + moved, length: word.length });
    moved += word.length - written.length;
    return word;
  });
  return { body, names };
}

/** Whom to suggest for what stands after the "@" before the cursor; null: nobody. */
export function suggestNames(
  text: string,
  cursor: number,
  people: readonly MentionLabel[],
  most = 8,
): { from: number; to: number; people: MentionLabel[] } | null {
  const match = /(?:^|[\s(])@([^\n@]{0,40})$/u.exec(text.slice(0, cursor));
  if (!match) return null;
  const typed = match[1]!.toLocaleLowerCase("sv");
  // A name that is finished, also when another begins the same ("Anna Berg 2").
  if (people.some(({ label }) => `${label.toLocaleLowerCase("sv")} ` === typed)) return null;
  const fits = people.filter(({ label }) => {
    const name = label.toLocaleLowerCase("sv");
    return name.startsWith(typed) || name.split(" ").some((part) => part.startsWith(typed));
  });
  return fits.length > 0
    ? { from: cursor - match[1]!.length, to: cursor, people: fits.slice(0, most) }
    : null;
}

type Place = { start: number; length: number };

/** A message as it is sent, new or edited: the text, and who is named where in it. */
export function toSend(
  draft: string,
  people: readonly MentionLabel[],
): { body: string; mentions: (Place & { personId: string })[] };
export function toSend(
  draft: string,
  people: readonly MentionLabel[],
  /** What is edited, and the word for whoever the writer may not see. */
  edited: { body: string; mentions?: readonly ShownMention[] | undefined; someone: string },
): { body: string; mentions: (Place & ({ id: string } | { personId: string }))[] };
export function toSend(
  draft: string,
  people: readonly MentionLabel[],
  edited?: { body: string; mentions?: readonly ShownMention[] | undefined; someone: string },
) {
  const labels = edited
    ? toDraft(edited.body, edited.mentions ?? [], people, edited.someone).labels
    : mentionLabels(people);
  const { body, names } = fromDraft(draft, labels, people);
  // Whoever the writer may not see is known only by the naming in the message.
  const unseen = new Set(edited?.mentions?.flatMap((m) => (m.personId ? [] : m.id)));
  return {
    body,
    mentions: names.map(({ id, start, length }) => ({
      ...(unseen.has(id) ? { id } : { personId: id }),
      start,
      length,
    })),
  };
}
