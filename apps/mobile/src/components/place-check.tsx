// SPDX-License-Identifier: AGPL-3.0-only
// The place in the activity form (P3.15 part C): the parts of a place that can
// be booked, and whether the time that is written is free, asked for as it
// changes, with the nearest free times to tap. The activity can always be
// saved. Offline nothing is said.
import {
  activityQuestions,
  type BookablePlaces,
  placeChoice,
  type PlaceQuestion,
  summaryOf,
} from "@laganda/shared/place-check";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import { useBookingCheck, useBookingPlaces } from "../api/bookings.ts";
import type { Location } from "../api/queries.ts";
import { useFormatter } from "../i18n/use-formatter.ts";
import { useTheme } from "../theme.ts";
import type { ActivityValues } from "./activity-logic.ts";
import { useTakenBy } from "./bookings.tsx";
import { useOnline } from "./form.tsx";
import { Body, Button, Muted } from "./ui.tsx";

export type PlaceOption = { value: string; label: string };

/** Each place, and the parts of those that can be booked. */
export function usePlaceOptions(clubId: string, locations: readonly Location[]) {
  const t = useTranslations("placeBooking");
  const booking = useBookingPlaces(clubId).data?.items ?? [];
  const bookable: BookablePlaces = {};
  const options: PlaceOption[] = locations.flatMap((l) => {
    const place = booking.find((p) => p.locationId === l.id);
    if (!place) return [{ value: l.id, label: l.name }];
    const isWhole = (s: { units: number[] }) => new Set(s.units).size >= place.unitCount;
    bookable[l.id] = { wholeId: place.spaces.find(isWhole)?.id ?? null };
    const parts = place.spaces.filter((s) => !isWhole(s));
    if (parts.length === 0) return [{ value: l.id, label: l.name }];
    return [
      { value: l.id, label: t("wholePlace", { place: l.name }) },
      ...parts.map((s) => ({
        value: `${l.id}:${s.id}`,
        label: t("spaceOption", { place: l.name, space: s.name }),
      })),
    ];
  });
  return { bookable, options };
}

type Chosen = Pick<ActivityValues, "locationId" | "spaceId">;
/** The option that is chosen: the part, or its place when the part is not offered. */
export const chosenPlace = (options: readonly PlaceOption[], v: Chosen): string => {
  const part = `${v.locationId}:${v.spaceId}`;
  return options.some((o) => o.value === part) ? part : v.locationId;
};
export const placeOf = (value: string): Chosen => {
  const { locationId, spaceId } = placeChoice(value);
  return { locationId, spaceId: spaceId ?? "" };
};

/** The last value, once it has stood still. */
export function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

export function PlaceCheck({
  clubId,
  activityId,
  places,
  values,
  timeZone,
  onChoose,
}: {
  clubId: string;
  activityId?: string;
  places: BookablePlaces;
  values: ActivityValues;
  timeZone: string;
  onChoose: (
    chosen: Pick<ActivityValues, "locationId" | "spaceId" | "date" | "startTime" | "endTime">,
  ) => void;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const format = useFormatter();
  const online = useOnline();
  const takenBy = useTakenBy();
  const place = values.spaceId ? `${values.locationId}:${values.spaceId}` : values.locationId;
  const read: Record<string, string> = {
    date: values.date,
    startTime: values.startTime,
    endTime: values.endTime,
    locationId: place,
  };
  const question = JSON.stringify(activityQuestions((name) => read[name] ?? "", places)[0] ?? null);
  const settled = useSettled(question, 350);
  const check = useBookingCheck(
    clubId,
    online ? ((JSON.parse(settled) as PlaceQuestion | null) ?? undefined) : undefined,
    activityId,
  );
  // An answer to what was written before is not shown.
  const summary = check.data && settled === question ? summaryOf([check.data]) : null;
  if (!summary) return null;
  const clock = (value: string) =>
    format.dateTime(new Date(value), { timeStyle: "short", timeZone });
  return (
    <View style={{ gap: theme.space(2) }} accessibilityLiveRegion="polite" testID="place-check">
      <Body style={{ fontWeight: "600" }} testID={`place-check-${summary.text}`}>
        {t(`placeBooking.check.${summary.text}`, { taken: summary.taken, count: summary.count })}
      </Body>
      {summary.collisions.slice(0, 6).map((c, i) => (
        <Muted key={`${c.startsAt}-${i}`}>
          {t("placeBooking.takenBy", {
            when: `${clock(c.startsAt)}–${clock(c.endsAt)}`,
            who: takenBy(c.takenBy),
            space: c.spaceName,
          })}
        </Muted>
      ))}
      {summary.suggestions.length > 0 ? (
        <>
          <Muted>{t("placeBooking.check.suggestions")}</Muted>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(2) }}>
            {summary.suggestions.map((s) => (
              <Button
                key={`${s.spaceId}-${s.startTime}`}
                kind="secondary"
                label={t("facilities.suggestion", {
                  space: s.spaceName,
                  start: s.startTime,
                  end: s.endTime,
                })}
                onPress={() =>
                  onChoose({
                    locationId: values.locationId,
                    spaceId: places[values.locationId]?.wholeId === s.spaceId ? "" : s.spaceId,
                    date: s.date,
                    startTime: s.startTime,
                    endTime: s.endTime === "24:00" ? "00:00" : s.endTime,
                  })
                }
                testID={`place-suggestion-${s.spaceId}`}
              />
            ))}
          </View>
        </>
      ) : null}
    </View>
  );
}
