// SPDX-License-Identifier: AGPL-3.0-only
// What became of a bookable place (P3.15 part C, ADR 0079): on the activity's
// own page, where everyone sees whether it is confirmed and those who manage
// it see what is in the way; and counted on a series and a programme.
import type { Activity, SeriesPlaceBooking } from "@laganda/shared";
import { TextLink } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";

import { dateAndSpan, takenByKey } from "./facilities.tsx";

export async function ActivityPlaceStatus({ activity }: { activity: Activity }) {
  const place = activity.placeBooking;
  if (!place) return null;
  const [t, locale] = await Promise.all([getTranslations("placeBooking"), getLocale()]);
  const tAll = await getTranslations();
  const { timeZone, canManage } = activity;
  const space = place.spaceName ?? activity.location?.name ?? "";
  const confirmed = place.status === "confirmed";
  const detail = (["waiting", "taken", "declined", "displaced", "unbooked"] as const).find(
    (s) => s === place.status,
  );
  return (
    <div
      className="space-y-1 text-sm"
      data-testid="activity-place-booking"
      data-state={place.status}
    >
      {confirmed ? (
        <p>{t("confirmed", { space })}</p>
      ) : (
        <p className="font-medium">{t("unconfirmed")}</p>
      )}
      {canManage && detail ? <p>{t(detail, { space })}</p> : null}
      {place.collisions.length > 0 ? (
        <ul className="list-disc ps-5">
          {place.collisions.map((c, i) => {
            const who = takenByKey(c.takenBy);
            return (
              <li key={`${c.startsAt}-${i}`}>
                {t("takenBy", {
                  when: dateAndSpan(c, locale, timeZone),
                  who: "name" in who ? who.name : tAll(who.key),
                  space: c.spaceName,
                })}
              </li>
            );
          })}
        </ul>
      ) : null}
      {place.kept ? (
        <p>
          {t("kept", {
            space: place.kept.spaceName,
            when: dateAndSpan(place.kept, locale, timeZone),
          })}
        </p>
      ) : null}
      {place.requestId && !confirmed ? (
        <p>
          <TextLink href={`/booking-requests/${place.requestId}`}>{t("showRequest")}</TextLink>
        </p>
      ) : null}
    </div>
  );
}

/** "4 tider är bokade, 2 är upptagna och väntar på svar", with a way to the requests. */
export async function SeriesPlaceStatus({
  booking,
  requestsHref,
}: {
  booking: SeriesPlaceBooking;
  requestsHref: string | null;
}) {
  const t = await getTranslations("placeBooking");
  const { confirmed, waiting, taken, unbooked } = booking;
  const parts = [
    confirmed > 0 ? t("seriesConfirmed", { count: confirmed }) : null,
    waiting > 0 ? t("seriesWaiting", { count: waiting }) : null,
    taken > 0 ? t("seriesTaken", { count: taken }) : null,
    unbooked > 0 ? t("seriesUnbooked", { count: unbooked }) : null,
  ].filter((part) => part !== null);
  return (
    <div className="space-y-1" data-testid="series-place-booking" data-state={booking.status}>
      <p>
        {waiting + taken + unbooked === 0
          ? t("seriesAll", { count: confirmed })
          : `${parts.join(", ")}.`}
      </p>
      {requestsHref && waiting + taken + unbooked > 0 ? (
        <p>
          <TextLink href={requestsHref}>{t("showRequests")}</TextLink>
        </p>
      ) : null}
    </div>
  );
}
