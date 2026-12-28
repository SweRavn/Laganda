// SPDX-License-Identifier: AGPL-3.0-only
// Sponsors on a page in the app (P3.12): the logos have their room, a light
// one stands on white in the dark, a tap opens the sponsor's own address and
// nothing else, nothing at all is shown without an answer, and what one
// person was shown is never shown to whom they act for.
import type { ApiClient } from "@laganda/api-client";
import { withFallback } from "@laganda/i18n";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Linking, StyleSheet } from "react-native";
import { IntlProvider } from "use-intl";

import { ThemeProvider } from "../theme.ts";
import { SponsorRow } from "./sponsor-row.tsx";

const CLUB = "0199a000-0000-7000-8001-000000000001";
const GROUP = "0199a000-0000-7000-8002-000000000001";
let mockViewingAs: string | null = null;
const mockGET = jest.fn();
const mockApi = { GET: mockGET } as unknown as ApiClient;
jest.mock("../state/session.tsx", () => ({
  useSession: () => ({ personId: "me", viewingAs: mockViewingAs, api: mockApi }),
}));

const logo = (id: string) => ({
  id,
  small: `https://files.example/${id}-128`,
  large: `https://files.example/${id}-512`,
  width: 512,
  height: 128,
});
const BYGG = {
  name: "Exempelbygg",
  website: "https://bygg.example/",
  level: "main",
  logo: logo("light"),
  darkLogo: logo("dark"),
};
const BAGERI = { ...BYGG, name: "Bageriet", level: "partner", logo: logo("bread"), darkLogo: null };
const GIVARE = { ...BYGG, name: "En givare", website: null, logo: null, darkLogo: null };

let client: QueryClient;
const page = (theme: "light" | "dark") => (
  <QueryClientProvider client={client}>
    <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
      <ThemeProvider preference={theme} look={null}>
        <SponsorRow clubId={CLUB} groupId={GROUP} />
      </ThemeProvider>
    </IntlProvider>
  </QueryClientProvider>
);
const settle = () => act(() => jest.advanceTimersByTimeAsync(50));
const show = async (theme: "light" | "dark" = "light") => {
  render(page(theme));
  await settle();
};
const image = (id: string) =>
  screen.getByTestId(`sponsor-logo-${id}`, { includeHiddenElements: true });

beforeEach(() => {
  jest.useFakeTimers();
  mockViewingAs = null;
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mockGET.mockReset().mockResolvedValue({ data: { items: [BYGG, BAGERI, GIVARE] } });
});
afterEach(() => {
  jest.useRealTimers();
});

describe("the sponsors on a page", () => {
  it("have their room before the files have come, the largest sponsor the largest", async () => {
    await show();
    expect(mockGET).toHaveBeenCalledWith("/api/v1/clubs/{clubId}/sponsors/shown", {
      params: { path: { clubId: CLUB }, query: { groupId: GROUP } },
    });
    expect(screen.getAllByTestId("sponsor")).toHaveLength(3);
    expect(StyleSheet.flatten(image("light").props.style)).toMatchObject({
      width: 176,
      height: 44,
    });
    expect(StyleSheet.flatten(image("bread").props.style)).toMatchObject({
      width: 128,
      height: 32,
    });
    expect(screen.getByText("En givare")).toBeTruthy();
    expect(screen.queryByText("Exempelbygg")).toBeNull();
  });

  it("open the sponsor's own address, with nothing added, and say whose it is", async () => {
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
    await show();
    fireEvent.press(screen.getByLabelText(/Exempelbygg/));
    expect(open.mock.calls).toEqual([["https://bygg.example/"]]);
    // A tap is told to nobody.
    expect(mockGET).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole("link")).toHaveLength(2);
  });

  it("have the logo for dark backgrounds, or the light one on white", async () => {
    await show("dark");
    expect(image("dark")).toBeTruthy();
    expect(screen.queryByTestId("sponsor-logo-light", { includeHiddenElements: true })).toBeNull();
    const plates = JSON.stringify(screen.toJSON()).match(/"backgroundColor":"#ffffff"/g);
    expect(plates).toHaveLength(1);
  });

  it("show the name when the file cannot be loaded", async () => {
    await show();
    fireEvent(image("light"), "error", { nativeEvent: {} });
    expect(screen.getByText("Exempelbygg")).toBeTruthy();
  });

  it("leave no room without an answer, or when the server says none", async () => {
    mockGET.mockRejectedValue(new Error("offline"));
    await show();
    expect(screen.toJSON()).toBeNull();
    screen.unmount();
    client.clear();
    mockGET.mockResolvedValue({ data: { items: [] } });
    await show();
    expect(screen.toJSON()).toBeNull();
  });

  it("are asked for again for whom one acts for, whatever the phone has kept", async () => {
    await show();
    expect(screen.getByTestId("sponsors")).toBeTruthy();
    mockViewingAs = "child";
    mockGET.mockResolvedValue({ data: { items: [] } });
    screen.rerender(page("light"));
    expect(screen.toJSON()).toBeNull();
    await settle();
    expect(screen.toJSON()).toBeNull();
    expect(mockGET).toHaveBeenCalledTimes(2);
  });
});
