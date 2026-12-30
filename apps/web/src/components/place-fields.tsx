// SPDX-License-Identifier: AGPL-3.0-only
// Where an activity or a series is: one of the club's places, or another one,
// whose field is shown when "Another place" is chosen (without JavaScript;
// in a browser that cannot, it is always shown). A club without places has
// only the field. A place that can be booked (P3.15) is offered whole and by
// its parts, and the form says at once whether it is free.
import { type BookingPlace, localDate, type Location } from "@laganda/shared";
import type { BookablePlaces } from "@laganda/shared/place-check";
import { getLocale, getTranslations } from "next-intl/server";

import { getBookingPlaces, requireSession } from "../server/data.ts";
import { inputClass } from "./action-form.tsx";
import { PlaceCheck } from "./place-check.tsx";

/** The parts of a place that are chosen beside all of it. */
const partsOf = (place: BookingPlace | undefined) =>
  (place?.spaces ?? []).filter((s) => new Set(s.units).size < place!.unitCount);

export interface PlaceOption {
  /** `<place>`, or `<place>:<space>` for a part (placeChoice). */
  value: string;
  label: string;
}

/** The places to choose from, with the parts of those that can be booked. */
export async function placeOptions(
  clubId: string,
  locations: readonly Location[],
): Promise<PlaceOption[]> {
  const [t, booking] = await Promise.all([
    getTranslations("placeBooking"),
    locations.length > 0 ? getBookingPlaces(clubId) : null,
  ]);
  return locations.flatMap((l) => {
    const parts = partsOf(booking?.items.find((p) => p.locationId === l.id));
    if (parts.length === 0) return [{ value: l.id, label: l.name }];
    return [
      { value: l.id, label: t("wholePlace", { place: l.name }) },
      ...parts.map((s) => ({
        value: `${l.id}:${s.id}`,
        label: t("spaceOption", { place: l.name, space: s.name }),
      })),
    ];
  });
}

/** The chosen option: the part, or its place when the part is not offered. */
export const chosenPlace = (
  options: readonly PlaceOption[],
  locationId: string | null | undefined,
  spaceId: string | null | undefined,
): string =>
  [`${locationId}:${spaceId}`, locationId].find((v) => options.some((o) => o.value === v)) ?? "";

export async function PlaceFields({
  clubId,
  locations,
  locationId,
  spaceId,
  locationText,
  fixed = false,
  testId,
}: {
  clubId: string;
  locations: readonly Location[];
  locationId?: string | null | undefined;
  locationText?: string | null | undefined;
  /** The part of a bookable place; null: all of it. */
  spaceId?: string | null | undefined;
  /** The place is decided elsewhere (P3.43): only which part of it is chosen here. */
  fixed?: boolean;
  /** "activity" or "series". */
  testId: "activity" | "series";
}) {
  const t = await getTranslations("activities");
  if (fixed && !locationId) {
    return <input type="hidden" name="locationText" value={locationText ?? ""} />;
  }
  const offered = locations.filter((l) =>
    fixed ? l.id === locationId : !l.archived || l.id === locationId,
  );
  const [options, booking, session, locale, tAll] = await Promise.all([
    placeOptions(clubId, offered),
    offered.length > 0 ? getBookingPlaces(clubId) : null,
    requireSession(),
    getLocale(),
    getTranslations(),
  ]);
  const chosen = chosenPlace(options, locationId, spaceId);
  const places: BookablePlaces = Object.fromEntries(
    (booking?.items ?? []).map((p) => [
      p.locationId,
      { wholeId: p.spaces.find((s) => new Set(s.units).size >= p.unitCount)?.id ?? null },
    ]),
  );
  // A part that is no longer offered is kept, unless another place is chosen.
  const keepsPart =
    Boolean(spaceId) && locationId === chosen && places[chosen]?.wholeId !== spaceId;
  const other = (label: string) => (
    <>
      <span className="text-sm">{label}</span>
      <input
        name="locationText"
        maxLength={200}
        className={inputClass}
        defaultValue={locationText ?? ""}
        data-testid={`${testId}-locationText`}
      />
    </>
  );
  // A place without parts: nothing to choose.
  if (fixed && options.length < 2) {
    return (
      <>
        <input type="hidden" name="placeChoice" value="1" />
        <input type="hidden" name="locationId" value={chosen || (locationId ?? "")} />
      </>
    );
  }
  if (offered.length === 0)
    return <label className="block space-y-1">{other(t("location"))}</label>;
  return (
    <div className="group/place space-y-2">
      {/* Tells the action that a text without "another place" is not meant. */}
      <input type="hidden" name="placeChoice" value="1" />
      {/* And that a place without a part means all of it. */}
      {booking && !keepsPart ? <input type="hidden" name="placeParts" value="1" /> : null}
      <label className="block space-y-1">
        <span className="text-sm">{t("location")}</span>
        <select
          name="locationId"
          className={inputClass}
          defaultValue={chosen || (locationText ? "other" : "")}
          data-testid={`${testId}-locationId`}
        >
          {fixed ? null : <option value="">{t("notGiven")}</option>}
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
          {fixed ? null : <option value="other">{t("anotherPlace")}</option>}
        </select>
      </label>
      {fixed ? null : (
        <label className="block space-y-1 group-has-[option:not([value=other]):checked]/place:hidden">
          {other(t("whichPlace"))}
        </label>
      )}
      {booking && booking.items.length > 0 ? (
        <PlaceCheck
          clubId={clubId}
          csrf={session.record.csrf}
          places={places}
          series={testId === "series"}
          today={localDate(new Date(), booking.timeZone)}
          timeZone={booking.timeZone}
          locale={locale}
          texts={{
            direct: tAll("placeBooking.check.direct"),
            ask: tAll("placeBooking.check.ask"),
            taken: tAll("placeBooking.check.taken"),
            someTaken: tAll.raw("placeBooking.check.someTaken") as string,
            rules: tAll("placeBooking.check.rules"),
            suggestions: tAll("placeBooking.check.suggestions"),
            suggestion: tAll.raw("facilities.suggestion") as string,
            takenBy: tAll.raw("placeBooking.takenBy") as string,
            rented: tAll("facilities.rented"),
            blocked: tAll("facilities.blocked"),
          }}
        />
      ) : null}
    </div>
  );
}
