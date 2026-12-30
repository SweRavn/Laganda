// SPDX-License-Identifier: AGPL-3.0-only
// "Hjälp och support" and the clubs nearby in the app (P3.42 part A): who
// sees the way to the support and whom to ask instead, an older server
// without the list, the list with its steps, and what an empty one says.
import type { ApiClient } from "@laganda/api-client";
import { withFallback } from "@laganda/i18n";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { Linking } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import type { NearbyClub } from "../api/nearby-clubs.ts";
import NearbyClubsScreen from "../app/(app)/clubs/[clubId]/nearby.tsx";
import HelpAndSupportScreen from "../app/(app)/support.tsx";
import { ThemeProvider } from "../theme.ts";

const CLUB = "0199a000-0000-7000-8001-000000000001";
const OTHER = "0199a000-0000-7000-8001-000000000002";
const mockGET = jest.fn();
const mockApi = { GET: mockGET } as unknown as ApiClient;
jest.mock("../state/session.tsx", () => ({
  useSession: () => ({ personId: "me", viewingAs: null, api: mockApi }),
}));
const mockPush = jest.fn();
jest.mock("expo-router", () => ({
  router: { push: (href: string) => mockPush(href) as void },
  useLocalSearchParams: () => ({ clubId: "0199a000-0000-7000-8001-000000000001" }),
  Stack: { Screen: () => null },
  Link: () => null,
}));

const volleyball = { key: "volleyball", name: null };
const football = { key: "football", name: null };
const club = (values: Partial<NearbyClub>): NearbyClub => ({
  id: OTHER,
  name: "Havsviks Volleybollklubb",
  town: "Havsvik",
  country: "SE",
  distance: "under10",
  activities: [volleyball],
  publicPage: "havsviks-vk",
  contactEmail: null,
  ...values,
});

let client: QueryClient;
let clubs: { club: { id: string; name: string }; permissions: string[] }[];
let wards: { clubs: { id: string; name: string }[] }[];
let features: string[];
let list: Record<string, unknown>;
const open = jest.spyOn(Linking, "openURL");

const show = async (page: ReactNode) => {
  render(
    <QueryClientProvider client={client}>
      <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
        <ThemeProvider preference="light" look={null}>
          <SafeAreaProvider
            initialMetrics={{
              frame: { x: 0, y: 0, width: 390, height: 844 },
              insets: { top: 0, left: 0, right: 0, bottom: 0 },
            }}
          >
            {page}
          </SafeAreaProvider>
        </ThemeProvider>
      </IntlProvider>
    </QueryClientProvider>,
  );
  await act(async () => {
    await Promise.resolve();
  });
};

beforeEach(() => {
  clubs = [{ club: { id: CLUB, name: "SVK" }, permissions: ["club.read"] }];
  wards = [];
  features = ["clubs.nearby"];
  list = {
    ownActivities: [volleyball, football],
    activity: "volleyball",
    within: 100,
    placeKnown: true,
    items: [club({})],
    nextCursor: null,
  };
  mockPush.mockReset();
  open.mockReset().mockResolvedValue(true);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  mockGET.mockReset().mockImplementation((path: string) =>
    Promise.resolve({
      data: path.endsWith("/nearby-clubs")
        ? list
        : path.endsWith("/me/wards")
          ? { wards }
          : path.endsWith("/me/clubs")
            ? { clubs }
            : path.endsWith("/meta/client")
              ? { features, apps: {} }
              : { id: CLUB, name: "SVK" },
    }),
  );
});

describe("help and support", () => {
  it("leads a member to the help, the club and the clubs nearby, not to the support", async () => {
    await show(<HelpAndSupportScreen />);
    fireEvent.press(await screen.findByTestId(`support-ask-${CLUB}`));
    expect(mockPush).toHaveBeenLastCalledWith(`/clubs/${CLUB}`);
    fireEvent.press(await screen.findByTestId(`support-nearby-${CLUB}`));
    expect(mockPush).toHaveBeenLastCalledWith(`/clubs/${CLUB}/nearby`);
    fireEvent.press(screen.getByTestId("support-help"));
    expect(mockPush).toHaveBeenLastCalledWith("/help");
    expect(screen.queryByTestId("support-write")).toBeNull();
  });

  it("opens the support on the web for whoever may write to it, and whom to ask in a child's club", async () => {
    clubs[0]!.permissions = ["club.read", "club.support.manage"];
    wards = [{ clubs: [{ id: OTHER, name: "IKN" }] }];
    await show(<HelpAndSupportScreen />);
    fireEvent.press(await screen.findByTestId(`support-write-${CLUB}`));
    expect(open).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`/clubs/${CLUB}/support/new$`)),
    );
    expect(screen.queryByTestId(`support-ask-${CLUB}`)).toBeNull();
    expect(await screen.findByTestId(`support-ask-${OTHER}`)).toBeTruthy();
  });

  it("has the help and a way to a club for somebody without one", async () => {
    clubs = [];
    await show(<HelpAndSupportScreen />);
    expect(await screen.findByText("Du är inte med i någon förening här än.")).toBeTruthy();
    expect(screen.queryByTestId("support-ask")).toBeNull();
    fireEvent.press(screen.getByTestId("support-find"));
    expect(mockPush).toHaveBeenLastCalledWith("/join/find");
  });

  it("does not offer the clubs nearby where the server has no such list", async () => {
    features = [];
    await show(<HelpAndSupportScreen />);
    expect(await screen.findByTestId(`support-ask-${CLUB}`)).toBeTruthy();
    expect(screen.queryByTestId(`support-nearby-${CLUB}`)).toBeNull();
  });
});

describe("clubs nearby", () => {
  it("lists the clubs with a step, and asks again with one tap", async () => {
    await show(<NearbyClubsScreen />);
    expect(await screen.findByText("Havsvik · Under 10 km")).toBeTruthy();
    expect(screen.getByText("Gemensamt: Volleyboll")).toBeTruthy();
    fireEvent.press(screen.getByText("Webbplatsen för Havsviks Volleybollklubb"));
    expect(open).toHaveBeenCalledWith(expect.stringMatching(/\/c\/havsviks-vk$/));
    fireEvent.press(screen.getByText("Inom 25 km"));
    fireEvent.press(screen.getByText("Fotboll"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockGET).toHaveBeenLastCalledWith("/api/v1/clubs/{clubId}/nearby-clubs", {
      params: { path: { clubId: CLUB }, query: { within: "25", activity: "football" } },
    });
  });

  it("says what to do when nothing is found, and whom to ask about the place", async () => {
    list = { ...list, items: [], placeKnown: false };
    await show(<NearbyClubsScreen />);
    expect(await screen.findByTestId("nearby-empty")).toBeTruthy();
    expect(screen.getByTestId("nearby-no-place")).toBeTruthy();
    expect(screen.getByText("En administratör i föreningen kan välja det.")).toBeTruthy();
    expect(screen.queryByTestId("nearby-choose")).toBeNull();
    screen.unmount();
    client.clear();
    clubs[0]!.permissions = ["club.read", "club.settings.update"];
    await show(<NearbyClubsScreen />);
    fireEvent.press(await screen.findByTestId("nearby-choose"));
    expect(open).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`/clubs/${CLUB}/settings#nearby$`)),
    );
  });
});
