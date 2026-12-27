// SPDX-License-Identifier: AGPL-3.0-only
// One row of a group's roster, rendered by the server page and by the
// client list alike.

import type { GroupFunction, PersonSummary, RoleTexts } from "@laganda/shared";
import { PersonName, RoleBadge } from "@laganda/ui";
import type { ReactNode } from "react";

export interface RosterTexts {
  locale: string;
  protectedTooltip: string;
  functions: Record<GroupFunction, string>;
  /** For a function a newer API added (ADR 0029). */
  otherFunction: string;
  /** A guest of the group (P2.10): takes part, takes no place. */
  guest: string;
  /** "Change role" (P3.33), for those who manage the members. */
  changeRole?: string;
}

/** As ownRoleName in @laganda/i18n, which would bring the catalogues' code to the browser. */
const ownName = (locale: string, names: RoleTexts | null | undefined) =>
  names?.[locale as keyof RoleTexts] ?? names?.sv ?? names?.nb ?? names?.en;

export function RosterEntry({
  entry,
  clubId,
  texts,
  details,
  assignment,
  children,
}: {
  entry: {
    person: PersonSummary;
    functions: GroupFunction[];
    /** What the club calls them, in the same order (null: the built-in name). */
    roleNames?: (RoleTexts | null)[] | undefined;
    guest?: boolean | undefined;
  };
  clubId: string;
  texts: RosterTexts;
  /** The activity profile's details about the member (P3.23), as text. */
  details?: string | undefined;
  /** What the member is in a board or committee ("Kassör"): instead of "member". */
  assignment?: string | null;
  /** What one can do with the member, after the name and roles. */
  children?: ReactNode;
}) {
  return (
    <span className="flex flex-wrap items-center gap-2">
      <PersonName
        avatar="xs"
        person={entry.person}
        href={`/people/${entry.person.id}?clubId=${clubId}`}
        protectedLabel={texts.protectedTooltip}
      />
      {entry.guest ? (
        <RoleBadge tone="neutral" label={texts.guest} />
      ) : (
        entry.functions.map((fn, i) =>
          fn === "member" && assignment ? null : (
            <RoleBadge
              key={i}
              tone={fn === "member" ? "neutral" : "accent"}
              label={
                ownName(texts.locale, entry.roleNames?.[i]) ??
                texts.functions[fn] ??
                texts.otherFunction
              }
            />
          ),
        )
      )}
      {assignment ? (
        <span data-testid="member-assignment">
          <RoleBadge tone="neutral" label={assignment} />
        </span>
      ) : null}
      {details ? (
        <span className="text-sm text-muted" data-testid="member-details-text">
          {details}
        </span>
      ) : null}
      {children}
    </span>
  );
}
