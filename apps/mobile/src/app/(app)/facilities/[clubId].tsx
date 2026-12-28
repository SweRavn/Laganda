// SPDX-License-Identifier: AGPL-3.0-only
// "Lokaler" (P3.15): a day of a place the club can book, one space at a time,
// from the week that is on the phone. Everyone in the club sees when it is
// free; nobody who rents is named. Asking for a time without an activity is
// done on the web.
import { enumKey } from "@laganda/i18n";
import { addDays, localDate } from "@laganda/shared";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Linking, View } from "react-native";
import { useTranslations } from "use-intl";

import { useBookingPlaces, useBookingWeek } from "../../../api/bookings.ts";
import { useEntitlements } from "../../../api/queries.ts";
import { type BookingItem, spaceDay, spanOnDay, weekOf } from "../../../components/booking-day.ts";
import { useTakenBy } from "../../../components/bookings.tsx";
import { DataAge } from "../../../components/data-age.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import { Choice, DateTimeField } from "../../../components/form.tsx";
import { useIdParam } from "../../../components/route-id.ts";
import {
  Body,
  Button,
  EmptyState,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../components/ui.tsx";
import { useFormatter } from "../../../i18n/use-formatter.ts";
import { useTheme } from "../../../theme.ts";
import { webUrl } from "../../../web-url.ts";
import NotFound from "../../+not-found.tsx";

const isDate = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

export default function FacilitiesScreen() {
  const clubId = useIdParam("clubId");
  if (!clubId) return <NotFound />;
  return <Facilities clubId={clubId} />;
}

function Facilities({ clubId }: { clubId: string }) {
  const t = useTranslations();
  const theme = useTheme();
  const format = useFormatter();
  const takenBy = useTakenBy();
  const params = useLocalSearchParams<{ placeId?: string; date?: string }>();
  const places = useBookingPlaces(clubId);
  const off = useEntitlements(clubId).data?.features.facility_booking === false;
  const timeZone = places.data?.timeZone ?? "UTC";
  const [placeId, setPlace] = useState(params.placeId);
  const [chosenSpace, setSpace] = useState<string | null>(null);
  const [picked, setDate] = useState(isDate(params.date) ? params.date : null);
  const date = picked ?? localDate(new Date(), timeZone);
  const place = places.data?.items.find((p) => p.id === placeId) ?? places.data?.items[0];
  const week = useBookingWeek(clubId, place?.id, weekOf(date), weekOf(date, 1));
  const title = <Stack.Screen options={{ title: t("facilities.title") }} />;

  if (off || (places.data && !place)) {
    return (
      <Screen testID="facilities-screen">
        {title}
        <EmptyState title={t(off ? "facilities.off" : "facilities.none")} />
      </Screen>
    );
  }
  if (!places.data || !place) {
    return places.isError ? (
      <Screen>
        <ErrorView error={places.error} onRetry={() => void places.refetch()} />
      </Screen>
    ) : (
      <Loading label={t("common.loading")} />
    );
  }
  const space = place.spaces.find((s) => s.id === chosenSpace) ?? place.spaces[0];
  const calendar = week.data;
  const day = calendar && space ? spaceDay(calendar, date, space.id) : null;
  const waiting = (calendar?.items ?? []).filter(
    (i) => i.status === "requested" && spanOnDay(i, date, timeZone),
  );
  const unbooked = (calendar?.unbooked ?? []).filter((i) => spanOnDay(i, date, timeZone));
  const clock = (value: string) =>
    format.dateTime(new Date(value), { timeStyle: "short", timeZone });
  const item = (i: BookingItem, last: boolean) => (
    <Row
      key={i.bookingId}
      last={last}
      {...(i.requestId ? { onPress: () => router.push(`/booking-requests/${i.requestId}`) } : {})}
      testID={`booking-${i.bookingId}`}
    >
      <Body style={{ fontWeight: "600" }}>
        {`${clock(i.startsAt)}–${clock(i.endsAt)} ${takenBy(i.takenBy)}`}
      </Body>
      <Muted>
        {[
          i.space.name,
          i.purpose === "private" ? null : t(enumKey("facilities.purposes", i.purpose)),
        ]
          .filter(Boolean)
          .join(" · ")}
      </Muted>
    </Row>
  );
  return (
    <Screen
      refreshing={week.isRefetching}
      onRefresh={() => {
        void places.refetch();
        void week.refetch();
      }}
      testID="facilities-screen"
    >
      {title}
      {places.data.items.length > 1 ? (
        <Choice
          label={t("facilities.place")}
          name="facility"
          value={place.id}
          onChange={(id) => {
            setPlace(id);
            setSpace(null);
          }}
          options={places.data.items.map((p) => ({ value: p.id, label: p.name }))}
        />
      ) : (
        <Body style={{ fontWeight: "600" }}>{place.name}</Body>
      )}
      <DateTimeField
        label={t("facilities.date")}
        mode="date"
        name="facility-date"
        value={date}
        onChange={(value) => setDate(value || null)}
      />
      <View style={{ flexDirection: "row", gap: theme.space(2) }}>
        <Button
          kind="secondary"
          label={t("facilities.earlierDay")}
          onPress={() => setDate(addDays(date, -1))}
          testID="facility-earlier"
        />
        <Button
          kind="secondary"
          label={t("facilities.laterDay")}
          onPress={() => setDate(addDays(date, 1))}
          testID="facility-later"
        />
      </View>
      {place.spaces.length > 1 && space ? (
        <Choice
          label={t("facilities.space")}
          name="facility-space"
          value={space.id}
          onChange={setSpace}
          options={place.spaces.map((s) => ({ value: s.id, label: s.name }))}
        />
      ) : null}
      {day ? (
        <>
          <DataAge updatedAt={week.dataUpdatedAt} />
          <Section
            title={format.dateTime(new Date(`${date}T12:00:00Z`), {
              dateStyle: "full",
              timeZone: "UTC",
            })}
            testID="facility-day"
          >
            <Row last={day.rows.length === 0}>
              <Muted testID="facility-hours">
                {day.hours ? t("facilities.open", day.hours) : t("facilities.closed")}
              </Muted>
            </Row>
            {day.rows.map((row, index) => {
              const last = index === day.rows.length - 1;
              return row.kind === "taken" ? (
                item(row.item, last)
              ) : (
                <Row key={row.from} last={last} testID={`facility-free-${row.from}`}>
                  <Muted>{`${row.from}–${row.to} ${t("facilities.free")}`}</Muted>
                </Row>
              );
            })}
          </Section>
          {waiting.length > 0 ? (
            <Section title={t("facilities.waitingTitle")} testID="facility-waiting">
              {waiting.map((i, index) => item(i, index === waiting.length - 1))}
            </Section>
          ) : null}
          {unbooked.length > 0 ? (
            <Section title={t("facilities.unbookedTitle")} testID="facility-unbooked">
              {unbooked.map((a, index) => (
                <Row
                  key={`${a.startsAt}-${index}`}
                  last={index === unbooked.length - 1}
                  {...(a.activityId
                    ? { onPress: () => router.push(`/activities/${a.activityId}`) }
                    : {})}
                >
                  <Body>{`${clock(a.startsAt)}–${clock(a.endsAt)} ${t("facilities.activity")}`}</Body>
                </Row>
              ))}
            </Section>
          ) : null}
        </>
      ) : week.isError ? (
        <ErrorView error={week.error} onRetry={() => void week.refetch()} />
      ) : (
        <Loading label={t("common.loading")} />
      )}
      <Section>
        {places.data.canRead || places.data.canDecide ? (
          <Row
            onPress={() => router.push(`/clubs/${clubId}/booking-requests`)}
            testID="facility-requests"
          >
            <Body style={{ color: theme.colors.accent, fontWeight: "600" }}>
              {places.data.waiting
                ? t("facilities.requestsWaiting", { count: places.data.waiting })
                : t("facilities.requests")}
            </Body>
          </Row>
        ) : null}
        <Row last onPress={() => router.push("/me/bookings")} testID="facility-mine">
          <Body style={{ color: theme.colors.accent, fontWeight: "600" }}>
            {t("facilities.mine")}
          </Body>
        </Row>
      </Section>
      {place.membersMayRent || places.data.canDecide || places.data.groups.length > 0 ? (
        <Button
          kind="secondary"
          label={t("placeBooking.app.askOnWeb")}
          onPress={() =>
            void Linking.openURL(
              webUrl(`/clubs/${clubId}/facilities?placeId=${place.id}&date=${date}`),
            )
          }
          testID="facility-web"
        />
      ) : null}
    </Screen>
  );
}
