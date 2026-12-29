// SPDX-License-Identifier: AGPL-3.0-only
// What the form of a new activity held when it came back (form-drafts.ts),
// as the values its fields start with. A series' form is read from its query
// already (seriesValuesFromQuery); `queryOfDraft` gives it the draft instead.

import { type ProfileFieldValues, typedFieldValue } from "@laganda/shared";
import { placeChoice } from "@laganda/shared/place-check";

import type { ActivityFieldValues } from "../components/activity-fields.tsx";
import type { FormDraft } from "./form-drafts.ts";
import { requestLeadFrom } from "./series-form.ts";

export function activityValuesOfDraft(draft: FormDraft): ActivityFieldValues {
  const value = (name: string) => draft.get(name)?.[0] ?? "";
  const kind = value("kind");
  const own = kind.startsWith("profile.") ? kind.slice("profile.".length) : null;
  const details: ProfileFieldValues = {};
  for (const name of draft.keys()) {
    if (!name.startsWith("fieldType.")) continue;
    const key = name.slice("fieldType.".length);
    const typed = typedFieldValue(value(name), value(`field.${key}`));
    if (typed !== null && typed !== undefined) details[key] = typed;
  }
  const other = value("placeChoice") !== "1" || value("locationId") === "other";
  const place = value("locationId");
  const minutes = value("carpoolReturnMinutes");
  return {
    kind: own ? "other" : kind || "training",
    profileKind: own,
    kindLabel: value("kindLabel") || null,
    details,
    title: value("title"),
    date: value("date"),
    startTime: value("startTime"),
    endTime: value("endTime"),
    meetTime: value("meetTime"),
    meetPlace: value("meetPlace") || null,
    ...(place && place !== "other" ? placeChoice(place) : {}),
    locationText: other && value("locationText") ? value("locationText") : null,
    opponent: value("opponent") || null,
    homeAway: value("homeAway") || null,
    competition: value("competition") || null,
    notes: value("notes") || null,
    leaderNotes: value("leaderNotes") || null,
    responseMode: value("responseMode") || null,
    respondByDate: value("respondByDate"),
    respondByTime: value("respondByTime"),
    requestLead: requestLeadFrom(value) ?? null,
    transportMode: value("transportMode") || null,
    carpoolReturnMinutes: /^\d{1,3}$/.test(minutes) ? Number(minutes) : null,
  };
}

/** The draft as the query of the page that made the form. */
export const queryOfDraft = (draft: FormDraft): Record<string, string> =>
  Object.fromEntries([...draft].map(([name, values]) => [name, values[0] ?? ""]));
