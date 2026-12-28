// SPDX-License-Identifier: AGPL-3.0-only
// A place with its map (P3.30 part C): the text always, the map when asked
// for, and a sentence when any part of it is missing. The library's native
// part is a stand-in; the emulator draws the real one (maestro/48-place-map.yaml).

import type { CurrentMap } from "@laganda/shared";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type * as ReactModule from "react";
import { AccessibilityInfo, Linking, TurboModuleRegistry } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import sv from "../../../../packages/i18n/messages/sv.json";
import EventScreen from "../app/(app)/events/[eventId].tsx";
import { PlaceDetails } from "./place-map.tsx";

interface DrawnProps {
  mapStyle: {
    glyphs?: string;
    transition?: object;
    sources: Record<string, { url?: string; data?: unknown }>;
    layers: { id: string; type: string }[];
  };
  dragPan: boolean;
  attribution: boolean;
  logo: boolean;
  onDidFinishRenderingMapFully: () => void;
  onDidFailLoadingMap: () => void;
}
let mockDrawn: DrawnProps | null = null;
let mockCamera: Record<string, unknown> | null = null;
let mockThrows = false;
const mockQuery = jest.fn<Promise<unknown[]>, [{ layers: string[] }]>();
const mockZoomTo = jest.fn();
const mockEaseTo = jest.fn();
const mockLogLevel = jest.fn();
const mockOnLog = jest.fn<undefined, [() => boolean]>();
jest.mock("@maplibre/maplibre-react-native", () => {
  const { useImperativeHandle } = jest.requireActual<typeof ReactModule>("react");
  return {
    LogManager: {
      setLogLevel: (level: string) => mockLogLevel(level) as unknown,
      onLog: (handler: () => boolean) => mockOnLog(handler),
    },
    Map: ({
      ref,
      children,
      ...props
    }: DrawnProps & { ref: ReactModule.Ref<unknown>; children: ReactModule.ReactNode }) => {
      if (mockThrows) throw new Error("no view");
      mockDrawn = props;
      useImperativeHandle(ref, () => ({
        getZoom: () => Promise.resolve(18.5),
        queryRenderedFeatures: mockQuery,
      }));
      return children;
    },
    Camera: ({ ref, ...props }: { ref: ReactModule.Ref<unknown> }) => {
      mockCamera = props;
      useImperativeHandle(ref, () => ({ zoomTo: mockZoomTo, easeTo: mockEaseTo }));
      return null;
    },
  };
});

const mockGET = jest.fn();
const mockApi = { GET: mockGET };
jest.mock("../state/session.tsx", () => ({
  useSession: () => ({ api: mockApi, personId: "0199a000-0000-7000-8000-000000000001" }),
}));
jest.mock("expo-router", () => ({
  Stack: { Screen: () => null },
  useRouter: () => ({ push: jest.fn() }),
  useLocalSearchParams: () => ({ eventId: "0199a000-0000-7000-8006-000000000001" }),
}));
jest.mock("../app/+not-found.tsx", () => ({ __esModule: true, default: () => null }));

const MAP: NonNullable<CurrentMap["map"]> = {
  path: "/maps/files/map-20261227-0123456789ab.pmtiles",
  glyphs: "/api/v1/maps/glyphs/0123456789ab/{fontstack}/{range}.pbf",
  date: "2026-12-27",
  countries: ["SE", "NO"],
  bounds: [4, 55, 31, 71],
  maxZoom: 15,
};
const PLACE = {
  id: "0199a000-0000-7000-8005-000000000001",
  name: "Norrbackahallen",
  street: "Hallvägen 2",
  postalCode: "831 00",
  city: "Norrbacka",
  directions: "Ingång från parkeringen.",
  latitude: 63.1791999,
  longitude: 14.6357,
  mapUrl: "https://www.openstreetmap.org/?mlat=63.1792&mlon=14.6357",
} as Parameters<typeof PlaceDetails>[0]["place"];

const nativePart = jest.spyOn(TurboModuleRegistry, "get");
const openUrl = jest.spyOn(Linking, "openURL");
const answer = (map: CurrentMap["map"]) =>
  mockGET.mockImplementation(() =>
    Promise.resolve({ data: { map }, response: { ok: true, status: 200 } }),
  );

const newClient = () => new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
function show(place = PLACE, client = newClient()) {
  render(
    <IntlProvider locale="sv" messages={sv} timeZone="Europe/Stockholm">
      <QueryClientProvider client={client}>
        <PlaceDetails place={place} linkTestID="activity-map" />
      </QueryClientProvider>
    </IntlProvider>,
  );
  return client;
}
const press = () => fireEvent.press(screen.getByTestId("place-map-toggle"));

/** The text of the place, which stands whatever happens to the map. */
function expectText() {
  for (const text of ["Norrbackahallen", "Hallvägen 2, 831 00 Norrbacka", PLACE.directions!])
    expect(screen.getByText(text)).toBeTruthy();
  expect(screen.getByTestId("activity-map")).toBeTruthy();
}
async function expectSentence() {
  expect(
    await screen.findByText("Kartan kunde inte visas. Adressen och vägbeskrivningen gäller ändå."),
  ).toBeTruthy();
  expect(screen.queryByTestId("place-map-source")).toBeNull();
  expect(screen.getByText("Visa karta")).toBeTruthy();
  expectText();
}

beforeEach(() => {
  mockDrawn = null;
  mockCamera = null;
  mockThrows = false;
  mockQuery.mockReset().mockResolvedValue([{}]);
  mockGET.mockReset();
  mockZoomTo.mockReset();
  mockEaseTo.mockReset();
  answer(MAP);
  nativePart.mockReset().mockReturnValue({});
  openUrl.mockReset().mockResolvedValue(true);
});
afterEach(() => {
  onlineManager.setOnline(true);
  jest.useRealTimers();
});

describe("a place", () => {
  it("is text and a link, and asks for no map until somebody does", () => {
    show();
    expectText();
    expect(mockGET).not.toHaveBeenCalled();
    expect(mockDrawn).toBeNull();
    fireEvent.press(screen.getByTestId("activity-map"));
    expect(openUrl).toHaveBeenCalledWith(PLACE.mapUrl);
  });

  it("without coordinates has no map button", () => {
    show({ ...PLACE, latitude: null, longitude: null, mapUrl: null });
    expect(screen.getByText("Norrbackahallen")).toBeTruthy();
    expect(screen.queryByTestId("place-map-toggle")).toBeNull();
    expect(screen.queryByTestId("activity-map")).toBeNull();
  });
});

describe("the map of a place", () => {
  it("is ours, with the place in the middle and the same in words", async () => {
    show();
    press();
    expect(await screen.findByLabelText("Karta över Norrbackahallen")).toBeTruthy();
    expect(mockGET.mock.calls).toEqual([["/api/v1/maps/current"]]);
    const { sources, glyphs, layers } = mockDrawn!.mapStyle;
    expect(sources.map!.url).toMatch(
      /^pmtiles:\/\/https:\/\/[^/]+\/maps\/files\/map-20261227-0123456789ab\.pmtiles$/,
    );
    expect(glyphs).toMatch(/^https:\/\/[^/]+\/api\/v1\/maps\/glyphs\/0123456789ab\//);
    expect(sources.place!.data).toEqual({ type: "Point", coordinates: [14.6357, 63.1792] });
    expect(layers.at(-1)!.id).toBe("place");
    expect(mockCamera).toMatchObject({
      initialViewState: { center: [14.6357, 63.1792], zoom: 15 },
      maxBounds: MAP.bounds,
    });
    expect(
      screen.getByText("Norrbackahallen är utmärkt: latitud 63.1792, longitud 14.6357."),
    ).toBeTruthy();
    expectText();
  });

  it("names OpenStreetMap on the map, with a link", async () => {
    show();
    press();
    fireEvent.press(await screen.findByRole("link", { name: "© OpenStreetMap contributors" }));
    expect(openUrl).toHaveBeenCalledWith("https://www.openstreetmap.org/copyright");
    expect(mockDrawn).toMatchObject({ attribution: false, logo: false });
  });

  it("logs nothing", async () => {
    show();
    press();
    await screen.findByTestId("place-map-source");
    expect(mockLogLevel).toHaveBeenCalledWith("none");
    expect(mockOnLog.mock.calls[0]![0]()).toBe(true);
  });

  it("is drawn only when something of the file is on it", async () => {
    show();
    press();
    await screen.findByTestId("place-map-drawing");
    // Without the file the library has finished too: with the pin on nothing.
    mockQuery.mockResolvedValueOnce([]);
    await act(async () => {
      mockDrawn!.onDidFinishRenderingMapFully();
      await Promise.resolve();
    });
    expect(screen.queryByTestId("place-map-drawn")).toBeNull();
    const { layers } = mockQuery.mock.calls[0]![0];
    expect(layers).toContain("land");
    expect(layers).not.toContain("place");
    expect(layers).not.toContain("ground");
    act(() => mockDrawn!.onDidFinishRenderingMapFully());
    expect(await screen.findByTestId("place-map-drawn")).toBeTruthy();
  });

  it("has buttons for what the fingers do", async () => {
    show();
    press();
    fireEvent.press(await screen.findByRole("button", { name: "Zooma in" }));
    await act(async () => Promise.resolve());
    // Not beyond the closest there is.
    expect(mockZoomTo).toHaveBeenLastCalledWith(19, { duration: 250 });
    fireEvent.press(screen.getByRole("button", { name: "Zooma ut" }));
    await act(async () => Promise.resolve());
    expect(mockZoomTo).toHaveBeenLastCalledWith(17.5, { duration: 250 });
    fireEvent.press(screen.getByRole("button", { name: "Tillbaka till platsen" }));
    expect(mockEaseTo).toHaveBeenCalledWith({
      center: [14.6357, 63.1792],
      zoom: 15,
      duration: 250,
    });
  });

  it("jumps where the phone says to reduce motion", async () => {
    jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValueOnce(true);
    show();
    press();
    const back = await screen.findByTestId("place-map-back");
    await act(async () => Promise.resolve());
    fireEvent.press(back);
    expect(mockEaseTo).toHaveBeenCalledWith(expect.objectContaining({ duration: 0 }));
    expect(mockDrawn!.mapStyle.transition).toEqual({ duration: 0, delay: 0 });
  });

  it("goes away again, and opens the second time without asking", async () => {
    show();
    press();
    await screen.findByTestId("place-map-source");
    fireEvent.press(screen.getByText("Dölj kartan"));
    expect(screen.queryByTestId("place-map-source")).toBeNull();
    press();
    await screen.findByTestId("place-map-source");
    expect(mockGET).toHaveBeenCalledTimes(1);
  });

  it("has no names from a server without letters, instead of nothing", async () => {
    const { glyphs: _, ...older } = MAP;
    answer(older);
    show();
    press();
    await screen.findByTestId("place-map-source");
    expect(mockDrawn!.mapStyle.glyphs).toBeUndefined();
    expect(mockDrawn!.mapStyle.layers.some((l) => l.type === "symbol")).toBe(false);
  });
});

describe("without a map, the sentence and the page as it was", () => {
  it("in an app without the library's native part, which is then not loaded", async () => {
    nativePart.mockReturnValue(null);
    show();
    press();
    await expectSentence();
    expect(mockGET).not.toHaveBeenCalled();
    expect(mockDrawn).toBeNull();
  });

  it("when the server has no map file", async () => {
    answer(null);
    show();
    press();
    await expectSentence();
  });

  it("when the place is outside the map", async () => {
    answer({ ...MAP, bounds: [4, 55, 10, 60] });
    show();
    press();
    await expectSentence();
  });

  it("when there is no connection, unless the map was asked for before", async () => {
    onlineManager.setOnline(false);
    mockGET.mockRejectedValue(new TypeError("Network request failed"));
    const client = show();
    press();
    await expectSentence();
    client.setQueryData(["meta", "map"], { map: MAP }, { updatedAt: 1 });
    press();
    expect(await screen.findByTestId("place-map-source")).toBeTruthy();
  });

  it("when the library cannot draw", async () => {
    mockThrows = true;
    const quiet = jest.spyOn(console, "error").mockImplementation(() => undefined);
    show();
    press();
    await expectSentence();
    quiet.mockRestore();
  });

  it("when the style is refused", async () => {
    show();
    press();
    await screen.findByTestId("place-map-source");
    act(() => mockDrawn!.onDidFailLoadingMap());
    await expectSentence();
  });

  it("when nothing has been drawn in twenty seconds", async () => {
    show();
    press();
    await screen.findByTestId("place-map-drawing");
    fireEvent.press(screen.getByText("Dölj kartan"));
    jest.useFakeTimers();
    press();
    await act(async () => jest.advanceTimersByTimeAsync(100));
    expect(screen.getByTestId("place-map-drawing")).toBeTruthy();
    await act(async () => jest.advanceTimersByTimeAsync(20_000));
    jest.useRealTimers();
    await expectSentence();
  });
});

describe("an event", () => {
  const event = {
    id: "0199a000-0000-7000-8006-000000000001",
    clubId: "0199a000-0000-7000-8001-000000000001",
    title: "Vårcupen",
    timeZone: "Europe/Stockholm",
    startsAt: "2099-05-01T08:00:00Z",
    endsAt: "2099-05-01T15:00:00Z",
    registrationClosesAt: "2099-04-20T21:59:00Z",
    status: "published",
    location: null,
    locationText: null,
    counts: { confirmed: 0, waiting: 0, placesLeft: null },
    mine: [],
  };
  const open = async (more: object) => {
    mockGET.mockImplementation((path: string) =>
      path === "/api/v1/events/{eventId}"
        ? Promise.resolve({ data: { ...event, ...more } })
        : Promise.reject(new Error("not here")),
    );
    render(
      <SafeAreaProvider
        initialMetrics={{
          frame: { x: 0, y: 0, width: 390, height: 844 },
          insets: { top: 0, left: 0, right: 0, bottom: 0 },
        }}
      >
        <IntlProvider locale="sv" messages={sv} timeZone="Europe/Stockholm">
          <QueryClientProvider client={newClient()}>
            <EventScreen />
          </QueryClientProvider>
        </IntlProvider>
      </SafeAreaProvider>,
    );
    await screen.findByTestId("event-screen");
  };

  it("says where as an activity does, with the map's button", async () => {
    await open({ location: PLACE });
    expect(screen.getByText("Hallvägen 2, 831 00 Norrbacka")).toBeTruthy();
    expect(screen.getByText("Ingång från parkeringen.")).toBeTruthy();
    expect(screen.getByTestId("place-map-toggle")).toBeTruthy();
    expect(screen.getByTestId("event-map")).toBeTruthy();
  });

  it("with a place in words has the words alone", async () => {
    await open({ locationText: "Vid bron" });
    expect(screen.getByText("Vid bron")).toBeTruthy();
    expect(screen.queryByTestId("event-place")).toBeNull();
  });
});
