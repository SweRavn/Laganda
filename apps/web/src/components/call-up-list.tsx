// SPDX-License-Identifier: AGPL-3.0-only
// Who is called up, chosen when an activity, a series or an event is created
// (P2.7e, ADR 0101): the group's players, all ticked; its guests under their
// own heading, not ticked; others of the club, found by name; and whether
// those who join the group later are called up. The form sends who was
// offered (`callUpCandidate`), who is ticked (`callUp`), and the guests and
// others who are ticked (`alsoCallUp`). The search is a button of the form
// (`more`): it comes back with everything typed and those found, with or
// without JavaScript.
import type { GroupTexts } from "@laganda/i18n";
import type { CallablePeople, GroupMemberList, PersonSummary } from "@laganda/shared";
import { PersonName } from "@laganda/ui";
import { foldClass } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { getCallablePeople } from "../server/data.ts";
import type { FormDraft } from "../server/form-drafts.ts";
import { inputClass, secondaryButtonClass } from "./action-form.tsx";

/** The group's people to call up: its players, and its guests. Leaders take part anyway. */
export function callUpPeople(members: GroupMemberList["items"]) {
  const taking = members.filter((m) => m.functions.includes("member"));
  return {
    players: taking.filter((m) => m.guest !== true).map((m) => m.person),
    guests: taking.filter((m) => m.guest === true).map((m) => m.person),
  };
}

const Choice = ({
  person,
  name,
  ticked,
  testId,
  protectedLabel,
  children,
}: {
  person: PersonSummary;
  name: "callUp" | "alsoCallUp";
  ticked: boolean;
  testId: string;
  protectedLabel: string;
  children?: ReactNode;
}) => (
  <label className="flex items-center gap-2">
    <input
      type="checkbox"
      name={name}
      value={person.id}
      defaultChecked={ticked}
      className="h-5 w-5"
      data-testid={testId}
    />
    <PersonName avatar="xs" person={person} protectedLabel={protectedLabel} />
    {children}
  </label>
);

const listClass = "grid gap-1 sm:grid-cols-2";

export async function CallUpList({
  players,
  guests,
  legend,
  hint = "callUp.hint",
  draft,
  count = "callUp.count",
  searchIn,
}: {
  players: readonly PersonSummary[];
  guests: readonly PersonSummary[];
  legend?: string | undefined;
  hint?: "callUp.hint" | "callUp.seriesHint";
  /** "12 players", or people where there are none (groupTexts). */
  count?: GroupTexts["calledUp"];
  /** What was ticked when the form came back; otherwise every player. */
  draft?: FormDraft | null | undefined;
  /** The group whose leaders may search the club and choose who follows (not for an event). */
  searchIn?: string | undefined;
}) {
  const ticked = draft ? new Set(draft.get("callUp") ?? []) : null;
  const also = new Set(draft?.get("alsoCallUp") ?? []);
  const q = (draft?.get("callUpSearch")?.[0] ?? "").trim().slice(0, 60);
  const outside = [...also].filter((id) => !guests.some((g) => g.id === id));
  const others: CallablePeople["items"] =
    searchIn && (q || outside.length > 0)
      ? ((await getCallablePeople(searchIn, q, outside))?.items ?? []).filter(
          (o) => !guests.some((g) => g.id === o.person.id),
        )
      : [];
  if (players.length === 0 && guests.length === 0 && !searchIn) return null;
  const t = await getTranslations();
  const protectedLabel = t("protected.tooltip");
  const picked = draft?.get("callUpMode")?.[0] === "picked";
  return (
    <details open className="space-y-3" data-testid="call-up-list">
      <summary className={foldClass}>
        {legend ?? t("callUp.title")}{" "}
        <span className="text-sm font-normal text-muted">
          {t(count, { count: players.length })}
        </span>
      </summary>
      {hint === "callUp.seriesHint" ? <p className="text-sm text-muted">{t(hint)}</p> : null}
      <p className="text-sm text-muted">{t("callUp.hint")}</p>
      {/* One field for all: a field for each is a good part of the page's payload. */}
      <input type="hidden" name="callUpCandidate" value={players.map((p) => p.id).join(",")} />
      <ul className={listClass}>
        {players.map((p) => (
          <li key={p.id}>
            <Choice
              person={p}
              name="callUp"
              ticked={ticked ? ticked.has(p.id) : true}
              testId="call-up"
              protectedLabel={protectedLabel}
            />
          </li>
        ))}
      </ul>
      {guests.length > 0 ? (
        <fieldset className="space-y-1" data-testid="call-up-guests">
          <legend className="font-medium">{t("callUp.guests")}</legend>
          <ul className={listClass}>
            {guests.map((p) => (
              <li key={p.id}>
                <Choice
                  person={p}
                  name="alsoCallUp"
                  ticked={also.has(p.id)}
                  testId="call-up-guest"
                  protectedLabel={protectedLabel}
                />
              </li>
            ))}
          </ul>
        </fieldset>
      ) : null}
      {searchIn ? (
        <>
          <fieldset className="space-y-2" data-testid="call-up-others">
            <legend className="font-medium">{t("callUp.others")}</legend>
            <p className="text-sm text-muted">{t("callUp.othersHint")}</p>
            <div className="flex flex-wrap gap-2">
              <input
                type="search"
                name="callUpSearch"
                defaultValue={q}
                maxLength={60}
                placeholder={t("invitees.searchPlaceholder")}
                aria-label={t("invitees.searchPlaceholder")}
                className={`${inputClass} max-w-xs`}
                data-testid="call-up-q"
              />
              {/* Nothing is saved yet, so nothing has to be filled in. */}
              <button
                type="submit"
                name="more"
                value="findrows"
                formNoValidate
                className={secondaryButtonClass}
                data-testid="call-up-search"
              >
                {t("invitees.search")}
              </button>
            </div>
            {q && !others.some((o) => !also.has(o.person.id)) ? (
              <p className="text-sm text-muted">{t("invitees.noneFound")}</p>
            ) : null}
            <ul className={listClass}>
              {others.map((o) => (
                <li key={o.person.id}>
                  <Choice
                    person={o.person}
                    name="alsoCallUp"
                    ticked={also.has(o.person.id)}
                    testId="call-up-other"
                    protectedLabel={protectedLabel}
                  >
                    <span className="text-sm text-muted">
                      {o.groups.map((g) => g.name).join(", ")}
                    </span>
                  </Choice>
                </li>
              ))}
            </ul>
          </fieldset>
          <fieldset className="space-y-1">
            <legend className="font-medium">{t("callUp.later")}</legend>
            <CallUpModeChoice name="callUpMode" picked={picked} />
          </fieldset>
        </>
      ) : null}
    </details>
  );
}

/** Whether a call-up follows the group, or is only those the leader picks. */
export async function CallUpModeChoice({
  name,
  picked,
  disabled = false,
}: {
  name: string;
  picked: boolean;
  disabled?: boolean;
}) {
  const t = await getTranslations();
  return (["follows", "picked"] as const).map((mode) => (
    <label key={mode} className="flex items-start gap-2">
      <input
        type="radio"
        name={name}
        value={mode}
        defaultChecked={(mode === "picked") === picked}
        disabled={disabled}
        className="mt-1 h-5 w-5"
        data-testid={`call-up-${mode}`}
      />
      <span>
        {t(mode === "picked" ? "invitees.selected" : "invitees.whole")}
        <span className="block text-sm text-muted">
          {t(mode === "picked" ? "invitees.selectedHint" : "invitees.wholeHint")}
        </span>
      </span>
    </label>
  ));
}
