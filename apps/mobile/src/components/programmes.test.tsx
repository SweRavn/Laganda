// SPDX-License-Identifier: AGPL-3.0-only
// Training programmes in the app (P3.38): the list and a programme from what
// the phone has, also without coverage; "Eget program" for whoever may not
// open it; writing one with sets as people write them, and pictures after who
// is in them; and a choice between two versions, never made by the app.
import { type ApiClient } from "@laganda/api-client";
import { withFallback } from "@laganda/i18n";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { ReactElement } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import {
  programmeKey,
  registerProgrammes,
  saveProgramme,
  sendProgrammes,
  unsentMedia,
  unsentProgrammes,
} from "../api/programme-outbox.ts";
import ProgrammeScreen from "../app/(app)/my-training/programmes/[programmeId].tsx";
import EditProgrammeScreen from "../app/(app)/my-training/programmes/edit/[programmeId].tsx";
import ProgrammesScreen from "../app/(app)/my-training/programmes/index.tsx";
import NewProgrammeScreen from "../app/(app)/my-training/programmes/new.tsx";
import { keptWorkoutDraft, openAccountCache, wipeAccountCache } from "../cache/account-cache.ts";

const mockMe = "0199d2a0-0000-7000-8000-00000000000b";
const CHILD = "0199d2a0-0000-7000-8000-00000000000c";
const PROGRAMME = "0199d2a0-0000-7000-8000-0000000000a1";
const OTHER = "0199d2a0-0000-7000-8000-0000000000a2";
let mockParams: Record<string, string> = {};
let mockIds = 0;
const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn() };
const mockApi = { GET: jest.fn(), POST: jest.fn(), PUT: jest.fn(), DELETE: jest.fn() };
const mockCamera = jest.fn();
jest.mock("expo-router", () => ({
  router: {
    push: (to: string) => mockRouter.push(to) as unknown,
    replace: (to: string) => mockRouter.replace(to) as unknown,
    back: () => mockRouter.back() as unknown,
  },
  useLocalSearchParams: () => mockParams,
  useFocusEffect: () => undefined,
}));
jest.mock("expo-crypto", () => ({
  randomUUID: () => `0199d2a0-0000-4000-8000-${String(++mockIds).padStart(12, "0")}`,
  getRandomBytes: (n: number) => new Uint8Array(n),
}));
jest.mock("@react-native-community/netinfo", () => ({
  __esModule: true,
  NetInfoStateType: { wifi: "wifi", ethernet: "ethernet", none: "none", cellular: "cellular" },
  useNetInfo: () => ({ type: "cellular", details: {} }),
  default: {
    fetch: () => Promise.resolve({ type: "cellular", details: {} }),
    addEventListener: () => () => undefined,
  },
}));
jest.mock("expo-image-picker", () => ({
  VideoExportPreset: { H264_1280x720: 6 },
  requestCameraPermissionsAsync: () => Promise.resolve({ granted: true }),
  launchCameraAsync: (options: unknown) => mockCamera(options) as unknown,
  launchImageLibraryAsync: (options: unknown) => mockCamera(options) as unknown,
}));
jest.mock("../state/session.tsx", () => ({
  useSession: () => ({ personId: mockMe, viewingAs: null, api: mockApi }),
}));
jest.mock("../app/+not-found.tsx", () => ({
  __esModule: true,
  default: () =>
    jest
      .requireActual<{ createElement: (t: unknown, p: object) => unknown }>("react")
      .createElement("View", { testID: "not-found" }),
}));
jest.mock("../api/outbox.ts", () => ({ usePendingWrites: () => [] }));
jest.mock("../api/my-training.ts", () => ({
  useMyExercises: () => ({
    data: {
      items: [{ id: "e1", name: "Knäböj", fromLibrary: false, last: { startedAt: "", sets: [] } }],
    },
  }),
}));
jest.mock("../cache/programme-media.ts", () => ({
  keepUnsentMedia: () => Promise.resolve(5_000_000),
  unsentMediaFile: () => ({ uri: "file:///own" }),
  keptProgrammeMedia: () => null,
  keepProgrammeMedia: () => Promise.resolve(),
  fetchProgrammeMedia: () => Promise.resolve(),
  keepOnlyProgrammeMedia: () => undefined,
  wipeProgrammeMedia: () => undefined,
}));

const session = (id: string, title: string, over: object = {}) => ({
  ...{ id, title, form: "gym", week: null, weekday: null, text: "", exercises: [] },
  ...over,
});
const squat = {
  ...{
    id: "0199d2a0-0000-4000-8000-0000000000e1",
    name: "Knäböj",
    library: null,
    text: "Håll **ryggen** rak.",
    media: [],
  },
  sets: Array.from({ length: 3 }, () => ({
    ...{ reps: 10, weightG: 20_000, seconds: null, distanceM: null },
  })),
  links: [{ url: "https://example.com/film", caption: "Så gör man" }],
};
const programme = (over: object = {}) => ({
  ...{ id: PROGRAMME, personId: mockMe, clientId: PROGRAMME, revision: 1, media: [], done: [] },
  ...{ audience: "self", canManage: true, canAddMedia: true, updatedAt: "2026-12-20T10:00:00Z" },
  content: {
    title: "Vår",
    text: "Tre pass i veckan.",
    sessions: [
      session("0199d2a0-0000-4000-8000-0000000000f2", "Vecka två", { week: 2 }),
      session("0199d2a0-0000-4000-8000-0000000000f1", "Ben", {
        ...{ week: 1, weekday: 1, exercises: [squat] },
      }),
    ],
  },
  ...over,
});
const item = (over: object = {}) => ({
  ...{ id: PROGRAMME, title: "Vår", sessions: 2, lastDoneAt: null, canOpen: true },
  updatedAt: "2026-12-20T10:00:00Z",
  ...over,
});
let list: Record<string, unknown>;
let there: ReturnType<typeof programme>;
let client: QueryClient;
const secure = {
  get: () => Promise.resolve(null),
  set: () => Promise.resolve(),
  delete: () => Promise.resolve(),
};

const show = (screenOf: ReactElement) =>
  render(
    <QueryClientProvider client={client}>
      <SafeAreaProvider
        initialMetrics={{
          frame: { x: 0, y: 0, width: 390, height: 844 },
          insets: { top: 0, left: 0, right: 0, bottom: 0 },
        }}
      >
        <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
          {screenOf}
        </IntlProvider>
      </SafeAreaProvider>
    </QueryClientProvider>,
  );
const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const type = (id: string, text: string) => fireEvent.changeText(screen.getByTestId(id), text);

beforeEach(async () => {
  mockParams = {};
  jest.clearAllMocks();
  list = { personId: mockMe, canManage: true, canAddMedia: true, items: [item()] };
  there = programme();
  mockApi.GET.mockImplementation((path: string) =>
    Promise.resolve({ data: path.endsWith("training-programmes") ? list : there }),
  );
  client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      // Else a timer keeps the tests from ending.
      mutations: { gcTime: Infinity },
    },
  });
  registerProgrammes(client, mockApi as unknown as ApiClient);
  for (const key of ["programmesOutbox", "programmeMediaOutbox"]) {
    client.setMutationDefaults([key], { mutationFn: () => Promise.resolve() });
  }
  await openAccountCache(mockMe, secure);
});
afterEach(async () => {
  client.clear();
  onlineManager.setOnline(true);
  await wipeAccountCache(mockMe, secure);
});

describe("the list", () => {
  it("shows the programmes and one that is not sent yet", async () => {
    saveProgramme(client, mockMe, {
      ...{ key: OTHER, id: null, clientId: OTHER, personId: mockMe, base: null, from: null },
      content: { title: "Sommar", text: "", sessions: [] },
    });
    show(<ProgrammesScreen />);
    await waitFor(() => expect(screen.getAllByTestId("programme-row")).toHaveLength(2));
    const [waiting, saved] = screen.getAllByTestId("programme-row");
    expect(waiting).toHaveTextContent(/Sommar.*Sparat i telefonen/);
    expect(saved).toHaveTextContent(/Vår.*2 pass/);
    fireEvent.press(saved!);
    expect(mockRouter.push).toHaveBeenCalledWith(`/my-training/programmes/${PROGRAMME}`);
  });

  it("says only that there is one to a guardian of somebody from 13", async () => {
    mockParams = { personId: CHILD };
    list = {
      ...{ personId: CHILD, canManage: false, canAddMedia: false },
      items: [item({ title: null, sessions: null, canOpen: false })],
    };
    show(<ProgrammesScreen />);
    const row = await screen.findByTestId("programme-row");
    expect(row).toHaveTextContent("Eget program");
    fireEvent.press(row);
    expect(mockRouter.push).not.toHaveBeenCalled();
    expect(screen.queryByTestId("programme-new")).toBeNull();
    expect(mockApi.GET).toHaveBeenCalledWith(expect.any(String), {
      params: { query: { personId: CHILD } },
    });
  });
});

describe("a programme", () => {
  beforeEach(() => {
    mockParams = { programmeId: PROGRAMME };
  });

  it("is there without coverage, by week and day, and its session can be started", async () => {
    client.setQueryData(programmeKey(mockMe, PROGRAMME), there);
    onlineManager.setOnline(false);
    show(<ProgrammeScreen />);
    expect(await screen.findByText("Tre pass i veckan.")).toBeTruthy();
    const weeks = screen.getAllByTestId("programme-week");
    expect(weeks[0]).toHaveTextContent(/Vecka 1.*Ben.*Måndag/);
    expect(weeks[1]).toHaveTextContent(/Vecka 2.*Vecka två/);
    expect(screen.getByTestId("programme-exercise")).toHaveTextContent(
      /Knäböj3 × 10, 20 kgHåll ryggen rak\..*Så gör man/,
    );
    expect(screen.getByTestId("programme-remove")).toBeDisabled();
    fireEvent.press(screen.getAllByTestId("session-start")[0]!);
    expect(mockRouter.push).toHaveBeenCalledWith(
      `/my-training/new?programmeId=${PROGRAMME}&sessionId=0199d2a0-0000-4000-8000-0000000000f1`,
    );
    expect(mockApi.GET).not.toHaveBeenCalled();
  });

  it("that was refused says why, and can be sent again or thrown away", async () => {
    client.setQueryData(programmeKey(mockMe, PROGRAMME), there);
    saveProgramme(client, mockMe, {
      ...{ key: PROGRAMME, id: PROGRAMME, clientId: PROGRAMME, personId: mockMe, base: 1 },
      from: there.content as never,
      content: { ...there.content, title: "Min vår" } as never,
    });
    client.setQueryData(["programmesLocal", mockMe], {
      unsent: unsentProgrammes(client, mockMe).map((p) => ({ ...p, refused: "failed" })),
    });
    show(<ProgrammeScreen />);
    expect(await screen.findByTestId("programme-refused")).toBeTruthy();
    press("programme-again");
    expect(unsentProgrammes(client, mockMe)).toMatchObject([{ refused: null }]);
    expect(await screen.findByTestId("programme-waiting")).toBeTruthy();
  });

  it("is not found when it is gone", async () => {
    mockApi.GET.mockResolvedValue({ data: null });
    show(<ProgrammeScreen />);
    expect(await screen.findByTestId("not-found")).toBeTruthy();
  });

  it("changed in two places shows both, and the person chooses", async () => {
    client.setQueryData(programmeKey(mockMe, PROGRAMME), there);
    const { ApiError } = jest.requireActual<{ ApiError: { prototype: object } }>(
      "@laganda/api-client",
    );
    mockApi.PUT.mockRejectedValue(
      Object.assign(Object.create(ApiError.prototype) as object, {
        status: 409,
        problem: { detail: "training_programme_changed" },
      }),
    );
    const mine = { ...there.content, title: "Min vår" };
    saveProgramme(client, mockMe, {
      ...{ key: PROGRAMME, id: PROGRAMME, clientId: PROGRAMME, personId: mockMe, base: 1 },
      ...{ from: there.content as never, content: mine as never },
    });
    there = programme({ revision: 2, content: { ...there.content, title: "Webbens vår" } });
    await sendProgrammes(client, mockApi as unknown as ApiClient, mockMe);
    show(<ProgrammeScreen />);
    expect(await screen.findByTestId("programme-conflict")).toBeTruthy();
    expect(screen.getByText("Min vår")).toBeTruthy();
    expect(screen.queryByTestId("programme-edit")).toBeNull();
    press("programme-version-theirs");
    expect(await screen.findByText("Webbens vår")).toBeTruthy();
    press("programme-version-mine");
    press("programme-choose");
    expect(await screen.findByTestId("programme-waiting")).toBeTruthy();
    expect(unsentProgrammes(client, mockMe)).toMatchObject([
      { base: 2, conflict: false, content: { title: "Min vår" } },
    ]);
  });
});

describe("writing one", () => {
  const addExercise = () => {
    press("programme-add-session");
    type("field-session-title", "Ben");
    press("programme-add-exercise");
    press("exercise-known");
  };

  it("takes sets as people write them, without coverage, and says what is wrong", async () => {
    show(<NewProgrammeScreen />);
    await screen.findByTestId("programme-editor");
    await waitFor(() => expect(mockApi.GET).toHaveBeenCalled());
    addExercise();
    type("field-exercise-sets", "tungt");
    press("programme-save");
    expect(await screen.findByTestId("field-error-programme-title")).toBeTruthy();
    expect(screen.getByTestId("field-error-exercise-sets")).toBeTruthy();
    expect(unsentProgrammes(client, mockMe)).toEqual([]);
    type("field-programme-title", "Vår");
    type("field-exercise-sets", "3 × 10, 20 kg");
    expect(screen.getByTestId("exercise-sets-read")).toHaveTextContent("Planerat: 3 × 10, 20 kg");
    type("field-exercise-text", "Håll **ryggen** rak.");
    press("exercise-text-toggle");
    expect(screen.getByTestId("exercise-text-preview")).toHaveTextContent("Håll ryggen rak.");
    press("exercise-text-toggle");
    expect(screen.getByTestId("field-exercise-text").props.value).toBe("Håll **ryggen** rak.");
    press("exercise-add-link");
    type("field-exercise-link-0", "https://example.com/film");
    onlineManager.setOnline(false);
    press("programme-save");
    press("programme-save");
    const [saved, ...more] = unsentProgrammes(client, mockMe);
    expect(more).toEqual([]);
    expect(saved).toMatchObject({
      ...{ id: null, base: null, personId: mockMe },
      content: {
        title: "Vår",
        sessions: [
          {
            title: "Ben",
            exercises: [
              {
                name: "Knäböj",
                sets: squat.sets,
                links: [{ url: "https://example.com/film", caption: null }],
              },
            ],
          },
        ],
      },
    });
    expect(mockRouter.replace).toHaveBeenCalledWith(`/my-training/programmes/${saved!.key}`);
    expect(keptWorkoutDraft(`programme:new:${mockMe}`)).toBeNull();
  });

  it("is there again after the app was closed, and can be moved about", async () => {
    show(<NewProgrammeScreen />);
    await screen.findByTestId("programme-editor");
    press("programme-add-session");
    type("field-session-title", "Först");
    press("programme-session-fold");
    press("programme-add-session");
    type("field-session-title", "Sedan");
    press("session-up");
    screen.unmount();
    show(<NewProgrammeScreen />);
    expect(await screen.findByTestId("programme-restored")).toBeTruthy();
    expect(
      screen
        .getAllByTestId("programme-session-open")
        .map((s) => s.props.accessibilityLabel as string),
    ).toEqual(["Ändra: Sedan", "Ändra: Först"]);
    press("programme-start-over");
    expect(screen.queryByTestId("programme-session")).toBeNull();
    expect(keptWorkoutDraft(`programme:new:${mockMe}`)).toBeNull();
  });

  it("asks who is in a film before the camera, and queues it with the answer", async () => {
    mockCamera.mockResolvedValue({
      canceled: false,
      assets: [
        {
          ...{ uri: "file:///x.mp4", mimeType: "video/mp4", width: 1280, height: 720 },
          ...{ duration: 20_000, fileSize: 5_000_000 },
        },
      ],
    });
    show(<NewProgrammeScreen />);
    await screen.findByTestId("programme-editor");
    addExercise();
    fireEvent.press(await screen.findByTestId("programme-add-film"));
    expect(screen.getByTestId("programme-media-camera")).toBeDisabled();
    expect(screen.getByText(/^Filma aldrig någon annan under 18/)).toBeTruthy();
    press("programme-shows-self");
    press("programme-media-camera");
    expect(await screen.findByTestId("programme-media-waiting")).toHaveTextContent(
      "Väntar på wifi",
    );
    expect(mockCamera).toHaveBeenCalledWith(
      expect.objectContaining({ mediaTypes: ["videos"], videoMaxDuration: 120 }),
    );
    const [film] = unsentMedia(client, mockMe);
    expect(film).toMatchObject({ kind: "film", shows: "self", keepSound: false, mobile: false });
    press("programme-media-mobile");
    expect(unsentMedia(client, mockMe)[0]).toMatchObject({ mobile: true });
    type("field-programme-title", "Vår");
    press("programme-save");
    expect(unsentProgrammes(client, mockMe)[0]?.content.sessions[0]?.exercises[0]?.media).toEqual([
      { mediaId: film!.id, alt: "" },
    ]);
  });

  it("does not take a film that is too long", async () => {
    mockCamera.mockResolvedValue({
      canceled: false,
      assets: [{ uri: "file:///x.mp4", mimeType: "video/mp4", duration: 180_000 }],
    });
    show(<NewProgrammeScreen />);
    await screen.findByTestId("programme-editor");
    addExercise();
    fireEvent.press(await screen.findByTestId("programme-add-film"));
    press("programme-shows-nobody");
    press("programme-media-library");
    await waitFor(() => expect(mockCamera).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByTestId("programme-media-library")).toBeEnabled());
    expect(unsentMedia(client, mockMe)).toEqual([]);
  });

  it("tells a child under 13 that a guardian adds pictures and films", async () => {
    mockParams = { programmeId: PROGRAMME };
    there = programme({ canAddMedia: false, audience: "guardians" });
    show(<EditProgrammeScreen />);
    fireEvent.press((await screen.findAllByTestId("programme-session-open"))[1]!);
    press("programme-exercise-open");
    expect(screen.getByTestId("programme-guardian-adds")).toBeTruthy();
    expect(screen.queryByTestId("programme-add-picture")).toBeNull();
    // Opened and saved as it was: nothing to send.
    press("programme-save");
    expect(unsentProgrammes(client, mockMe)).toEqual([]);
    expect(mockRouter.back).toHaveBeenCalled();
    screen.unmount();
    show(<EditProgrammeScreen />);
    type("field-programme-title", "Vår 2");
    press("programme-save");
    expect(unsentProgrammes(client, mockMe)).toMatchObject([
      { base: 1, content: { ...there.content, title: "Vår 2" } },
    ]);
  });
});
