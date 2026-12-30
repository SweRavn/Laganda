// SPDX-License-Identifier: AGPL-3.0-only
// Programmes that a leader gives (P3.38 part B) in the app: an offer that may
// be left; one for one person is added after its text and a yes of its own; a
// copy is never changed; what is read at the leader's address is never kept
// on the phone, and one that is gone looks like anything that is not there.
import { type ApiClient, ApiError } from "@laganda/api-client";
import { withFallback } from "@laganda/i18n";
import { onlineManager, type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import * as mockReact from "react";
import { Alert } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import { newDraft } from "../api/given-programmes.ts";
import { cachedProgramme, programmeKey, registerProgrammes } from "../api/programme-outbox.ts";
import { createQueryClient, GIVEN_PROGRAMMES, keptOnPhone } from "../api/query-client.ts";
import EditGivenScreen from "../app/(app)/given-programme-edit/[givenProgrammeId].tsx";
import TeamListScreen from "../app/(app)/group-programmes/[groupId]/index.tsx";
import NewTeamScreen from "../app/(app)/group-programmes/[groupId]/new.tsx";
import GivenScreen from "../app/(app)/my-training/given/[givenProgrammeId].tsx";
import ProgrammeScreen from "../app/(app)/my-training/programmes/[programmeId].tsx";
import EditProgrammeScreen from "../app/(app)/my-training/programmes/edit/[programmeId].tsx";
import ProgrammesScreen from "../app/(app)/my-training/programmes/index.tsx";
import PersonListScreen from "../app/(app)/person-programmes/[groupId]/index.tsx";
import NewPersonScreen from "../app/(app)/person-programmes/[groupId]/new.tsx";
import {
  keepWorkoutDraft,
  keptWorkoutDrafts,
  openAccountCache,
  wipeAccountCache,
} from "../cache/account-cache.ts";

const mockMe = "0199d2a0-0000-7000-8000-00000000000b";
const CHILD = "0199d2a0-0000-7000-8000-00000000000c";
const LEADER = "0199d2a0-0000-7000-8000-00000000000d";
const GIVEN = "0199d2a0-0000-7000-8000-0000000000a1";
const COPY = "0199d2a0-0000-7000-8000-0000000000a2";
const GROUP = "0199d2a0-0000-7000-8000-0000000000b1";
const CLUB = "0199d2a0-0000-7000-8000-0000000000b2";
let mockParams: Record<string, string> = {};
let mockIds = 0;
const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn() };
const mockApi = { GET: jest.fn(), POST: jest.fn(), PUT: jest.fn(), DELETE: jest.fn() };
const mockFocused = new Set<() => void>();
jest.mock("expo-router", () => ({
  router: {
    push: (to: string) => mockRouter.push(to) as unknown,
    replace: (to: string) => mockRouter.replace(to) as unknown,
    back: () => mockRouter.back() as unknown,
  },
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (run: () => void) => {
    mockReact.useEffect(() => {
      mockFocused.add(run);
      run();
      return () => void mockFocused.delete(run);
    }, [run]);
  },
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
jest.mock("../state/session.tsx", () => ({
  useSession: () => ({ personId: mockMe, viewingAs: null, api: mockApi }),
}));
jest.mock("../app/+not-found.tsx", () => ({
  __esModule: true,
  default: () => mockReact.createElement("View", { testID: "not-found" }),
}));
jest.mock("../api/outbox.ts", () => ({ usePendingWrites: () => [] }));
jest.mock("../api/my-training.ts", () => ({ useMyExercises: () => ({ data: { items: [] } }) }));
const mockKeepOnly = jest.fn();
jest.mock("../cache/programme-media.ts", () => ({
  keepUnsentMedia: () => Promise.resolve(5_000_000),
  unsentMediaFile: () => ({ uri: "file:///own" }),
  keptProgrammeMedia: () => null,
  keepProgrammeMedia: () => Promise.resolve(),
  fetchProgrammeMedia: () => Promise.resolve(),
  keepOnlyProgrammeMedia: (...args: unknown[]) => mockKeepOnly(...args) as unknown,
  wipeProgrammeMedia: () => undefined,
}));

const person = (id: string, givenName: string) => ({
  ...{ id, displayName: `${givenName} Exempel`, givenName, familyName: "Exempel" },
  protected: false,
});
const content = (title: string) => ({
  ...{ title, text: "Två pass i veckan." },
  sessions: [
    {
      ...{ id: "0199d2a0-0000-4000-8000-0000000000f1", title: "Ben", form: "gym" },
      ...{ week: null, weekday: null, text: "", exercises: [] },
    },
  ],
});
const head = {
  ...{ id: GIVEN, groupId: GROUP, groupName: "Gymnastik", clubId: CLUB, clubName: "IF Exempel" },
  ...{ author: person(LEADER, "Erik"), toOne: false, revision: 1, title: "Knäprogram" },
  ...{ sessions: 1, givenAt: "2026-12-20T10:00:00Z", changedAt: null },
};
const mine = (over: object = {}) => ({
  ...{ personId: mockMe, state: "new", canAnswer: true, programmeId: null, newer: false },
  ...over,
});
const given = (over: object = {}) => ({
  ...head,
  ...{ added: null, isAdded: null, person: null, canChange: false, canTakeBack: false },
  ...{ content: content("Knäprogram"), media: [], people: [mine()], textVersion: null },
  ...{ canReport: true, ...over },
});
const leaders = (over: object = {}) =>
  given({ people: [], canReport: false, canChange: true, canTakeBack: true, ...over });
const copy = (over: object = {}, origin: object = {}) => ({
  ...{ id: COPY, personId: mockMe, clientId: GIVEN, revision: 1, media: [], done: [] },
  ...{ audience: "self", canManage: true, canAddMedia: true, updatedAt: "2026-12-21T10:00:00Z" },
  content: content("Knäprogram"),
  given: {
    ...{ clubName: "IF Exempel", author: person(LEADER, "Erik"), toOne: false },
    ...{ givenAt: "2026-12-20T10:00:00Z", givenProgrammeId: GIVEN, newer: false },
    ...origin,
  },
  ...over,
});
const problem = (status: number, detail: string) =>
  new ApiError(
    status,
    { type: "/problems#x", title: "x", status, detail, requestId: "r1" },
    undefined,
  );

let answers: Record<string, unknown>;
let client: QueryClient;
const secure = {
  get: () => Promise.resolve(null),
  set: () => Promise.resolve(),
  delete: () => Promise.resolve(),
};
const show = (screenOf: mockReact.ReactElement) =>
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
/** Everything that would be written to the phone, as text. */
const onPhone = () =>
  JSON.stringify([
    client
      .getQueryCache()
      .getAll()
      .filter(keptOnPhone)
      .map((q) => q.state.data),
    keptWorkoutDrafts(""),
  ]);

const ONE = "/api/v1/given-programmes/{givenProgrammeId}";
const OFFERS = "/api/v1/me/training/given-programmes";
const LIST = "/api/v1/me/training-programmes";

beforeEach(async () => {
  mockParams = { givenProgrammeId: GIVEN };
  jest.clearAllMocks();
  answers = {
    [ONE]: given(),
    [OFFERS]: { personId: mockMe, items: [] },
    [LIST]: { personId: mockMe, canManage: true, canAddMedia: true, items: [], underReview: 0 },
    "/api/v1/me/wards": { wards: [{ person: person(CHILD, "Maja") }] },
    "/api/v1/groups/{groupId}": { id: GROUP, clubId: CLUB, name: "Gymnastik" },
  };
  mockApi.GET.mockImplementation((path: string) => {
    const answer = answers[path];
    if (answer instanceof Error) return Promise.reject(answer);
    return answer === undefined
      ? Promise.reject(problem(404, "not_found"))
      : Promise.resolve({ data: answer });
  });
  client = createQueryClient();
  // Its month is longer than a timer in Node, which then drops everything at once.
  const defaults = client.getDefaultOptions();
  client.setDefaultOptions({
    queries: { ...defaults.queries, gcTime: Infinity },
    mutations: { ...defaults.mutations, gcTime: Infinity },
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

describe("one that was given", () => {
  it("says who wrote it, that it is not health care, and that it may be left", async () => {
    show(<GivenScreen />);
    expect(await screen.findByTestId("given-about")).toHaveTextContent(/Skrivet av Erik Exempel/);
    expect(screen.getByTestId("given-not-care")).toHaveTextContent(/inte sjukvård.*gör ont/);
    expect(screen.queryByTestId("given-change")).toBeNull();
    expect(screen.queryByTestId("given-take-back")).toBeNull();
    // A team's needs no text of its own.
    mockApi.POST.mockResolvedValue({ data: copy() });
    answers[ONE] = given({ people: [mine({ state: "added", programmeId: COPY })] });
    press("given-add");
    await waitFor(() => expect(screen.getByTestId("given-added")).toBeTruthy());
    expect(mockApi.POST).toHaveBeenCalledWith(`${ONE}/add`, {
      params: { path: { givenProgrammeId: GIVEN } },
      body: { personId: mockMe, revision: 1 },
    });
    // There without coverage from now on, though the page itself never is.
    expect(cachedProgramme(client, mockMe, COPY)).toBeDefined();
  });

  it("for one person is added only after its own yes to the whole text", async () => {
    answers[ONE] = given({ toOne: true, textVersion: 1 });
    show(<GivenScreen />);
    await screen.findByTestId("given-add");
    expect(screen.queryByTestId("given-consent-text")).toBeNull();
    press("given-add");
    const text = (
      withFallback("sv") as unknown as { consentTexts: { person_programme: { v1: string } } }
    ).consentTexts.person_programme.v1;
    expect(screen.getByTestId("given-consent-text")).toHaveTextContent(text);
    press("given-add");
    expect(screen.getByTestId("given-consent-needed")).toBeTruthy();
    expect(mockApi.POST).not.toHaveBeenCalled();
    fireEvent(screen.getByTestId("given-consent-yes"), "valueChange", true);
    mockApi.POST.mockResolvedValue({ data: copy({}, { toOne: true }) });
    press("given-add");
    await waitFor(() =>
      expect(mockApi.POST).toHaveBeenCalledWith(`${ONE}/add`, {
        params: { path: { givenProgrammeId: GIVEN } },
        body: { personId: mockMe, revision: 1, textVersion: 1 },
      }),
    );
  });

  it("cannot be agreed to with a text that this app does not have", async () => {
    answers[ONE] = given({ toOne: true, textVersion: 99 });
    show(<GivenScreen />);
    expect(await screen.findByTestId("given-old-app")).toBeTruthy();
    expect(screen.queryByTestId("given-add")).toBeNull();
  });

  it("is put aside with one tap, for the child it is for", async () => {
    answers[ONE] = given({ people: [mine({ personId: CHILD })] });
    show(<GivenScreen />);
    await screen.findByTestId(`given-answer-${CHILD}`);
    await waitFor(() =>
      expect(screen.getByTestId(`given-answer-${CHILD}`)).toHaveTextContent(/Maja/),
    );
    mockApi.POST.mockResolvedValue({ data: undefined });
    press("given-not-now");
    await waitFor(() =>
      expect(mockApi.POST).toHaveBeenCalledWith(`${ONE}/put-aside`, {
        params: { path: { givenProgrammeId: GIVEN }, query: { personId: CHILD } },
      }),
    );
  });

  it("is only read by a guardian of somebody from 13", async () => {
    answers[ONE] = given({ people: [mine({ personId: CHILD, canAnswer: false })] });
    show(<GivenScreen />);
    expect(await screen.findByTestId("given-others-answer")).toHaveTextContent(/Maja/);
    expect(screen.queryByTestId("given-add")).toBeNull();
    expect(screen.queryByTestId("given-not-now")).toBeNull();
  });

  it("leads to the yes to Min träning when that is missing", async () => {
    show(<GivenScreen />);
    await screen.findByTestId("given-add");
    mockApi.POST.mockRejectedValue(problem(409, "training_consent_required"));
    press("given-add");
    fireEvent.press(await screen.findByTestId("given-to-training"));
    expect(mockRouter.push).toHaveBeenCalledWith("/my-training?back=1");
  });

  it("is never written to the phone, and leaves the memory with the screen", async () => {
    answers[ONE] = given({ toOne: true, textVersion: 1 });
    const { unmount } = show(<GivenScreen />);
    await screen.findByTestId("given-add");
    expect(onPhone()).not.toContain("Knäprogram");
    unmount();
    expect(client.getQueriesData({ queryKey: [GIVEN_PROGRAMMES, "one"] })).toEqual([]);
    expect(mockKeepOnly).toHaveBeenCalled();
  });

  it("that is gone is not found, whatever the lists on the phone said of it", async () => {
    const offers = ["myTraining", "given", "me", mockMe, "self"];
    client.setQueryData(offers, {
      personId: mockMe,
      items: [{ ...head, state: "new", canAnswer: true }],
    });
    answers[ONE] = problem(404, "not_found");
    show(<GivenScreen />);
    expect(await screen.findByTestId("not-found")).toBeTruthy();
    expect(client.getQueryData(offers)).toMatchObject({ items: [] });
    expect(onPhone()).not.toContain("Knäprogram");
  });

  it("can be reported by whoever got it; then nothing of it is left", async () => {
    client.setQueryData(programmeKey(mockMe, COPY), copy());
    const said = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    show(<GivenScreen />);
    fireEvent.press(await screen.findByTestId("given-report-open"));
    press("given-report-send");
    expect(mockApi.POST).not.toHaveBeenCalled();
    press("given-reason-shows_person");
    mockApi.POST.mockResolvedValue({ data: undefined });
    press("given-report-send");
    await waitFor(() => expect(said).toHaveBeenCalled());
    expect(mockApi.POST).toHaveBeenCalledWith(`${ONE}/report`, {
      params: { path: { givenProgrammeId: GIVEN } },
      body: { reason: "shows_person", note: null },
    });
    expect(cachedProgramme(client, mockMe, COPY)).toBeUndefined();
  });
});

describe("a leader's film that is being made ready", () => {
  const FILM = "0199d2a0-0000-4000-8000-0000000000d2";
  const GONE = "0199d2a0-0000-4000-8000-0000000000d3";
  const withMedia = {
    ...content("Knäprogram"),
    sessions: [
      {
        ...content("").sessions[0],
        exercises: [
          {
            ...{ id: "0199d2a0-0000-4000-8000-0000000000e1", name: "Knäböj", library: null },
            ...{ text: "", sets: [], links: [] },
            media: [FILM, GONE].map((mediaId) => ({ mediaId, alt: "" })),
          },
        ],
      },
    ],
  };
  const film = {
    ...{ id: FILM, kind: "film", state: "processing", shows: "nobody", hasSound: false },
    ...{ urls: null, size: null, width: null, height: null, seconds: null },
  };
  const COPY_PATH = "/api/v1/me/training-programmes/{trainingProgrammeId}";

  it.each([
    ["the leader's page", GivenScreen],
    ["a copy", ProgrammeScreen],
  ])(
    "says so on %s, and asks only there again",
    async (_where, Page) => {
      mockParams = { givenProgrammeId: GIVEN, programmeId: COPY };
      answers[ONE] = given({ content: withMedia, media: [film] });
      answers[COPY_PATH] = copy({ content: withMedia, media: [film] });
      show(<Page />);
      const [preparing, gone] = await screen.findAllByTestId("programme-media-state");
      expect(preparing).toHaveTextContent("Filmen förbereds.");
      expect(gone).toHaveTextContent("Bilden eller filmen finns inte längre.");
      const path = Page === GivenScreen ? ONE : COPY_PATH;
      const asked = () => mockApi.GET.mock.calls.filter(([p]) => p === path).length;
      const before = asked();
      await waitFor(() => expect(asked()).toBeGreaterThan(before), { timeout: 7_000 });
      expect(mockApi.GET).not.toHaveBeenCalledWith(
        expect.stringContaining("/me/training-media"),
        expect.anything(),
      );
    },
    15_000,
  );
});

describe("the leader's page", () => {
  it("says how many only when the server does, and never who has not", async () => {
    answers[ONE] = leaders();
    const { unmount } = show(<GivenScreen />);
    await screen.findByTestId("given-change");
    expect(screen.queryByTestId("given-added-count")).toBeNull();
    expect(screen.queryByTestId("given-report-open")).toBeNull();
    unmount();
    answers[ONE] = leaders({ added: 7 });
    show(<GivenScreen />);
    expect(await screen.findByTestId("given-added-count")).toHaveTextContent(/7/);
  });

  it("says nothing when the one it is for has not added it", async () => {
    answers[ONE] = leaders({ toOne: true, isAdded: false, person: person(CHILD, "Maja") });
    show(<GivenScreen />);
    expect(await screen.findByTestId("given-person")).toHaveTextContent(/Maja/);
    expect(screen.queryByTestId("given-added-one")).toBeNull();
  });

  it("shows nothing from before when no answer comes", async () => {
    answers[ONE] = leaders({ toOne: true, isAdded: true, person: person(CHILD, "Maja") });
    show(<GivenScreen />);
    await screen.findByTestId("given-person");
    answers[ONE] = new TypeError("Network request failed");
    act(() => mockFocused.forEach((run) => run()));
    await waitFor(() => expect(screen.queryAllByTestId("given-person").length).toBe(0));
    expect(screen.queryByText("Två pass i veckan.")).toBeNull();
  });

  it("takes it back after a question", async () => {
    answers[ONE] = leaders();
    jest
      .spyOn(Alert, "alert")
      .mockImplementation((_title, _text, buttons) => buttons?.at(-1)?.onPress?.());
    mockApi.DELETE.mockResolvedValue({ data: undefined });
    show(<GivenScreen />);
    fireEvent.press(await screen.findByTestId("given-take-back"));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    expect(mockApi.DELETE).toHaveBeenCalledWith(ONE, {
      params: { path: { givenProgrammeId: GIVEN } },
    });
  });
});

describe("a copy", () => {
  beforeEach(() => {
    mockParams = { programmeId: COPY };
  });

  it("is there without coverage and can be done, but never changed", async () => {
    client.setQueryData(programmeKey(mockMe, COPY), copy({}, { newer: true }));
    onlineManager.setOnline(false);
    const { unmount } = show(<ProgrammeScreen />);
    expect(await screen.findByTestId("programme-from")).toHaveTextContent(/Erik/);
    expect(screen.getByTestId("given-not-care")).toBeTruthy();
    expect(screen.getByTestId("session-start")).toBeTruthy();
    expect(screen.queryByTestId("programme-edit")).toBeNull();
    press("programme-newer-show");
    expect(mockRouter.push).toHaveBeenCalledWith(`/my-training/given/${GIVEN}`);
    unmount();
    show(<EditProgrammeScreen />);
    expect(await screen.findByTestId("not-found")).toBeTruthy();
  });

  it("says nothing of what is done to a guardian of somebody from 13", async () => {
    answers["/api/v1/me/training-programmes/{trainingProgrammeId}"] = copy({
      ...{ personId: CHILD, canManage: false, canAddMedia: false, audience: "guardians" },
    });
    show(<ProgrammeScreen />);
    expect(await screen.findByTestId("programme-from")).toBeTruthy();
    expect(screen.queryByTestId("session-last-done")).toBeNull();
    expect(screen.queryByTestId("session-start")).toBeNull();
    expect(screen.queryByTestId("programme-remove")).toBeNull();
  });

  it("is replaced by the leader's newer version only when that is chosen", async () => {
    mockParams = { givenProgrammeId: GIVEN };
    client.setQueryData(programmeKey(mockMe, COPY), copy({}, { newer: true }));
    const added = { state: "added", programmeId: COPY };
    answers[ONE] = given({ revision: 2, people: [mine({ ...added, newer: true })] });
    show(<GivenScreen />);
    expect(await screen.findByTestId("given-newer")).toBeTruthy();
    expect(cachedProgramme(client, mockMe, COPY)?.content.title).toBe("Knäprogram");
    mockApi.POST.mockResolvedValue({ data: copy({ revision: 2, content: content("Nytt") }) });
    answers[ONE] = given({ revision: 2, people: [mine(added)] });
    press("given-add");
    await waitFor(() => expect(screen.queryAllByTestId("given-newer").length).toBe(0));
    expect(mockApi.POST).toHaveBeenCalledWith(`${ONE}/add`, {
      params: { path: { givenProgrammeId: GIVEN } },
      body: { personId: mockMe, revision: 2 },
    });
    expect(screen.getByTestId("given-added")).toHaveTextContent("Nu har du den nya versionen.");
    expect(cachedProgramme(client, mockMe, COPY)?.content.title).toBe("Nytt");
  });

  it.each([
    [false, /går att lägga till igen/],
    [true, /kan ledaren inte heller läsa det/],
  ])("is deleted after its own question (for one person: %s)", async (toOne, question) => {
    answers["/api/v1/me/training-programmes/{trainingProgrammeId}"] = copy({}, { toOne });
    const ask = jest
      .spyOn(Alert, "alert")
      .mockImplementation((_title, _text, buttons) => buttons?.at(-1)?.onPress?.());
    mockApi.DELETE.mockResolvedValue({ data: undefined });
    show(<ProgrammeScreen />);
    fireEvent.press(await screen.findByTestId("programme-remove"));
    await waitFor(() => expect(cachedProgramme(client, mockMe, COPY)).toBeUndefined());
    expect(ask.mock.calls[0]?.[1]).toMatch(question);
    expect(mockApi.DELETE).toHaveBeenCalledWith(
      "/api/v1/me/training-programmes/{trainingProgrammeId}",
      { params: { path: { trainingProgrammeId: COPY } } },
    );
    expect(onPhone()).not.toContain("Knäprogram");
  });

  it("can be reported, also when the leader's own is taken back meanwhile", async () => {
    answers["/api/v1/me/training-programmes/{trainingProgrammeId}"] = copy();
    const said = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    mockApi.POST.mockImplementation((path: string) =>
      path === `${ONE}/report`
        ? Promise.reject(problem(404, "not_found"))
        : Promise.resolve({ data: undefined }),
    );
    show(<ProgrammeScreen />);
    fireEvent.press(await screen.findByTestId("given-report-open"));
    press("given-reason-inappropriate");
    press("given-report-send");
    await waitFor(() => expect(said).toHaveBeenCalled());
    expect(mockApi.POST).toHaveBeenLastCalledWith(
      "/api/v1/me/training-programmes/{trainingProgrammeId}/report",
      {
        params: { path: { trainingProgrammeId: COPY } },
        body: { reason: "inappropriate", note: null },
      },
    );
    expect(cachedProgramme(client, mockMe, COPY)).toBeUndefined();
  });

  it("that is hidden or deleted leaves the phone", async () => {
    client.setQueryData(programmeKey(mockMe, COPY), copy());
    await client.invalidateQueries();
    show(<ProgrammeScreen />);
    expect(await screen.findByTestId("not-found")).toBeTruthy();
    expect(cachedProgramme(client, mockMe, COPY)).toBeUndefined();
    expect(mockKeepOnly).toHaveBeenCalled();
  });
});

it("the list has what is new first, and what was put aside for later", async () => {
  mockParams = {};
  answers[OFFERS] = {
    personId: mockMe,
    items: [
      { ...head, state: "new", canAnswer: true },
      { ...head, id: COPY, title: "Rygg", state: "put_aside", canAnswer: true },
    ],
  };
  answers[LIST] = { ...(answers[LIST] as object), underReview: 1 };
  show(<ProgrammesScreen />);
  expect(await screen.findByTestId("offers-new")).toHaveTextContent(/Erik.*Knäprogram/);
  expect(screen.getByTestId("offers-put_aside")).toHaveTextContent(/Rygg/);
  expect(await screen.findByTestId("programmes-under-review")).toBeTruthy();
  fireEvent.press(screen.getAllByTestId("offer")[0]!);
  expect(mockRouter.push).toHaveBeenCalledWith(`/my-training/given/${GIVEN}`);
});

describe("giving", () => {
  const TEAM = "/api/v1/groups/{groupId}/given-programmes";
  const PERSON = "/api/v1/groups/{groupId}/person-programmes";
  const page = (over: object = {}) => ({
    canGive: true,
    items: [leaders({ added: 6 })],
    nextCursor: null,
    ...over,
  });
  beforeEach(() => {
    mockParams = { groupId: GROUP };
  });

  it("lists what the team has got, never on the phone", async () => {
    answers[TEAM] = page();
    show(<TeamListScreen />);
    expect(await screen.findByTestId("given-row")).toHaveTextContent(/Knäprogram.*6/);
    expect(onPhone()).not.toContain("Knäprogram");
    press("given-new");
    expect(mockRouter.push).toHaveBeenCalledWith(`/group-programmes/${GROUP}/new`);
  });

  it("keeps nothing begun for one person when the club has it off", async () => {
    keepWorkoutDraft(newDraft("person", GROUP, CHILD), { typed: content("Hemligt") });
    keepWorkoutDraft(newDraft("team", GROUP, ""), { typed: content("Lagets") });
    answers[PERSON] = page({ canGive: false, items: [] });
    show(<PersonListScreen />);
    expect(await screen.findByTestId("given-club-off")).toBeTruthy();
    expect(screen.queryByTestId("given-new")).toBeNull();
    await waitFor(() => expect(onPhone()).not.toContain("Hemligt"));
    expect(onPhone()).toContain("Lagets");
  });

  it("gives a team one, and does not lose it when it is refused", async () => {
    show(<NewTeamScreen />);
    fireEvent.changeText(await screen.findByTestId("field-programme-title"), "Vår");
    mockApi.POST.mockRejectedValueOnce(problem(409, "given_programmes_full"));
    press("programme-save");
    await waitFor(() => expect(mockApi.POST).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId("programme-save")).toBeEnabled());
    expect(screen.getByTestId("field-programme-title").props.value).toBe("Vår");
    const sent = mockApi.POST.mock.calls[0] as [string, { body: { content: object } }];
    mockApi.POST.mockResolvedValueOnce({ data: leaders({ content: sent[1].body.content }) });
    press("programme-save");
    await waitFor(() =>
      expect(mockRouter.replace).toHaveBeenCalledWith(`/my-training/given/${GIVEN}?done=given`),
    );
    // The same one, tried again.
    expect(mockApi.POST.mock.calls[1]).toEqual(sent);
    expect(mockApi.PUT).not.toHaveBeenCalled();
    expect(onPhone()).not.toContain("Vår");
  });

  it("ends as the last version when an earlier one had arrived without an answer", async () => {
    show(<NewTeamScreen />);
    fireEvent.changeText(await screen.findByTestId("field-programme-title"), "Vår");
    // The server has it since before, by its clientId, as it was then.
    mockApi.POST.mockResolvedValue({ data: leaders({ revision: 3, content: content("Förr") }) });
    mockApi.PUT.mockResolvedValue({ data: leaders({ revision: 4 }) });
    press("programme-save");
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalled());
    expect(mockApi.PUT).toHaveBeenCalledWith(ONE, {
      params: { path: { givenProgrammeId: GIVEN } },
      body: { revision: 3, content: expect.objectContaining({ title: "Vår" }) as unknown },
    });
  });

  it("asks for whom first, among the team's members", async () => {
    answers["/api/v1/groups/{groupId}/members"] = {
      items: [
        { person: person(CHILD, "Maja"), functions: ["member"] },
        { person: person(LEADER, "Erik"), functions: ["leader"] },
        { person: person(mockMe, "Jag"), functions: ["member"] },
      ],
      nextCursor: null,
    };
    show(<NewPersonScreen />);
    fireEvent.press(await screen.findByTestId(`given-to-${CHILD}`));
    expect(screen.queryByTestId(`given-to-${LEADER}`)).toBeNull();
    fireEvent.changeText(await screen.findByTestId("field-programme-title"), "Knä");
    mockApi.POST.mockImplementation((_path, { body }: { body: { content: object } }) =>
      Promise.resolve({ data: leaders({ content: body.content }) }),
    );
    press("programme-save");
    await waitFor(() =>
      expect(mockApi.POST).toHaveBeenCalledWith(
        PERSON,
        expect.objectContaining({
          body: expect.objectContaining({ personId: CHILD }) as unknown,
        }),
      ),
    );
  });

  it("changes one; when it was changed elsewhere the leader chooses", async () => {
    mockParams = { givenProgrammeId: GIVEN };
    answers[ONE] = leaders({ toOne: true, person: person(CHILD, "Maja") });
    show(<EditGivenScreen />);
    fireEvent.changeText(await screen.findByTestId("field-programme-title"), "Mitt");
    // Of one for one person nothing is on the phone, not what is typed either.
    expect(onPhone()).not.toMatch(/Mitt|Knäprogram/);
    mockApi.PUT.mockRejectedValueOnce(problem(409, "given_programme_changed"));
    answers[ONE] = leaders({ toOne: true, revision: 5, content: content("Deras") });
    press("programme-save");
    expect(await screen.findByTestId("given-conflict")).toBeTruthy();
    expect(screen.getByTestId("field-programme-title").props.value).toBe("Mitt");
    await waitFor(() =>
      expect(client.getQueriesData({ queryKey: [GIVEN_PROGRAMMES, "one"] })[0]?.[1]).toMatchObject({
        revision: 5,
      }),
    );
    mockApi.PUT.mockResolvedValueOnce({ data: leaders({ revision: 6 }) });
    press("programme-save");
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    expect(mockApi.PUT).toHaveBeenLastCalledWith(ONE, {
      params: { path: { givenProgrammeId: GIVEN } },
      body: { revision: 5, content: expect.objectContaining({ title: "Mitt" }) as unknown },
    });
  });
});
