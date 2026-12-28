// SPDX-License-Identifier: AGPL-3.0-only
// Facility booking in the app (P3.15 part C): the place in the activity form
// with its check, a day of a place, and requests with their answers.
import { withFallback } from "@laganda/i18n";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { ReactElement, ReactNode } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import type { BookingCalendar } from "../api/bookings.ts";
import type { Location, Schemas } from "../api/queries.ts";
import RequestScreen from "../app/(app)/booking-requests/[requestId].tsx";
import RequestsScreen from "../app/(app)/clubs/[clubId]/booking-requests.tsx";
import FacilitiesScreen from "../app/(app)/facilities/[clubId].tsx";
import { ActivityForm } from "./activity-form.tsx";
import { activityBody, newActivityValues } from "./activity-logic.ts";
import { spaceDay, spanOnDay, weekOf } from "./booking-day.ts";
import { ActivityPlaceStatus } from "./bookings.tsx";

const CLUB = "0199a000-0000-7000-8001-000000000001";
const HALL = "0199a000-0000-7000-8010-000000000001";
const PLACE = "0199a000-0000-7000-8011-000000000001";
const WHOLE = "0199a000-0000-7000-8012-000000000001";
const COURT = "0199a000-0000-7000-8012-000000000002";
const OTHER = "0199a000-0000-7000-8012-000000000003";
const REQUEST = "0199a000-0000-7000-8013-000000000001";
const ZONE = "Europe/Stockholm";

const mockPush = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => {
  const Stack = Object.assign(() => null, { Screen: () => null });
  return {
    Stack,
    Link: ({ children }: { children: ReactNode }) => children,
    router: { push: (href: string): void => void mockPush(href) },
    useLocalSearchParams: () => mockParams,
    useFocusEffect: () => undefined,
  };
});
type Call = [string, { params: object; body: object }];
const mockApi = { GET: jest.fn(), POST: jest.fn<Promise<unknown>, Call>() };
jest.mock("../state/session.tsx", () => ({
  useSession: () => ({ status: "signedIn", personId: "me", viewingAs: null, api: mockApi }),
}));

const spaces = [
  { id: WHOLE, name: "Hela hallen", units: [1, 2] },
  { id: COURT, name: "Bana 1", units: [1] },
  { id: OTHER, name: "Bana 2", units: [2] },
];
const place = {
  id: PLACE,
  locationId: HALL,
  name: "Strandvikens sporthall",
  unitCount: 2,
  slotMinutes: 30,
  membersMayRent: false,
  freeCancelDays: 7,
  spaces,
};
const places = {
  timeZone: ZONE,
  items: [place],
  canManage: true,
  canDecide: true,
  canRead: true,
  waiting: 2,
  groups: [],
};
const senior = { kind: "group", groupId: CLUB, groupName: "Herr senior" };
const rented = { kind: "person", groupId: null, groupName: null };
const item = (
  id: string,
  space: (typeof spaces)[number],
  startsAt: string,
  endsAt: string,
  over = {},
) => ({
  bookingId: id,
  requestId: null,
  space,
  startsAt,
  endsAt,
  status: "confirmed",
  purpose: "training",
  takenBy: senior,
  ...over,
});
// Tuesday 12 January 2027, UTC+1.
const calendar: BookingCalendar = {
  place,
  timeZone: ZONE,
  days: [
    { date: "2027-01-12", opens: "07:00", closes: "22:00" },
    { date: "2027-01-13", opens: null, closes: null },
  ],
  items: [
    item("b2", spaces[2]!, "2027-01-12T18:00:00Z", "2027-01-12T19:00:00Z", {
      takenBy: rented,
      purpose: "private",
    }),
    item("b1", spaces[1]!, "2027-01-12T17:00:00Z", "2027-01-12T18:30:00Z"),
    item("b3", spaces[1]!, "2027-01-12T08:00:00Z", "2027-01-12T09:00:00Z", {
      status: "requested",
      requestId: REQUEST,
    }),
  ],
  unbooked: [],
};

let client: QueryClient;
const show = (ui: ReactElement) =>
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 360, height: 740 },
        insets: { top: 0, left: 0, right: 0, bottom: 0 },
      }}
    >
      <QueryClientProvider client={client}>
        <IntlProvider locale="sv" messages={withFallback("sv")} timeZone={ZONE}>
          {ui}
        </IntlProvider>
      </QueryClientProvider>
    </SafeAreaProvider>,
  );

beforeEach(() => {
  mockPush.mockReset();
  mockApi.GET.mockReset();
  mockApi.POST.mockReset();
  mockApi.GET.mockReturnValue(new Promise(() => undefined));
  mockParams = {};
  client = new QueryClient({
    defaultOptions: {
      queries: { staleTime: Infinity, gcTime: Infinity, retry: false },
      mutations: { gcTime: Infinity },
    },
  });
  client.setQueryData(["entitlements", CLUB, "me", "self"], {
    features: { facility_booking: true },
  });
  client.setQueryData(["bookings", CLUB, "places", "me", "self"], places);
});
afterEach(() => client.clear());

const titles = { training: "Träning", match: "Match", meeting: "Möte", other: "Övrigt" };
const values = {
  ...newActivityValues(new Date("2027-01-11T10:00:00Z"), ZONE, titles),
  locationId: HALL,
};

describe("a day of a space", () => {
  it("is taken when something has any of its units, in the order of the day", () => {
    const rows = (space: string) =>
      spaceDay(calendar, "2027-01-12", space).rows.map((r) => `${r.kind} ${r.from}–${r.to}`);
    expect(rows(WHOLE)).toEqual([
      "free 07:00–18:00",
      "taken 18:00–19:30",
      "taken 19:00–20:00",
      "free 20:00–22:00",
    ]);
    expect(rows(OTHER)).toEqual(["free 07:00–19:00", "taken 19:00–20:00", "free 20:00–22:00"]);
    expect(spaceDay(calendar, "2027-01-13", WHOLE)).toEqual({ hours: null, rows: [] });
  });

  it("cuts what goes on past midnight, and finds the week", () => {
    const night = { startsAt: "2027-01-12T21:00:00Z", endsAt: "2027-01-13T01:00:00Z" };
    expect(spanOnDay(night, "2027-01-12", ZONE)).toEqual({ from: "22:00", to: "24:00" });
    expect(spanOnDay(night, "2027-01-13", ZONE)).toEqual({ from: "00:00", to: "02:00" });
    expect(spanOnDay(night, "2027-01-14", ZONE)).toBeNull();
    expect(weekOf("2027-01-17", 1)).toEqual({ from: "2027-01-18", to: "2027-01-24" });
  });
});

describe("the place of an activity", () => {
  const body = (v: typeof values, ...rest: [boolean, object?, typeof values?]) => {
    const [clear, bookable = {}, before] = rest;
    const result = activityBody(v, ZONE, titles, clear, bookable as never, before);
    return "body" in result ? result.body : {};
  };
  const bookable = { [HALL]: { wholeId: WHOLE } };

  it("sends the part that is chosen, and all of a bookable place as null", () => {
    expect(body({ ...values, spaceId: COURT }, false, bookable)).toMatchObject({ spaceId: COURT });
    expect(body(values, false, bookable)).toMatchObject({ locationId: HALL, spaceId: null });
    // A place without booking, or an unchanged one, says nothing about parts.
    expect(body(values, false)).not.toHaveProperty("spaceId");
    const had = { ...values, spaceId: COURT };
    expect(body(had, true, bookable, had)).not.toHaveProperty("spaceId");
    expect(body(values, true, bookable, had)).toMatchObject({ spaceId: null });
  });

  it("says that it is taken, and takes a suggestion with one tap", async () => {
    jest.useFakeTimers();
    mockApi.POST.mockResolvedValue({
      data: {
        problem: null,
        direct: true,
        times: [
          {
            date: "2027-01-12",
            startsAt: "2027-01-12T17:00:00Z",
            endsAt: "2027-01-12T18:30:00Z",
            free: false,
            collisions: [
              {
                startsAt: "2027-01-12T17:00:00Z",
                endsAt: "2027-01-12T19:00:00Z",
                spaceName: "Hela hallen",
                takenBy: senior,
              },
            ],
          },
        ],
        suggestions: [
          {
            spaceId: COURT,
            spaceName: "Bana 1",
            date: "2027-01-12",
            startTime: "20:00",
            endTime: "21:30",
          },
        ],
      },
      response: { ok: true, status: 200 },
    });
    const submit = jest.fn<undefined, [Record<string, unknown>, string[]]>();
    show(
      <ActivityForm
        clubId={CLUB}
        initial={values}
        timeZone={ZONE}
        locations={[{ id: HALL, name: place.name } as Location]}
        submitLabel="Skapa"
        busy={false}
        error={null}
        onSubmit={submit}
      />,
    );
    await act(() => jest.advanceTimersByTimeAsync(400));
    expect(mockApi.POST).toHaveBeenCalledTimes(1);
    expect(mockApi.POST.mock.calls[0]![1].body).toMatchObject({
      spaceId: WHOLE,
      date: "2027-01-12",
      startTime: "18:00",
      endTime: "19:30",
    });
    await act(() => jest.advanceTimersByTimeAsync(10));
    expect(screen.getByTestId("place-check-taken")).toBeTruthy();
    expect(screen.getByText("18:00–20:00: Herr senior (Hela hallen)")).toBeTruthy();
    fireEvent.press(screen.getByTestId(`place-suggestion-${COURT}`));
    // It can be saved whatever is said.
    fireEvent.press(screen.getByTestId("activity-submit"));
    expect(submit.mock.calls[0]![0]).toMatchObject({
      locationId: HALL,
      spaceId: COURT,
      startsAt: "2027-01-12T19:00:00.000Z",
    });
    jest.useRealTimers();
  });

  it("tells everyone that it is not confirmed, and only the leader why", () => {
    const activity = (canManage: boolean, over = {}) =>
      ({
        timeZone: ZONE,
        canManage,
        location: { name: place.name },
        placeBooking: {
          status: "unconfirmed",
          spaceName: null,
          requestId: null,
          kept: null,
          collisions: [],
          ...over,
        },
      }) as unknown as Schemas["ActivityDetail"];
    const view = show(<ActivityPlaceStatus activity={activity(false)} />);
    expect(screen.getByText("Platsen är inte bekräftad")).toBeTruthy();
    expect(screen.queryByTestId("activity-place-request")).toBeNull();
    view.unmount();
    show(
      <ActivityPlaceStatus
        activity={activity(true, { status: "taken", spaceName: "Bana 1", requestId: REQUEST })}
      />,
    );
    fireEvent.press(screen.getByTestId("activity-place-request"));
    expect(mockPush).toHaveBeenCalledWith(`/booking-requests/${REQUEST}`);
  });
});

describe("the calendar of a day", () => {
  it("shows the cached day at once, and nobody who rents", () => {
    mockParams = { clubId: CLUB, date: "2027-01-12" };
    client.setQueryData(
      ["bookings", CLUB, "calendar", PLACE, "2027-01-11", "me", "self"],
      calendar,
    );
    show(<FacilitiesScreen />);
    expect(screen.getByText("18:00–19:30 Herr senior")).toBeTruthy();
    expect(screen.getByText("19:00–20:00 Uthyrt")).toBeTruthy();
    expect(screen.getByTestId("facility-waiting")).toBeTruthy();
    fireEvent.press(screen.getByTestId(`facility-space-${OTHER}`));
    expect(screen.queryByText("18:00–19:30 Herr senior")).toBeNull();
    fireEvent.press(screen.getByTestId("facility-later"));
    expect(screen.getByText("Stängt")).toBeTruthy();
    fireEvent.press(screen.getByTestId("facility-requests"));
    expect(mockPush).toHaveBeenCalledWith(`/clubs/${CLUB}/booking-requests`);
  });
});

const summary = (id: string, taken: number | undefined) => ({
  id,
  clubId: CLUB,
  timeZone: ZONE,
  place: { id: PLACE, name: place.name },
  space: { id: COURT, name: "Bana 1" },
  takenBy: senior,
  renter: null,
  requestedBy: null,
  purpose: "training",
  status: "requested",
  firstStartsAt: "2027-01-12T17:00:00Z",
  lastEndsAt: "2027-01-12T18:30:00Z",
  times: 1,
  confirmed: 0,
  ...(taken === undefined ? {} : { taken }),
  createdAt: "2027-01-01T10:00:00Z",
  decidedAt: null,
});

describe("requests", () => {
  it("are approved with a swipe only when nothing is in the way", async () => {
    mockParams = { clubId: CLUB };
    mockApi.POST.mockResolvedValue({ data: undefined, response: { ok: true, status: 204 } });
    client.setQueryData(["bookings", "requests", { clubId: CLUB }, true, "me", "self"], {
      pages: [
        { items: [summary("r1", 0), summary("r2", 1), summary("r3", undefined)], nextCursor: null },
      ],
      pageParams: [null],
    });
    show(<RequestsScreen />);
    const actions = (id: string) =>
      (screen.getByTestId(`booking-request-${id}`).props.accessibilityActions ?? []) as {
        name: string;
      }[];
    expect(actions("r1").map((a) => a.name)).toEqual(["approve"]);
    expect(actions("r2")).toEqual([]);
    expect(actions("r3")).toEqual([]);
    fireEvent(screen.getByTestId("booking-request-r1"), "accessibilityAction", {
      nativeEvent: { actionName: "approve" },
    });
    await waitFor(() => expect(mockApi.POST).toHaveBeenCalledTimes(1));
    expect(mockApi.POST.mock.calls[0]![1]).toEqual({
      params: { path: { bookingRequestId: "r1" } },
      body: { decision: "approve" },
    });
    await waitFor(() => expect(screen.getByTestId("booking-answered")).toBeTruthy());
  });

  it("are declined only with a reason, and the free times approved apart", async () => {
    mockParams = { requestId: REQUEST };
    mockApi.POST.mockResolvedValue({ data: undefined, response: { ok: true, status: 204 } });
    const time = (id: string, collisions: unknown[]) => ({
      id,
      startsAt: "2027-01-12T17:00:00Z",
      endsAt: "2027-01-12T18:30:00Z",
      status: "requested",
      collisions,
      canCancel: true,
      freeUntil: "2027-01-05T17:00:00Z",
    });
    client.setQueryData(["bookings", "request", REQUEST, "me", "self"], {
      ...summary(REQUEST, 1),
      times: 2,
      note: null,
      reason: null,
      canDecide: true,
      canCancel: true,
      bookings: [
        time("t1", []),
        time("t2", [{ startsAt: "", endsAt: "", spaceName: "Hela hallen", takenBy: rented }]),
      ],
    });
    show(<RequestScreen />);
    expect(screen.getByText("Godkänn de lediga (1)")).toBeTruthy();
    expect(screen.getByText(/Uthyrt/)).toBeTruthy();
    fireEvent.press(screen.getByTestId("booking-decline"));
    expect(mockApi.POST).not.toHaveBeenCalled();
    fireEvent.press(screen.getByTestId("booking-approve"));
    await waitFor(() => expect(mockApi.POST).toHaveBeenCalledTimes(1));
    expect(mockApi.POST.mock.calls[0]![1].body).toEqual({ decision: "approve_free" });
  });
});
