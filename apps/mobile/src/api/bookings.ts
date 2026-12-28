// SPDX-License-Identifier: AGPL-3.0-only
// The club's places that can be booked (P3.15, ADR 0079): the places, a
// place's calendar, requests and their answers. Reads are cached (ADR 0040);
// a check and an answer need a connection.
import type { PlaceQuestion } from "@laganda/shared/place-check";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { useSession } from "../state/session.tsx";
import { data, type Schemas, useEntitlements, useScope } from "./queries.ts";

export type BookingPlaces = Schemas["BookingPlaceList"];
export type BookingCalendar = Schemas["BookingCalendar"];
export type BookingRequest = Schemas["BookingRequest"];
export type BookingRequestSummary = NonNullable<
  ReturnType<typeof useBookingRequests>["data"]
>["pages"][number]["items"][number];

/** The places of a club that has the feature; without it nothing is asked for. */
export function useBookingPlaces(clubId: string | undefined, enabled = true) {
  const { api } = useSession();
  const scope = useScope();
  const wanted = enabled && clubId !== undefined && clubId !== "";
  const has = useEntitlements(clubId ?? "", wanted).data?.features.facility_booking === true;
  return useQuery({
    queryKey: ["bookings", clubId, "places", ...scope],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/booking-places", {
          params: { path: { clubId: clubId! } },
        }),
      ),
    enabled: wanted && has,
  });
}

/** A week of a place; the next one is fetched too, so that a tap on "next" shows it at once. */
export function useBookingWeek(
  clubId: string,
  placeId: string | undefined,
  /** The Mondays of the week shown and the next, and the Sundays they end. */
  week: { from: string; to: string },
  next: { from: string; to: string },
) {
  const { api } = useSession();
  const scope = useScope();
  const client = useQueryClient();
  const query = (range: { from: string; to: string }) => ({
    queryKey: ["bookings", clubId, "calendar", placeId, range.from, ...scope],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/clubs/{clubId}/booking-places/{placeId}/calendar", {
          params: { path: { clubId, placeId: placeId! }, query: range },
        }),
      ),
  });
  const shown = useQuery({ ...query(week), enabled: placeId !== undefined });
  useEffect(() => {
    if (placeId && shown.isSuccess) {
      void client.prefetchQuery({ ...query(next), staleTime: 60_000 });
    }
    // The query is made of these values.
  }, [client, placeId, next.from, shown.isSuccess]);
  return shown;
}

/** Whether the time that is written is free. Never kept: only true now. */
export function useBookingCheck(
  clubId: string,
  question: PlaceQuestion | undefined,
  activityId: string | undefined,
) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: ["bookings", clubId, "check", question, activityId ?? null, ...scope],
    queryFn: async () =>
      data(
        await api.POST("/api/v1/clubs/{clubId}/booking-checks", {
          params: { path: { clubId } },
          body: { ...question!, renter: "group", ...(activityId ? { activityId } : {}) },
        }),
      ),
    enabled: question !== undefined,
    staleTime: 0,
    gcTime: 0,
  });
}

/** Whose requests: my own, a group's, or all of the club's (for those who decide). */
export type RequestsOf = { mine: true } | { groupId: string } | { clubId: string };

export function useBookingRequests(of: RequestsOf, waitingOnly = false) {
  const { api } = useSession();
  const scope = useScope();
  return useInfiniteQuery({
    queryKey: ["bookings", "requests", of, waitingOnly, ...scope],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      const page = { limit: 25, ...(pageParam ? { cursor: pageParam } : {}) };
      const query = { ...page, ...(waitingOnly ? { status: "requested" as const } : {}) };
      if ("clubId" in of) {
        const path = { clubId: of.clubId };
        return data(
          await api.GET("/api/v1/clubs/{clubId}/booking-requests", { params: { path, query } }),
        );
      }
      if ("groupId" in of) {
        const path = { groupId: of.groupId };
        return data(
          await api.GET("/api/v1/groups/{groupId}/booking-requests", {
            params: { path, query: page },
          }),
        );
      }
      return data(await api.GET("/api/v1/me/booking-requests", { params: { query: page } }));
    },
    getNextPageParam: (page) => page.nextCursor ?? null,
  });
}

export function useBookingRequest(requestId: string) {
  const { api } = useSession();
  const scope = useScope();
  return useQuery({
    queryKey: ["bookings", "request", requestId, ...scope],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/booking-requests/{bookingRequestId}", {
          params: { path: { bookingRequestId: requestId } },
        }),
      ),
  });
}

/** After an answer or a cancellation: the requests, the calendars and the activities' places. */
function useBookingRefresh() {
  const client = useQueryClient();
  // Not waited for: the answer is given when the server has it.
  return () => {
    void client.invalidateQueries({ queryKey: ["bookings"] });
    void client.invalidateQueries({ queryKey: ["activity"] });
  };
}

export interface BookingAnswer {
  requestId: string;
  decision: "approve" | "approve_free" | "decline";
  reason?: string;
}

export function useDecideBooking() {
  const { api } = useSession();
  const refresh = useBookingRefresh();
  return useMutation({
    mutationFn: async ({ requestId, ...body }: BookingAnswer) => {
      await api.POST("/api/v1/booking-requests/{bookingRequestId}/decision", {
        params: { path: { bookingRequestId: requestId } },
        body,
      });
    },
    // Also after a lost race: what is taken has changed.
    onSettled: refresh,
  });
}

/** Withdraws or cancels a request, or one of its times. */
export function useCancelBooking() {
  const { api } = useSession();
  const refresh = useBookingRefresh();
  return useMutation({
    mutationFn: async (what: { requestId: string } | { bookingId: string }) => {
      if ("bookingId" in what) {
        await api.POST("/api/v1/bookings/{bookingId}/cancellation", {
          params: { path: { bookingId: what.bookingId } },
          body: {},
        });
      } else {
        await api.POST("/api/v1/booking-requests/{bookingRequestId}/cancellation", {
          params: { path: { bookingRequestId: what.requestId } },
          body: {},
        });
      }
    },
    onSettled: refresh,
  });
}
