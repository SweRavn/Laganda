// SPDX-License-Identifier: AGPL-3.0-only
// Pictures in an announcement's text in the app (P3.28 part B): shown where
// the text has them, from the phone without coverage too, and kept when the
// text is changed in the app's plain field.
import { withFallback } from "@laganda/i18n";
import type { AnnouncementDetail } from "@laganda/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { ComponentType } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import AnnouncementScreen from "../app/(app)/announcements/[clubId]/[announcementId].tsx";
import NewAnnouncementScreen from "../app/(app)/announcements/new.tsx";

const mockParams: Record<string, string> = {};
const mockApi: Record<string, jest.Mock> = {};
const mockKept: Record<string, string> = {};
jest.mock("expo-file-system", () => ({}));
jest.mock("expo-router", () => ({
  Stack: { Screen: () => null },
  Link: () => null,
  router: { push: () => undefined, back: () => undefined, replace: () => undefined },
  useLocalSearchParams: () => mockParams,
}));
jest.mock("../state/session.tsx", () => ({
  useSession: () => ({
    status: "signedIn",
    personId: "0199d2a0-0000-7000-8000-00000000000b",
    viewingAs: null,
    api: mockApi,
  }),
}));
jest.mock("./help.tsx", () => ({ HelpButton: () => null }));
jest.mock("../cache/training-pictures.ts", () => ({
  keptPicture: (_: string, id: string) => mockKept[id] ?? null,
  keepTrainingPictures: () => Promise.resolve(true),
}));
jest.mock("../app/+not-found.tsx", () => ({ __esModule: true, default: () => null }));

const at = (n: string) => `0199d2a0-0000-7000-8000-0000000000${n}`;
const [ME, CLUB, GROUP, NOTICE, MAP, NEW] = ["0b", "0c", "09", "10", "21", "22"].map(at) as [
  string,
  string,
  string,
  string,
  string,
  string,
];
const BODY = `Hitta hit:\n\n![Karta till hallen](picture:${MAP})\n\nVälkomna!`;
const picture = (id: string, over: object = {}) => ({
  id,
  status: "ready",
  width: 800,
  height: 400,
  images: { small: `https://files.example/${id}/480`, large: `https://files.example/${id}/1600` },
  ...over,
});
const detail = (over: object = {}) =>
  ({
    announcement: {
      id: NOTICE,
      clubId: CLUB,
      clubName: "Ängby IF",
      groupId: GROUP,
      groupName: "F2017",
      title: "Hallen",
      body: BODY,
      channels: ["board"],
      important: false,
      status: "sent",
      pinned: false,
      pinnedUntil: null,
      expiresAt: null,
      scheduledAt: null,
      sentAt: "2026-10-20T16:00:00Z",
      editedAt: null,
      sender: null,
      read: true,
      canManage: true,
    },
    audience: [],
    pictures: [picture(MAP)],
    ...over,
  }) as AnnouncementDetail;

let client: QueryClient;
function show(Shown: ComponentType, data: unknown) {
  client.setQueryData(["announcements", ME, "one", NOTICE], data);
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 800 },
        insets: { top: 0, left: 0, right: 0, bottom: 0 },
      }}
    >
      <QueryClientProvider client={client}>
        <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
          <Shown />
        </IntlProvider>
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
}

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: {
      queries: { staleTime: Infinity, gcTime: Infinity, retry: false },
      mutations: { gcTime: Infinity },
    },
  });
  Object.assign(mockParams, { clubId: CLUB, announcementId: NOTICE });
  for (const id of Object.keys(mockKept)) delete mockKept[id];
});
afterEach(() => client.clear());

const settled = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

it("shows a picture where the text has it, from the phone", async () => {
  mockKept[MAP] = "file:///cache/map.webp";
  show(AnnouncementScreen, detail());
  await settled();
  expect(screen.getByTestId(`training-picture-${MAP}`).props.accessibilityLabel).toBe(
    "Karta till hallen",
  );
  expect(screen.getByText("Välkomna!")).toBeTruthy();
  expect(screen.queryByText(/picture:/)).toBeNull();
});

it("says so when one is not here yet, and manages without the server's list", async () => {
  show(AnnouncementScreen, detail({ pictures: [picture(MAP), picture(NEW)] }));
  await settled();
  expect(screen.getByTestId(`picture-missing-${MAP}`)).toBeTruthy();
  screen.unmount();
  const { pictures: _pictures, ...old } = detail();
  show(AnnouncementScreen, old);
  expect(screen.getByText("Välkomna!")).toBeTruthy();
});

it("keeps the pictures when the text is changed in the plain field", async () => {
  mockApi.GET = jest.fn((path: string) =>
    Promise.resolve({
      data: path.includes("/announcements/")
        ? detail()
        : { items: [], nextCursor: null, groups: [], permissions: ["club.announcements.send"] },
      response: { ok: true },
    }),
  );
  mockApi.PATCH = jest.fn().mockResolvedValue({ data: {}, response: { ok: true } });
  show(NewAnnouncementScreen, detail());
  const field = await screen.findByTestId("field-announcement-body");
  expect(field.props.value).toBe(BODY);
  expect(screen.getByText(/En rad som börjar med !\[ är en bild/)).toBeTruthy();
  fireEvent.changeText(field, `${BODY} Kom i tid.`);
  fireEvent.press(screen.getByTestId("announcement-send"));
  await settled();
  const [, request] = mockApi.PATCH.mock.calls[0] as [string, { body: { body: string } }];
  expect(request.body.body).toBe(`${BODY} Kom i tid.`);
});
