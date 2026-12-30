// SPDX-License-Identifier: AGPL-3.0-only
// "Hämta matcher" in the app (P3.43 part A): paste, look, leave one out and
// say yes; the answers a leader gives; and the form of a match whose time is
// decided elsewhere.
import { withFallback } from "@laganda/i18n";
import type { MatchCalendar, MatchCalendarPreview } from "@laganda/shared";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { router } from "expo-router";
import type { ReactNode } from "react";
import { Linking } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import EditActivityScreen from "../app/(app)/activities/edit/[activityId].tsx";
import MatchCalendarsScreen from "../app/(app)/match-calendars/[groupId].tsx";

const mockId = "0199a000-0000-7000-8043-000000000001";
jest.mock("expo-router", () => ({
  Stack: Object.assign(() => null, { Screen: () => null }),
  router: { push: jest.fn(), back: jest.fn() },
  useLocalSearchParams: () => ({ groupId: mockId, activityId: mockId }),
}));

let mockItems: MatchCalendar[] = [];
let mockPreview: MatchCalendarPreview;
let mockError: unknown = null;
const mockLook = jest.fn();
const mockChange = jest.fn();
type Done = { onSuccess?: (result: unknown) => void };
jest.mock("../api/match-calendars.ts", () => ({
  useMatchCalendars: () => ({
    data: { timeZone: "Europe/Stockholm", items: mockItems },
    isRefetching: false,
    refetch: jest.fn(),
  }),
  usePreviewMatchCalendar: () => ({
    mutate: (body: unknown, done?: Done) => {
      mockLook(body);
      done?.onSuccess?.(mockPreview);
    },
    reset: jest.fn(),
    isPending: false,
    error: null,
  }),
  useChangeMatchCalendar: () => ({
    mutate: (change: unknown, done?: Done) => {
      mockChange(change);
      done?.onSuccess?.(undefined);
    },
    reset: jest.fn(),
    isPending: false,
    error: mockError,
  }),
}));

let mockActivity: Record<string, unknown>;
const mockUpdate = jest.fn();
jest.mock("../api/queries.ts", () => ({
  useActivity: () => ({ data: mockActivity }),
  useLocations: () => ({ data: [{ id: "hall", name: "Storhallen" }] }),
  useUpdateActivity: () => ({ mutate: mockUpdate, isPending: false, error: null }),
  useCallablePeople: () => ({ data: undefined }),
}));
jest.mock("../api/profiles.ts", () => ({
  useProfilesOf: () => ({ ready: true, kinds: [], fields: [], shows: undefined }),
}));
jest.mock("./place-check.tsx", () => ({
  PlaceCheck: () => null,
  usePlaceOptions: () => ({
    bookable: {},
    options: [
      { value: "hall", label: "Storhallen" },
      { value: "gym", label: "Gympasalen" },
    ],
  }),
  chosenPlace: (_: unknown, v: { locationId: string }) => v.locationId,
  placeOf: (value: string) => ({ locationId: value, spaceId: "" }),
}));

const wrapper = ({ children }: { children: ReactNode }) => (
  <SafeAreaProvider
    initialMetrics={{
      frame: { x: 0, y: 0, width: 400, height: 800 },
      insets: { top: 0, left: 0, right: 0, bottom: 0 },
    }}
  >
    <IntlProvider locale="sv" messages={withFallback("sv")} timeZone="UTC">
      {children}
    </IntlProvider>
  </SafeAreaProvider>
);

const PAGE = "https://matcher.example.org/match/1";
const entry = (more: Partial<MatchCalendar["entries"][number]>) => ({
  id: "e1",
  state: "linked" as const,
  waitingFor: null,
  activityId: "a1",
  home: "Storängens IF",
  away: "Norrby VK",
  startsAt: "2027-01-10T12:00:00Z",
  endsAt: "2027-01-10T13:30:00Z",
  place: "Storhallen",
  link: PAGE,
  missing: false,
  moved: null,
  existing: null,
  ...more,
});
const calendar = (entries: MatchCalendar["entries"]): MatchCalendar => ({
  id: "c1",
  groupId: mockId,
  host: "matcher.example.org",
  name: "matcher.example.org",
  checkedAt: "2027-01-01T12:00:00Z",
  failingSince: null,
  teamName: "Storängens IF",
  notUnderstood: 0,
  entries,
});
const match = (key: string, away: string) => ({
  key,
  home: "Storängens IF",
  away,
  homeAway: "home" as const,
  startsAt: "2027-01-10T12:00:00Z",
  endsAt: "2027-01-10T13:30:00Z",
  place: "Storhallen",
  locationName: null,
  existing: null,
});

beforeEach(() => {
  jest.clearAllMocks();
  mockItems = [];
  mockError = null;
  mockPreview = {
    token: "sealed",
    timeZone: "Europe/Stockholm",
    host: "matcher.example.org",
    name: "matcher.example.org",
    teamName: "Storängens IF",
    teamNames: ["Storängens IF", "Norrby VK"],
    matches: [match("k1", "Norrby VK"), match("k2", "Lerums VBK")],
    left: [{ title: "Slutspel", reason: "no_time" }],
  };
});

it("shows what a pasted link holds, and stores it only at the yes", async () => {
  render(<MatchCalendarsScreen />, { wrapper });
  expect(await screen.findByText(/Öppna lagets sida i/)).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText("Länk till kalendern"), " https://x.example/1 ");
  fireEvent.press(screen.getByTestId("match-calendar-show"));
  expect(mockLook).toHaveBeenCalledWith({ address: "https://x.example/1" });
  expect(mockChange).not.toHaveBeenCalled();

  expect(await screen.findAllByTestId("match-preview-match")).toHaveLength(2);
  expect(screen.getAllByText("10 jan. 2027 13:00 · hemma · Storhallen")).toHaveLength(2);
  fireEvent.press(screen.getByLabelText("Norrby VK"));
  expect(mockLook).toHaveBeenLastCalledWith({ token: "sealed", teamName: "Norrby VK" });
  fireEvent(screen.getByLabelText("Storängens IF – Lerums VBK"), "valueChange", false);
  fireEvent.press(screen.getByTestId("match-preview-connect"));
  expect(mockChange).toHaveBeenCalledWith({
    kind: "connect",
    token: "sealed",
    teamName: "Storängens IF",
    leaveOut: ["k2"],
  });
});

it("asks about what has to be answered, and says what a refusal means", async () => {
  mockError = { code: "match_calendar_asked_recently" };
  mockItems = [
    calendar([
      entry({ id: "gone", missing: true }),
      entry({
        id: "same",
        state: "waiting",
        waitingFor: "same_day",
        activityId: null,
        away: "Lerums VBK",
        existing: { id: "own", title: "Match mot Lerum", startsAt: "2027-01-10T10:00:00Z" },
      }),
      entry({
        id: "moved",
        away: "Kustens VK",
        moved: {
          at: "2027-01-01T12:00:00Z",
          fromStartsAt: "2027-01-09T12:00:00Z",
          fromPlace: null,
        },
      }),
    ]),
  ];
  const open = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
  render(<MatchCalendarsScreen />, { wrapper });
  expect(await screen.findByText(/Matchen finns inte längre i matcher.example.org/)).toBeTruthy();
  expect(
    screen.getByText("Är det samma match som Match mot Lerum 10 jan. 2027 11:00?"),
  ).toBeTruthy();
  expect(screen.getByText("Flyttad från 9 jan. 2027 13:00")).toBeTruthy();

  fireEvent.press(screen.getByTestId("match-calendar-cancel"));
  expect(mockChange).toHaveBeenLastCalledWith({
    kind: "decide",
    calendarId: "c1",
    entryId: "gone",
    decision: { action: "cancel" },
  });
  fireEvent.press(screen.getByTestId("match-calendar-link"));
  expect(mockChange).toHaveBeenLastCalledWith({
    kind: "decide",
    calendarId: "c1",
    entryId: "same",
    decision: { action: "link", activityId: "own" },
  });
  fireEvent.press(screen.getAllByTestId("match-page-link")[0]!);
  expect(open).toHaveBeenCalledWith(PAGE);
  fireEvent.press(screen.getByText("Storängens IF – Kustens VK"));
  expect(router.push).toHaveBeenCalledWith("/activities/a1");
});

it("leaves out what the calendar decides in the match's form, and lets it go", async () => {
  mockActivity = {
    id: mockId,
    clubId: "club",
    kind: "match",
    kindLabel: null,
    profileKind: null,
    title: "Match mot Norrby",
    startsAt: "2027-01-10T12:00:00Z",
    endsAt: "2027-01-10T13:30:00Z",
    allDay: false,
    timeZone: "Europe/Stockholm",
    opponent: "Norrby VK",
    homeAway: "home",
    competition: null,
    location: { id: "hall", name: "Storhallen" },
    locationText: null,
    responseMode: "none",
    groups: [{ id: "g1" }],
    seriesId: null,
    canManage: true,
    matchCalendar: {
      name: "matcher.example.org",
      link: PAGE,
      place: true,
      entry: { groupId: "g1", calendarId: "c1", entryId: "e1" },
    },
  };
  render(<EditActivityScreen />, { wrapper });
  expect(
    await screen.findByText("10 jan. 2027 13:00 · Norrby VK (hemma) · Storhallen"),
  ).toBeTruthy();
  for (const gone of ["Datum", "Starttid", "Motståndare", "Hemma eller borta", "Plats"]) {
    expect(screen.queryByLabelText(gone)).toBeNull();
  }
  // The rest is the team's, and what is sent has the calendar's time as it was.
  fireEvent.changeText(screen.getByLabelText("Rubrik"), "Hemmapremiär");
  fireEvent.press(screen.getByLabelText("Spara"));
  expect(mockUpdate).toHaveBeenCalledWith(
    expect.objectContaining({
      title: "Hemmapremiär",
      startsAt: "2027-01-10T12:00:00.000Z",
      locationId: "hall",
      opponent: "Norrby VK",
    }),
    expect.anything(),
  );
  fireEvent.press(screen.getByTestId("match-unlink"));
  expect(mockChange).toHaveBeenCalledWith({
    kind: "decide",
    calendarId: "c1",
    entryId: "e1",
    decision: { action: "leave_out" },
  });
  expect(router.back).toHaveBeenCalled();
});
