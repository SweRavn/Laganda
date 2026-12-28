// SPDX-License-Identifier: AGPL-3.0-only
// Parts of the booking screens (P3.15, ADR 0079): who has a time, what became
// of an activity's place, and lists of requests. Nobody is named to those who
// may not read the request: the API leaves the renter out.
import { enumKey } from "@laganda/i18n";
import { router } from "expo-router";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import type { BookingRequestSummary, useBookingRequests } from "../api/bookings.ts";
import type { Schemas } from "../api/queries.ts";
import { useFormatter } from "../i18n/use-formatter.ts";
import { useTheme } from "../theme.ts";
import { DataAge } from "./data-age.tsx";
import { ErrorView } from "./error-view.tsx";
import { PersonName } from "./person-name.tsx";
import { useProtectScreen } from "./protect-screen.ts";
import {
  Body,
  Button,
  EmptyState,
  LinkButton,
  Loading,
  Muted,
  Row,
  type RowAction,
  Section,
} from "./ui.tsx";

/** The group's name, or that a time is let or blocked. */
export function useTakenBy() {
  const t = useTranslations("facilities");
  return (takenBy: { kind: string; groupName: string | null }): string =>
    takenBy.groupName ??
    t(takenBy.kind === "none" ? "blocked" : takenBy.kind === "external" ? "external" : "rented");
}

/** "tis 12 jan. 2027 18:00–19:30" in the place's time zone. */
export function useDateAndSpan() {
  const format = useFormatter();
  return (item: { startsAt: string; endsAt: string }, timeZone: string): string => {
    const [start, end] = [new Date(item.startsAt), new Date(item.endsAt)];
    const clock = (at: Date) => format.dateTime(at, { timeStyle: "short", timeZone });
    return `${format.dateTime(start, { dateStyle: "full", timeZone })} ${clock(start)}–${clock(end)}`;
  };
}

/** Whether the activity has its place: for everyone, and what is in the way for those who manage it. */
export function ActivityPlaceStatus({
  activity: a,
}: {
  activity: Pick<Schemas["ActivityDetail"], "placeBooking" | "location" | "timeZone" | "canManage">;
}) {
  const t = useTranslations("placeBooking");
  const theme = useTheme();
  const takenBy = useTakenBy();
  const when = useDateAndSpan();
  const place = a.placeBooking;
  if (!place) return null;
  const space = place.spaceName ?? a.location?.name ?? "";
  const confirmed = place.status === "confirmed";
  // A status of a newer server says only that it is not confirmed.
  const detail = (["waiting", "taken", "declined", "displaced", "unbooked"] as const).find(
    (s) => s === place.status,
  );
  return (
    <View style={{ gap: theme.space(1) }} testID={`activity-place-${place.status}`}>
      {confirmed ? (
        <Muted>{t("confirmed", { space })}</Muted>
      ) : (
        <Body style={{ fontWeight: "600" }}>{t("unconfirmed")}</Body>
      )}
      {a.canManage && detail ? <Muted>{t(detail, { space })}</Muted> : null}
      {place.collisions.map((c, i) => (
        <Muted key={`${c.startsAt}-${i}`}>
          {t("takenBy", {
            when: when(c, a.timeZone),
            who: takenBy(c.takenBy),
            space: c.spaceName,
          })}
        </Muted>
      ))}
      {place.kept ? (
        <Muted>
          {t("kept", { space: place.kept.spaceName, when: when(place.kept, a.timeZone) })}
        </Muted>
      ) : null}
      {place.requestId && !confirmed ? (
        <LinkButton
          label={t("showRequest")}
          onPress={() => router.push(`/booking-requests/${place.requestId}`)}
          testID="activity-place-request"
        />
      ) : null}
    </View>
  );
}

/** Requests, newest first, with a tap to each; `actions` for those who answer. */
export function RequestList({
  list,
  empty,
  actions,
}: {
  list: ReturnType<typeof useBookingRequests>;
  empty: string;
  actions?: (request: BookingRequestSummary) => RowAction[];
}) {
  const t = useTranslations();
  const format = useFormatter();
  const takenBy = useTakenBy();
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  useProtectScreen(
    items.some((r) => r.renter?.protected === true),
    "booking-requests",
  );
  if (!list.data) {
    return list.isError ? (
      <ErrorView error={list.error} onRetry={() => void list.refetch()} />
    ) : (
      <Loading label={t("common.loading")} />
    );
  }
  return (
    <>
      <DataAge updatedAt={list.dataUpdatedAt} />
      {items.length === 0 ? (
        <EmptyState title={empty} />
      ) : (
        <Section>
          {items.map((r, index) => (
            <Row
              key={r.id}
              last={index === items.length - 1}
              onPress={() => router.push(`/booking-requests/${r.id}`)}
              actions={actions?.(r) ?? []}
              actionsTitle={`${r.place.name} · ${r.space.name}`}
              testID={`booking-request-${r.id}`}
            >
              <Body style={{ fontWeight: "600" }}>{`${r.place.name} · ${r.space.name}`}</Body>
              <Muted>
                {[
                  format.dateTime(new Date(r.firstStartsAt), {
                    dateStyle: "medium",
                    timeStyle: "short",
                    timeZone: r.timeZone,
                  }),
                  r.times > 1 ? t("facilities.times", { count: r.times }) : null,
                  r.taken ? t("facilities.timesTaken", { count: r.taken }) : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Muted>
              {r.renter ? <PersonName avatar="xs" person={r.renter} /> : null}
              <Muted>
                {[
                  r.renter ? null : takenBy(r.takenBy),
                  t(enumKey("facilities.purposes", r.purpose)),
                  t(enumKey("facilities.statuses", r.status)),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Muted>
            </Row>
          ))}
        </Section>
      )}
      {list.hasNextPage ? (
        <Button
          kind="secondary"
          label={t("mobile.more")}
          busy={list.isFetchingNextPage}
          onPress={() => void list.fetchNextPage()}
          testID="booking-requests-more"
        />
      ) : null}
    </>
  );
}
