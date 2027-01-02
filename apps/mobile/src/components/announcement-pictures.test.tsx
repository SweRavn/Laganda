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
jest.mock("expo-file-system", () => ({ UploadType: { BINARY_CONTENT: 0 } }));
jest.mock("expo-image-picker", () => ({
  requestCameraPermissionsAsync: () => Promise.resolve({ granted: true }),
  launchCameraAsync: () =>
    Promise.resolve({ canceled: false, assets: [{ uri: "file:///p.jpg", width: 40, height: 30 }] }),
}));
jest.mock("expo-image-manipulator", () => ({}));
const mockStore = new Map<string, unknown>();
jest.mock("../cache/account-cache.ts", () => ({
  keptTextDraft: (key: string) => mockStore.get(key) ?? null,
  keepTextDraft: (key: string, draft: unknown) =>
    mockStore.set(key, JSON.parse(JSON.stringify(draft))),
  dropTextDraft: (key: string) => mockStore.delete(key),
  keptTextPicture: (id: string) => mockStore.get(id) ?? null,
  dropTextPicture: (id: string) => mockStore.delete(id),
}));
const mockUploads: string[] = [];
let mockStatus = 200;
jest.mock("../api/match-notes-outbox.ts", () => ({
  temporaryFile: () => ({
    exists: false,
    createUploadTask: (url: string) => ({
      uploadAsync: () => {
        mockUploads.push(url);
        return Promise.resolve({ status: mockStatus });
      },
    }),
  }),
}));
const mockLocal = "0199d2a0-0000-7000-8000-0000000000ee";
jest.mock("../api/text-pictures.ts", () => ({
  ...jest.requireActual<object>("../api/text-pictures.ts"),
  keepPhoto: () => {
    mockStore.set(mockLocal, new Uint8Array([1, 2, 3]).buffer);
    return Promise.resolve({ id: mockLocal, size: 3 });
  },
}));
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
beforeEach(() => {
  mockStore.clear();
  mockUploads.length = 0;
  mockStatus = 200;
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

const answers = () => {
  mockApi.GET = jest.fn((path: string) =>
    Promise.resolve({
      data: path.includes("/announcements/")
        ? detail()
        : { items: [], nextCursor: null, groups: [], permissions: ["club.announcements.send"] },
      response: { ok: true },
    }),
  );
  mockApi.PATCH = jest.fn().mockResolvedValue({ data: {}, response: { ok: true } });
  mockApi.POST = jest.fn((path: string) =>
    Promise.resolve({
      data: path.endsWith("/uploaded")
        ? undefined
        : { pictureId: NEW, uploadUrl: "https://storage.example/up", headers: {} },
      response: { ok: true },
    }),
  );
};
const patched = () =>
  (mockApi.PATCH!.mock.calls as [string, { body: { body: string } }][]).map(([, r]) => r.body.body);

it("keeps the pictures when the text is changed in the plain field", async () => {
  answers();
  show(NewAnnouncementScreen, detail());
  const field = await screen.findByTestId("field-announcement-body");
  expect(field.props.value).toBe(BODY);
  expect(screen.getByText(/En rad som börjar med !\[ är en bild/)).toBeTruthy();
  fireEvent.changeText(field, `${BODY} Kom i tid.`);
  fireEvent.press(screen.getByTestId("announcement-send"));
  await settled();
  expect(patched()).toEqual([`${BODY} Kom i tid.`]);
  expect(mockStore.size).toBe(0);
});

it("has a picture from the camera, sent when the text is, and once", async () => {
  answers();
  mockStatus = 500;
  show(NewAnnouncementScreen, detail());
  fireEvent.press(await screen.findByTestId("announcement-body-picture"));
  fireEvent.press(screen.getByTestId("editor-picture-camera"));
  fireEvent.changeText(await screen.findByTestId("field-editor-picture-alt"), "Parkeringen");
  fireEvent.press(screen.getByTestId("editor-picture-done"));
  const line = (id: string) => `${BODY}\n\n![Parkeringen](picture:${id})\n`;
  expect(screen.getByTestId("field-announcement-body").props.value).toBe(line(mockLocal));
  // Nothing is sent before that, nor the text without its picture.
  expect(mockApi.POST).not.toHaveBeenCalled();
  fireEvent.press(screen.getByTestId("announcement-send"));
  expect(await screen.findByTestId("form-error")).toBeTruthy();
  expect(patched()).toEqual([]);
  mockStatus = 200;
  mockApi.PATCH!.mockRejectedValueOnce(new Error("offline"));
  fireEvent.press(screen.getByTestId("announcement-send"));
  await settled();
  fireEvent.press(screen.getByTestId("announcement-send"));
  await settled();
  expect(patched()).toEqual([line(NEW), line(NEW)]);
  // The one that failed, and then once.
  expect(mockUploads).toHaveLength(2);
  expect(mockApi.POST!.mock.calls.map(([path]: string[]) => path)).toEqual([
    "/api/v1/clubs/{clubId}/announcements/{announcementId}/pictures",
    "/api/v1/clubs/{clubId}/announcements/{announcementId}/pictures",
    "/api/v1/clubs/{clubId}/announcement-pictures/{pictureId}/uploaded",
  ]);
  expect(mockStore.size).toBe(0);
});

it("sends a picture again when the server may have dropped it since", async () => {
  answers();
  show(NewAnnouncementScreen, detail());
  fireEvent.press(await screen.findByTestId("announcement-body-picture"));
  fireEvent.press(screen.getByTestId("editor-picture-camera"));
  fireEvent.changeText(await screen.findByTestId("field-editor-picture-alt"), "Parkeringen");
  fireEvent.press(screen.getByTestId("editor-picture-done"));
  mockApi.PATCH!.mockRejectedValueOnce(new Error("offline"));
  fireEvent.press(screen.getByTestId("announcement-send"));
  await settled();
  expect(mockUploads).toHaveLength(1);
  const clock = jest.spyOn(Date, "now").mockReturnValue(Date.now() + 25 * 3_600_000);
  fireEvent.press(screen.getByTestId("announcement-send"));
  await settled();
  clock.mockRestore();
  expect(mockUploads).toHaveLength(2);
  expect(patched()).toHaveLength(2);
});

it("has what was written after the app was closed, and says when the text is another now", async () => {
  answers();
  show(NewAnnouncementScreen, detail());
  fireEvent.changeText(await screen.findByTestId("field-announcement-body"), "Halvvägs");
  expect(screen.queryByTestId("draft-restored")).toBeNull();
  screen.unmount();
  show(NewAnnouncementScreen, detail());
  expect((await screen.findByTestId("field-announcement-body")).props.value).toBe("Halvvägs");
  expect(screen.getByText(/Det här är det du höll på med. Det är inte sparat än\.$/)).toBeTruthy();
  screen.unmount();
  const now = detail();
  show(NewAnnouncementScreen, {
    ...now,
    announcement: { ...now.announcement, title: "Ny hall" },
  });
  expect(await screen.findByText(/texten har ändrats av någon/)).toBeTruthy();
  fireEvent.press(screen.getByTestId("draft-start-over"));
  expect(screen.getByTestId("field-announcement-body").props.value).toBe(BODY);
  expect(screen.queryByTestId("draft-restored")).toBeNull();
  expect(mockStore.size).toBe(0);
});
