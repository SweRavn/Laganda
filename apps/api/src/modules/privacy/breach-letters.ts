// SPDX-License-Identifier: AGPL-3.0-only
// The two texts of a personal data breach (P3.31 part C): what the authority
// asks for (GDPR art. 33(3)), and plain words to those affected (art. 34).
// The words are the country pack's. The club fills in the rest and sends
// them itself: plain text that can be pasted into the authority's form.

import type { BreachRules, DataProtectionRules } from "@laganda/country-packs";

import type { Club } from "../clubs/index.ts";
import type { BreachRow } from "./privacy-breaches.repository.ts";

/** What people write about a breach: sealed in the database. */
export interface BreachDetails {
  what: string | null;
  consequences: string | null;
  measures: string | null;
  authorityReason: string | null;
  peopleReason: string | null;
}

export interface LetterFacts {
  row: BreachRow;
  details: BreachDetails;
  club: Pick<Club, "name" | "organizationNumber" | "timeZone">;
  reference: string;
  authority: DataProtectionRules["authority"];
  rules: BreachRules;
}

/** `{name}` in a text of the pack; the values are never read as patterns. */
const fill = (text: string, values: Record<string, string>) =>
  text.replaceAll(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole);

const lines = (parts: readonly string[]) => `${parts.join("\n")}\n`;
const section = (title: string, text: string) => [title, text, ""];

function timeOf(facts: LetterFacts): (date: Date | null) => string {
  const { locale } = facts.rules.documents;
  const format = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    hourCycle: "h23",
    timeZone: facts.club.timeZone,
  });
  return (date) => (date ? format.format(date) : facts.rules.documents.missing);
}

export function authorityLetter(facts: LetterFacts): string {
  const { row, details, club, authority } = facts;
  const { missing, dataKinds, authority: words } = facts.rules.documents;
  const time = timeOf(facts);
  const { labels } = words;
  const told =
    row.people === "told"
      ? fill(words.peopleTold, { date: time(row.peopleAt) })
      : row.people === "not_needed"
        ? words.peopleNotTold
        : words.peopleUndecided;
  const late = (row.authorityAt ?? new Date()) > row.dueAt;
  return lines([
    words.title,
    fill(words.intro, { authority: authority.name, address: authority.address }),
    "",
    ...section(labels.club, club.name),
    ...section(labels.organizationNumber, club.organizationNumber ?? missing),
    // Whom the authority calls: the club writes it in, no name is taken from here.
    ...section(labels.contact, missing),
    ...section(labels.reference, facts.reference),
    ...section(labels.happenedAt, time(row.happenedAt)),
    ...section(labels.knownAt, time(row.knownAt)),
    ...section(labels.what, details.what ?? missing),
    ...section(
      labels.dataKinds,
      row.dataKinds.length > 0 ? row.dataKinds.map((k) => `- ${dataKinds[k]}`).join("\n") : missing,
    ),
    ...section(labels.peopleCount, row.peopleCount === null ? missing : String(row.peopleCount)),
    ...section(labels.consequences, details.consequences ?? missing),
    ...section(labels.measures, details.measures ?? missing),
    ...section(labels.risk, words.risks[row.risk]),
    ...section(labels.people, details.peopleReason ? `${told}\n${details.peopleReason}` : told),
    ...(late
      ? section(
          labels.late,
          // The reason not to tell is another answer than why it is late.
          (row.authority === "told" ? details.authorityReason : null) ?? missing,
        )
      : []),
  ]);
}

export function peopleLetter(facts: LetterFacts): string {
  const { details, club, authority } = facts;
  const { missing, people: words } = facts.rules.documents;
  return lines([
    words.title,
    "",
    fill(words.intro, { club: club.name }),
    "",
    ...section(words.what, details.what ?? missing),
    ...section(words.consequences, details.consequences ?? missing),
    ...section(words.measures, details.measures ?? missing),
    ...section(words.you, words.youText),
    ...section(words.contact, fill(words.contactText, { contact: missing })),
    fill(words.complain, { authority: authority.name, url: authority.url }),
  ]);
}
