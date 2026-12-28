// SPDX-License-Identifier: AGPL-3.0-only
// The help inside the app (P3.14 part C): a page and the search, kept on the
// phone and shown without coverage; blocks of a newer server left out; a
// page that the server does not have.

import { withFallback } from "@laganda/i18n";
import NetInfo from "@react-native-community/netinfo";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import { KEEP_HELP_AFTER_MS, useKeepHelp } from "./api/help.ts";
import HelpPageScreen from "./app/(app)/help/[page].tsx";
import HelpScreen from "./app/(app)/help/index.tsx";
import { keepHelp, readKeptHelp } from "./cache/help.ts";

let mockParams: Record<string, string> = {};
const mockPush = jest.fn();
jest.mock("expo-router", () => ({
  Stack: { Screen: () => null },
  router: { push: (href: string) => mockPush(href) as unknown },
  useLocalSearchParams: () => mockParams,
}));
jest.mock("./state/session.tsx", () => ({
  useSession: () => ({ personId: "me", viewingAs: null, api: {} }),
}));
jest.mock("./state/club.tsx", () => ({ useCurrentClub: () => ({ club: { club: { id: "c" } } }) }));
jest.mock("./api/queries.ts", () => ({ useMyPermissions: () => ({ data: mockPermissions }) }));
const mockPermissions = {
  permissions: [],
  groups: [{ groupId: "g", permissions: ["activity.responses.read"] }],
};

const text = (value: string) => [{ type: "text", text: value }];
const page = (id: string, title: string, updated = "2026-12-28") => ({
  id,
  locale: "sv",
  title,
  summary: "En mening.",
  guides: ["leader"],
  permissions: [{ id: "activity.attendance.manage", name: "Föra och rätta närvaro" }],
  related: [{ id: "chat", title: "Så fungerar chatten" }],
  updated,
  blocks: [
    { type: "heading", level: 2, section: "open", children: text("Öppna listan") },
    { type: "list", ordered: true, items: [text("Öppna aktiviteten"), text("Tryck")] },
    { type: "hologram", children: text("Från framtiden") },
    {
      type: "paragraph",
      children: [{ type: "help", page: "chat", section: null, children: text("Läs om chatten") }],
    },
    { type: "note", children: text("Du markerar") },
  ],
});
const entry = (id: string, title: string, updated = "2026-12-28") => ({
  id,
  title,
  summary: "En mening.",
  keywords: [],
  sections: [],
  updated,
});
const guide = (id: string, title: string, permissions: string[], pages: string[]) => ({
  id,
  title,
  text: "",
  permissions,
  pages,
});
const INDEX = {
  locale: "sv",
  guides: [
    guide("member", "Medlem", [], ["chat"]),
    guide("leader", "Ledare", ["activity.responses.read"], ["take-attendance"]),
    guide("treasurer", "Kassör", ["club.fees.manage"], ["send-fees"]),
  ],
  pages: [
    entry("chat", "Så fungerar chatten"),
    entry("take-attendance", "Så tar du närvaro"),
    entry("send-fees", "Skicka fakturor"),
  ],
};

const mockFetch = jest.fn();
const served: Record<string, unknown> = {};
beforeEach(() => {
  jest.clearAllMocks();
  onlineManager.setOnline(true);
  mockParams = {};
  for (const key of Object.keys(served)) delete served[key];
  mockFetch.mockImplementation((url: string) => {
    const path = url.replace(/^https?:\/\/[^/]+/, "");
    return Promise.resolve(
      path in served
        ? { ok: true, status: 200, json: () => Promise.resolve(served[path]) }
        : { ok: false, status: 404 },
    );
  });
  global.fetch = mockFetch;
});

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
async function show(node: ReactNode) {
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 0, left: 0, right: 0, bottom: 0 },
      }}
    >
      <QueryClientProvider client={new QueryClient()}>
        <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
          {node}
        </IntlProvider>
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
  await settle();
}

describe("a help page", () => {
  it("is fetched without a word about the reader, shown and kept", async () => {
    mockParams = { page: "take-attendance" };
    served["/help/sv/take-attendance.json"] = page("take-attendance", "Så tar du närvaro");
    await show(<HelpPageScreen />);
    expect(await screen.findByText("Så tar du närvaro")).toBeTruthy();
    expect(screen.getByText("• Föra och rätta närvaro")).toBeTruthy();
    expect(screen.queryByText("Från framtiden")).toBeNull();
    fireEvent.press(screen.getByText("Läs om chatten"));
    expect(mockPush).toHaveBeenCalledWith("/help/chat");
    expect(mockFetch.mock.calls[0]).toEqual([
      expect.stringMatching(/\/help\/sv\/take-attendance\.json$/),
      { headers: { accept: "application/json" } },
    ]);
    expect(readKeptHelp("sv/take-attendance")).not.toBeNull();
  });

  it("opens from the phone without coverage", async () => {
    keepHelp("sv/kept", { at: Date.now(), content: page("kept", "Sparad sida") });
    onlineManager.setOnline(false);
    mockParams = { page: "kept" };
    await show(<HelpPageScreen />);
    expect(await screen.findByText("Sparad sida")).toBeTruthy();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("says when the server has no such page", async () => {
    mockParams = { page: "nowhere" };
    await show(<HelpPageScreen />);
    expect(await screen.findByTestId("help-missing")).toBeTruthy();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});

describe("all the help", () => {
  it("has the reader's own guides first and searches on the phone", async () => {
    served["/help/sv/index.json"] = INDEX;
    await show(<HelpScreen />);
    expect(await screen.findByText("För dig")).toBeTruthy();
    // The first guide is open.
    expect(screen.getByText("Så tar du närvaro")).toBeTruthy();
    expect(screen.queryByText("Skicka fakturor")).toBeNull();
    fireEvent.changeText(screen.getByTestId("help-query"), "faktura");
    fireEvent.press(screen.getByText("Skicka fakturor"));
    expect(mockPush).toHaveBeenCalledWith("/help/send-fees");
    fireEvent.changeText(screen.getByTestId("help-query"), "xyzzy");
    expect(screen.getByText("Inget svar hittades")).toBeTruthy();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });
});

describe("keeping the help", () => {
  const Keep = () => {
    useKeepHelp("sv");
    return null;
  };
  // Not while the app starts: nothing until the time has passed.
  const showAndWait = async () => {
    jest.useFakeTimers();
    try {
      const shown = show(<Keep />);
      await jest.advanceTimersByTimeAsync(1_000);
      await shown;
      expect(fetched()).toEqual([]);
      await act(() => jest.advanceTimersByTimeAsync(KEEP_HELP_AFTER_MS));
    } finally {
      jest.useRealTimers();
    }
  };
  const fetched = () =>
    mockFetch.mock.calls.map(([url]) => (url as string).replace(/^https?:\/\/[^/]+/, ""));

  it("fetches the reader's guides on Wi-Fi, only what has changed", async () => {
    jest.spyOn(NetInfo, "fetch").mockResolvedValue({ type: "wifi" } as never);
    keepHelp("sv/index", { at: 0, content: INDEX });
    keepHelp("sv/chat", { at: Date.now(), content: page("chat", "Så fungerar chatten") });
    keepHelp("sv/take-attendance", {
      at: Date.now(),
      content: page("take-attendance", "Gammal", "2026-01-01"),
    });
    served["/help/sv/index.json"] = INDEX;
    served["/help/sv/take-attendance.json"] = page("take-attendance", "Så tar du närvaro");
    await showAndWait();
    expect(fetched()).toEqual(["/help/sv/index.json", "/help/sv/take-attendance.json"]);
  });

  it("fetches nothing over the mobile network", async () => {
    jest.spyOn(NetInfo, "fetch").mockResolvedValue({ type: "cellular" } as never);
    await showAndWait();
    expect(fetched()).toEqual([]);
  });
});
