// SPDX-License-Identifier: AGPL-3.0-only
// "Film" on a match in the app (P4.1 part A): a player reads only that it
// cannot be filmed, a leader what is missing; what is said before filming and,
// once a day, before watching; and a film never starts by itself.
import { withFallback } from "@laganda/i18n";
import type { FilmList } from "@laganda/shared";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Alert, type AlertButton } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import FilmsScreen from "../app/(app)/films/[activityId].tsx";
import { appSettings } from "../cache/settings.ts";

const MATCH = "0199a000-0000-7000-8001-000000000001";
const FILM = "0199a000-0000-7000-8002-000000000001";
let mockFilms: FilmList;
const mockAdd = jest.fn(() => Promise.resolve());
const mockWatch = jest.fn(() => Promise.resolve({ url: "https://films.test/1.mp4?X=1" }));
const mockChange = jest.fn();
const mockLaunch = jest.fn();
const mockProtect = jest.fn();
jest.mock("expo-router", () => ({
  Stack: { Screen: () => null },
  router: { push: jest.fn() },
  useLocalSearchParams: () => ({ activityId: MATCH }),
}));
jest.mock("@react-native-community/netinfo", () => ({
  __esModule: true,
  NetInfoStateType: { wifi: "wifi", ethernet: "ethernet", none: "none" },
  default: { addEventListener: () => () => undefined, fetch: jest.fn() },
  useNetInfo: () => ({ type: "cellular", details: {} }),
}));
jest.mock("expo-image-picker", () => ({
  VideoExportPreset: { H264_1280x720: 6 },
  requestCameraPermissionsAsync: () => Promise.resolve({ granted: true }),
  launchCameraAsync: (options: unknown) => mockLaunch(options) as unknown,
}));
jest.mock("expo-video", () => {
  const player = { status: "readyToPlay", play: jest.fn(), addListener: () => ({ remove() {} }) };
  return {
    useVideoPlayer: (_url: string, setup: (p: typeof player) => void) => {
      setup(player);
      return player;
    },
    VideoView: () => null,
  };
});
jest.mock("./protect-screen.ts", () => ({
  useProtectScreen: (...args: unknown[]) => mockProtect(...args) as unknown,
}));
jest.mock("../state/session.tsx", () => ({ useSession: () => ({ personId: "me" }) }));
jest.mock("../api/queries.ts", () => ({
  useActivity: () => ({
    data: {
      id: MATCH,
      title: "Mot Kalmarby",
      startsAt: "2026-12-20T13:00:00Z",
      timeZone: "Europe/Stockholm",
      groups: [{ id: "g", name: "F2012" }],
    },
  }),
}));
let mockWaiting: unknown[] = [];
jest.mock("../api/films.ts", () => ({
  useFilms: () => ({ data: mockFilms, dataUpdatedAt: Date.now() }),
  useLocalFilms: () => ({
    films: mockWaiting,
    add: mockAdd,
    remove: jest.fn(),
    allowMobile: jest.fn(),
  }),
  useWatchFilm: () => ({ mutateAsync: mockWatch, isPending: false, isError: false }),
  useChangeFilm: () => ({ mutate: mockChange, isPending: false, error: null }),
  useAskOpponent: () => ({ mutate: jest.fn(), isPending: false, error: null }),
  useOpponents: () => ({ data: undefined, isFetching: false, error: null }),
}));

const list = (over: Partial<FilmList> = {}): FilmList => ({
  on: true,
  kind: "match",
  canFilm: true,
  windowOpen: true,
  keepDays: 90,
  check: null,
  agreement: null,
  items: [],
  ...over,
});
const film = (over: Partial<FilmList["items"][number]> = {}): FilmList["items"][number] => ({
  id: FILM,
  madeBy: null,
  mine: false,
  createdAt: "2026-12-20T14:00:00Z",
  seconds: 95,
  hasSound: false,
  keepUntil: "2027-03-20",
  state: "ready",
  stillUrl: null,
  canWatch: true,
  canTakeDown: false,
  look: null,
  ...over,
});
const metrics = {
  frame: { x: 0, y: 0, width: 360, height: 780 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};
const show = (films: FilmList, on: { rerender?: typeof render } = {}) => {
  mockFilms = films;
  return (on.rerender ?? render)(
    <SafeAreaProvider initialMetrics={metrics}>
      <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
        <FilmsScreen />
      </IntlProvider>
    </SafeAreaProvider>,
  );
};
let alerts: { title: string; buttons: AlertButton[] }[];
beforeEach(() => {
  jest.clearAllMocks();
  mockWaiting = [];
  alerts = [];
  appSettings.setFilmTold("");
  jest
    .spyOn(Alert, "alert")
    .mockImplementation(
      (title, _text, buttons) => void alerts.push({ title, buttons: buttons ?? [] }),
    );
});

it("tells a player only that the match cannot be filmed", () => {
  show(list({ canFilm: false }));
  expect(screen.getByTestId("films-cannot")).toHaveTextContent("Matchen kan inte filmas.");
  expect(screen.queryByTestId("film-open")).toBeNull();
  expect(screen.queryByTestId("film-check")).toBeNull();
  expect(screen.queryByTestId("film-ask")).toBeNull();
});

it("tells a leader what is missing, and offers to ask the opponents", () => {
  show(
    list({
      canFilm: false,
      check: {
        missing: ["people", "opponent"],
        refusing: [{ displayName: "Maja" }, { displayName: null }],
        learningAge: 13,
      },
    }),
  );
  expect(screen.queryByTestId("films-cannot")).toBeNull();
  expect(screen.getByText("Ska inte filmas: Maja")).toBeOnTheScreen();
  expect(screen.getByText("1 person ska inte filmas")).toBeOnTheScreen();
  expect(screen.getByTestId("film-check-opponent")).toBeOnTheScreen();
  expect(screen.getByTestId("film-link")).toBeOnTheScreen();
});

it("says who will see the film before the camera opens, and keeps it without sound", async () => {
  mockLaunch.mockResolvedValue({
    canceled: false,
    assets: [
      { uri: "file:///c/1.mov", mimeType: "video/quicktime", duration: 12_300, fileSize: 9 },
    ],
  });
  show(list());
  fireEvent.press(screen.getByTestId("film-open"));
  expect(screen.getByText("Alla som var med och lagets ledare ser filmen.")).toBeOnTheScreen();
  expect(mockLaunch).not.toHaveBeenCalled();
  fireEvent.press(screen.getByTestId("film-start"));
  await screen.findByTestId("film-open");
  expect(mockLaunch).toHaveBeenCalledWith(
    expect.objectContaining({
      mediaTypes: ["videos"],
      videoMaxDuration: 600,
      videoExportPreset: 6,
    }),
  );
  expect(mockAdd).toHaveBeenCalledWith({
    uri: "file:///c/1.mov",
    contentType: "video/quicktime",
    seconds: 12,
    sound: false,
  });
});

it("starts a film only at a tap, and reminds the first time of the day", async () => {
  show(list({ items: [film()] }));
  expect(mockWatch).not.toHaveBeenCalled();
  fireEvent.press(screen.getByTestId("film-watch"));
  expect(mockWatch).not.toHaveBeenCalled();
  expect(alerts.map((a) => a.title)).toEqual(["Innan du tittar"]);
  await act(async () => {
    alerts[0]!.buttons[0]!.onPress!();
    await Promise.resolve();
  });
  expect(mockWatch).toHaveBeenCalledWith(FILM);
  // Kept out of recordings of the screen where the phone can.
  expect(mockProtect).toHaveBeenCalledWith(true, `film-${FILM}`);
  screen.unmount();

  show(list({ items: [film()] }));
  await act(async () => {
    fireEvent.press(screen.getByTestId("film-watch"));
    await Promise.resolve();
  });
  expect(alerts).toHaveLength(1);
  expect(mockWatch).toHaveBeenCalledTimes(2);
});

it("lets a leader show a hidden film only after looking", () => {
  const check = { missing: [], refusing: [], learningAge: 13 };
  const hidden = (seen: string, underAge = 0) => {
    const look = {
      ...{ refusing: [{ displayName: "Maja" }], underAge, seen },
      ...{ opponent: false, reason: false, removalAsked: false },
    };
    return list({ check, items: [film({ state: "hidden", canTakeDown: true, look })] });
  };
  const view = show(hidden("first"));
  fireEvent.press(screen.getByTestId("film-keep"));
  expect(mockChange).not.toHaveBeenCalled();
  fireEvent(screen.getByTestId("film-looked"), "valueChange", true);
  // Somebody more while the leader looked: what was ticked was not for them.
  show(hidden("second", 2), view as never);
  expect(screen.getByText("2 personer är under 13 år")).toBeOnTheScreen();
  fireEvent.press(screen.getByTestId("film-keep"));
  expect(mockChange).not.toHaveBeenCalled();
  fireEvent(screen.getByTestId("film-looked"), "valueChange", true);
  fireEvent.press(screen.getByTestId("film-keep"));
  expect(mockChange).toHaveBeenCalledWith({ kind: "keep", filmId: FILM, seen: "second" }, {});
  fireEvent.press(screen.getByTestId("film-take-down"));
  expect(mockChange).toHaveBeenCalledTimes(1);
  act(() => alerts[0]!.buttons[1]!.onPress!());
  expect(mockChange).toHaveBeenLastCalledWith({ kind: "takeDown", filmId: FILM }, {});
});

it("shows what waits on the phone and why", () => {
  const waiting = { id: "w", size: 40_000_000, sentBytes: 0, mobile: false, refused: null };
  mockWaiting = [waiting, { ...waiting, id: "r", refused: "film_too_late" }];
  show(list());
  expect(screen.getByText("Väntar på wifi")).toBeOnTheScreen();
  expect(screen.getByText("Filmen är 40 MB.")).toBeOnTheScreen();
  expect(screen.getByText(/Kunde inte skickas: Tiden för det är över/)).toBeOnTheScreen();
});
