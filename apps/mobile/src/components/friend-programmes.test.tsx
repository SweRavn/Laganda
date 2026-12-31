// SPDX-License-Identifier: AGPL-3.0-only
// Programmes between friends (P3.38 part C) in the app: what stays behind and
// who reads it is said before one gives; whoever gives is told and shown
// nothing of what became of it; what a friend gives is never written to the
// phone, nor its pictures, until it is added; then it is there without
// coverage, until the friend takes it back. Nothing is ever sent later.
import { type ApiClient, ApiError } from "@laganda/api-client";
import { withFallback } from "@laganda/i18n";
import { onlineManager, type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import * as mockReact from "react";
import { Alert } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import {
  cachedProgramme,
  friendGone,
  programmeKey,
  programmesKey,
  registerProgrammes,
  saveProgramme,
} from "../api/programme-outbox.ts";
import { createQueryClient, keptOnPhone, TRAINING_FRIENDS } from "../api/query-client.ts";
import GivenScreen from "../app/(app)/my-training/friends/given.tsx";
import FriendsScreen from "../app/(app)/my-training/friends/index.tsx";
import FriendProgrammeScreen from "../app/(app)/my-training/friends/programmes/[friendProgrammeId].tsx";
import ProgrammeScreen from "../app/(app)/my-training/programmes/[programmeId].tsx";
import EditProgrammeScreen from "../app/(app)/my-training/programmes/edit/[programmeId].tsx";
import GiveScreen from "../app/(app)/my-training/programmes/give/[programmeId].tsx";
import ProgrammesScreen from "../app/(app)/my-training/programmes/index.tsx";
import { keptWorkoutDrafts, openAccountCache, wipeAccountCache } from "../cache/account-cache.ts";

const mockMe = "0199d2a0-0000-7000-8000-00000000000b";
const CHILD = "0199d2a0-0000-7000-8000-00000000000c";
const VERA = "0199d2a0-0000-7000-8000-00000000000d";
const NILS = "0199d2a0-0000-7000-8000-00000000000e";
const GIFT = "0199d2a0-0000-7000-8000-0000000000a1";
const COPY = "0199d2a0-0000-7000-8000-0000000000a2";
const OWN = "0199d2a0-0000-7000-8000-0000000000a3";
const PICTURE = "0199d2a0-0000-4000-8000-0000000000d2";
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
let mockPeople: unknown[] = [];
jest.mock("../api/my-training.ts", () => ({
  useMyExercises: () => ({ data: { items: [] } }),
  useMyTraining: () => ({ data: { people: mockPeople }, isError: false }),
}));
const mockKeepOnly = jest.fn();
const mockKeep = jest.fn();
const mockFetch = jest.fn();
jest.mock("../cache/programme-media.ts", () => ({
  keepUnsentMedia: () => Promise.resolve(5_000_000),
  unsentMediaFile: () => ({ uri: "file:///own" }),
  keptProgrammeMedia: () => null,
  keepProgrammeMedia: (...args: unknown[]) => {
    mockKeep(...args);
    return Promise.resolve();
  },
  fetchProgrammeMedia: (...args: unknown[]) => {
    mockFetch(...args);
    return Promise.resolve();
  },
  keepOnlyProgrammeMedia: (...args: unknown[]) => mockKeepOnly(...args) as unknown,
  wipeProgrammeMedia: () => undefined,
}));

const person = (id: string, givenName: string) => ({
  ...{ id, displayName: `${givenName} Exempel`, givenName, familyName: "Exempel" },
  protected: false,
});
const vera = { personId: VERA, name: "Vera Ek" };
const nils = { personId: NILS, name: "Nils Ek" };
const content = (title: string, media: string[] = []) => ({
  ...{ title, text: "Två pass i veckan." },
  sessions: [
    {
      ...{ id: "0199d2a0-0000-4000-8000-0000000000f1", title: "Ben", form: "gym" },
      ...{ week: null, weekday: null, text: "" },
      exercises: [
        {
          ...{ id: "0199d2a0-0000-4000-8000-0000000000e1", name: "Knäböj", library: null },
          ...{ text: "", sets: [], links: [] },
          media: media.map((mediaId) => ({ mediaId, alt: "" })),
        },
      ],
    },
  ],
});
const picture = {
  ...{ id: PICTURE, kind: "picture", state: "ready", shows: "nobody", hasSound: false },
  ...{ size: 1000, width: 800, height: 600, seconds: null },
  urls: { small: "https://files.example/small", large: "https://files.example/large", film: null },
};
const film = {
  ...picture,
  ...{ kind: "film", urls: { ...picture.urls, large: null, film: "https://files.example/film" } },
};
const soon = () => new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
/** As the friend reads it. */
const offer = (over: object = {}) => ({
  ...{ id: GIFT, personId: mockMe, given: false, friend: vera, title: "Veras program" },
  ...{ sessions: 1, revision: 3, givenAt: soon(), content: content("Veras program"), media: [] },
  ...{ state: "new", programmeId: null, newer: false },
  ...{ canAnswer: true, canReport: true, canChange: false, ...over },
});
/** As whoever gave it reads it. */
const mineGiven = (over: object = {}) =>
  offer({
    ...{ given: true, state: null, title: "Mitt program", content: content("Mitt program") },
    ...{ canAnswer: false, canReport: false, canChange: true, ...over },
  });
const line = (over: object = {}) => ({
  ...{ id: GIFT, person: vera, title: "Mitt program", sessions: 1, givenAt: soon() },
  ...{ changedAt: null, mediaLeftOut: false, programmeId: OWN, newer: false, ...over },
});
const lines = (items: unknown[], over: object = {}) => ({
  ...{ personId: mockMe, canChange: true, items, nextCursor: null, ...over },
});
const programme = (over: object = {}) => ({
  ...{ id: OWN, personId: mockMe, clientId: OWN, revision: 1, media: [], done: [] },
  ...{ audience: "self", canManage: true, canAddMedia: true, updatedAt: "2026-12-21T10:00:00Z" },
  ...{ content: content("Mitt program"), given: null, fromFriend: null, ...over },
});
const origin = (over: object = {}) => ({
  ...{ person: vera, givenAt: soon(), friendProgrammeId: GIFT, newer: false, ...over },
});
const copy = (over: object = {}, from: object = {}) =>
  programme({
    ...{ id: COPY, clientId: GIFT, content: content("Veras program", [PICTURE]) },
    ...{ media: [picture], fromFriend: origin(from), ...over },
  });
const listed = (over: object = {}) => ({
  ...{ id: COPY, title: "Veras program", sessions: 1, lastDoneAt: null, canOpen: true },
  ...{ updatedAt: "2026-12-21T10:00:00Z", given: null, fromFriend: origin(), ...over },
});
const list = (items: unknown[], over: object = {}) => ({
  ...{ personId: mockMe, canManage: true, canAddMedia: true, items, underReview: 0, ...over },
});
const friends = (over: object = {}) => ({
  ...{ personId: mockMe, canChange: true, guardiansRead: false, allowed: "yes" },
  sharing: { scope: "none", since: null, textVersion: 2, agreedAt: "2026-12-01T10:00:00Z" },
  friends: [vera, nils].map((f) => ({ ...f, since: "2026-12-13T10:00:00Z" })),
  ...{ received: [], sent: [], codeUntil: null, ...over },
});
const problem = (status: number, detail: string) =>
  new ApiError(
    status,
    { type: "/problems#x", title: "x", status, detail, requestId: "r1" },
    undefined,
  );

let answers: Record<string, unknown>;
let client: QueryClient;
let alert: jest.SpyInstance;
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
const words = () =>
  screen
    .queryAllByText(/./)
    .map((text) => [text.props.children].flat(9).join(""))
    .join("\n");
/** What the last question says, and its yes. */
const sayYes = async () => {
  const [title, text, buttons] = alert.mock.calls.at(-1) as [
    string,
    string,
    { onPress?: () => void }[],
  ];
  await act(async () => {
    buttons.at(-1)!.onPress!();
    await Promise.resolve();
  });
  return `${title} ${text}`;
};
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

const ONE = "/api/v1/friend-programmes/{friendProgrammeId}";
const OFFERS = "/api/v1/me/training/friend-programmes";
const GIVEN = "/api/v1/me/training/friend-programmes/given";
const LIST = "/api/v1/me/training-programmes";
const PROGRAMME = "/api/v1/me/training-programmes/{trainingProgrammeId}";
const GIVE = "/api/v1/me/training-programmes/{trainingProgrammeId}/friends";
const FRIENDS = "/api/v1/me/training/friends";
const at = { params: { path: { friendProgrammeId: GIFT } } };

beforeEach(async () => {
  mockParams = { friendProgrammeId: GIFT, programmeId: OWN };
  jest.clearAllMocks();
  mockPeople = [{ person: person(mockMe, "Anna"), self: true, audience: "self", consentedAt: "x" }];
  alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  answers = {
    [ONE]: offer(),
    [OFFERS]: { personId: mockMe, canAnswer: true, items: [] },
    [GIVEN]: lines([]),
    [LIST]: list([]),
    [PROGRAMME]: programme(),
    [FRIENDS]: friends(),
    "/api/v1/me": { personId: mockMe, trainingFriends: true, myTraining: true },
    "/api/v1/me/wards": { wards: [{ person: person(CHILD, "Maja") }] },
    "/api/v1/me/training/given-programmes": { personId: mockMe, items: [] },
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
  cleanup();
  client.clear();
  onlineManager.setOnline(true);
  await wipeAccountCache(mockMe, secure);
});

describe("a programme from a friend", () => {
  it("is offered without pressure, and added in the version that was read", async () => {
    show(<FriendProgrammeScreen />);
    expect(await screen.findByTestId("friend-programme-who")).toHaveTextContent(
      "Program från Vera Ek",
    );
    expect(words()).toContain("Din vän får inte veta vad du svarar.");
    expect(words()).not.toMatch(/30 dagar|senast|försvinner|påminn/i);
    mockApi.POST.mockResolvedValue({ data: copy() });
    answers[ONE] = offer({ state: "added", programmeId: COPY });
    press("friend-programme-add");
    expect(await screen.findByTestId("friend-programme-added")).toBeTruthy();
    expect(mockApi.POST).toHaveBeenCalledWith(`${ONE}/add`, { ...at, body: { revision: 3 } });
    // One's own from now on: on the phone, and its picture is fetched to it.
    expect(cachedProgramme(client, mockMe, COPY)).toBeDefined();
    expect(mockKeep).toHaveBeenCalledWith(mockMe, [picture], expect.anything());
    press("friend-programme-open-copy");
    expect(mockRouter.push).toHaveBeenCalledWith(`/my-training/programmes/${COPY}`);
  });

  it("is put aside with one tap, and can be added all the same", async () => {
    show(<FriendProgrammeScreen />);
    await screen.findByTestId("friend-programme-not-now");
    mockApi.POST.mockResolvedValue({ data: undefined });
    answers[ONE] = offer({ state: "put_aside" });
    press("friend-programme-not-now");
    expect(await screen.findByTestId("friend-programme-put-aside")).toBeTruthy();
    expect(mockApi.POST).toHaveBeenCalledWith(`${ONE}/put-aside`, at);
    expect(screen.getByTestId("friend-programme-add")).toBeTruthy();
    expect(screen.queryByTestId("friend-programme-not-now")).toBeNull();
  });

  it("is never written to the phone, nor its pictures, and leaves the memory with the screen", async () => {
    answers[ONE] = offer({ content: content("Veras program", [PICTURE]), media: [picture] });
    const { unmount } = show(<FriendProgrammeScreen />);
    const shown = await screen.findByTestId("programme-picture");
    expect(JSON.stringify(shown.props.source)).toContain("https://files.example/large");
    expect(onPhone()).not.toMatch(/Veras program|Vera Ek"[^]*givenAt/);
    expect(mockKeep).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
    unmount();
    await waitFor(() =>
      expect(client.getQueriesData({ queryKey: [TRAINING_FRIENDS, "programme"] })).toEqual([]),
    );
  });

  it("has films that are played from the network and not fetched to the phone", async () => {
    answers[ONE] = offer({ content: content("Veras program", [PICTURE]), media: [film] });
    show(<FriendProgrammeScreen />);
    fireEvent.press(await screen.findByTestId("programme-film-play"));
    expect(await sayYes()).toMatch(/sparas inte i telefonen/);
    // Asked for an address that works now, and playing.
    await waitFor(() => expect(screen.queryByTestId("programme-film-play")).toBeNull());
    expect(mockApi.GET.mock.calls.filter(([path]) => path === ONE)).toHaveLength(2);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("is gone without coverage, and when the answer is no", async () => {
    show(<FriendProgrammeScreen />);
    await screen.findByTestId("friend-programme-who");
    act(() => onlineManager.setOnline(false));
    expect(screen.getByTestId("friend-programme-offline")).toBeTruthy();
    expect(words()).not.toMatch(/Vera/);
    act(() => onlineManager.setOnline(true));
    answers[ONE] = problem(404, "not_found");
    act(() => mockFocused.forEach((run) => run()));
    expect(await screen.findByTestId("not-found")).toBeTruthy();
  });

  it("is reported to whom the age says; then nothing of it is left", async () => {
    client.setQueryData(programmeKey(mockMe, COPY), copy());
    show(<FriendProgrammeScreen />);
    await screen.findByTestId("friend-programme-report");
    await waitFor(() =>
      expect(client.getQueriesData({ queryKey: ["myTraining", "friends"] })).toHaveLength(1),
    );
    press("friend-programme-report");
    expect(words()).toContain("dem som driver servern");
    press("report-reason-inappropriate");
    mockApi.POST.mockResolvedValue({ data: undefined });
    press("comment-report-send");
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    expect(mockApi.POST).toHaveBeenCalledWith(`${ONE}/report`, {
      ...at,
      body: { reason: "inappropriate", note: null, copy: false },
    });
    expect(cachedProgramme(client, mockMe, COPY)).toBeUndefined();
  });

  it("is only read, and may be reported, by a guardian", async () => {
    answers[ONE] = offer({ personId: CHILD, canAnswer: false });
    show(<FriendProgrammeScreen />);
    expect(await screen.findByTestId("friend-programme-child-answers")).toHaveTextContent(/Maja/);
    for (const id of ["friend-programme-add", "friend-programme-not-now"])
      expect(screen.queryByTestId(id)).toBeNull();
    press("friend-programme-report");
    expect(words()).toContain("tar hand om trygghet i föreningen");
  });
});

describe("the lists", () => {
  it("show what friends give among the programmes, and never keep it", async () => {
    answers[OFFERS] = {
      ...{ personId: mockMe, canAnswer: true },
      items: ["new", "put_aside"].map((state, i) => ({
        ...{ id: `${GIFT.slice(0, -1)}${i}`, person: vera, title: `Program ${state}` },
        ...{ sessions: 2, givenAt: soon(), state },
      })),
    };
    show(<ProgrammesScreen />);
    expect(await screen.findByTestId("friend-offers-new")).toHaveTextContent(/Program new/);
    expect(screen.getByTestId("friend-offers-put_aside")).toHaveTextContent(/Program put_aside/);
    expect(onPhone()).not.toContain("Program new");
    act(() => onlineManager.setOnline(false));
    expect(screen.queryByTestId("friend-offers-new")).toBeNull();
  });

  it("and under friends, where one also comes to what one has given", async () => {
    answers[OFFERS] = {
      ...{ personId: mockMe, canAnswer: true },
      items: [{ id: GIFT, person: vera, title: "Ben", sessions: 2, givenAt: soon(), state: "new" }],
    };
    show(<FriendsScreen />);
    fireEvent.press(await screen.findByTestId("friend-offer"));
    expect(mockRouter.push).toHaveBeenCalledWith(`/my-training/friends/programmes/${GIFT}`);
    press("friends-given");
    expect(mockRouter.push).toHaveBeenCalledWith("/my-training/friends/given");
  });

  it("say whose a copy is, or only that it is a friend's", async () => {
    answers[LIST] = list([
      listed({ fromFriend: origin({ newer: true }) }),
      listed({ id: OWN, fromFriend: origin({ person: null, friendProgrammeId: null }) }),
    ]);
    show(<ProgrammesScreen />);
    await waitFor(() =>
      expect(
        screen.getAllByTestId("programme-row-from").map((r) => r.props.children as unknown),
      ).toEqual(["Program från Vera Ek", "Program från en vän"]),
    );
    expect(screen.getAllByTestId("programme-row-newer")).toHaveLength(1);
  });

  it("what a child has from a friend is not on the guardian's phone", () => {
    client.setQueryData(programmesKey(mockMe, CHILD), list([listed()], { personId: CHILD }));
    client.setQueryData(programmeKey(mockMe, COPY), copy({ personId: CHILD }));
    expect(onPhone()).not.toContain("Veras program");
    client.setQueryData(programmesKey(mockMe, mockMe), list([listed()]));
    client.setQueryData(programmeKey(mockMe, COPY), copy());
    expect(onPhone()).toContain("Veras program");
  });
});

describe("a copy of what a friend gave", () => {
  beforeEach(() => {
    mockParams = { programmeId: COPY };
    // From a while ago, so it is read again when there is coverage.
    client.setQueryData(programmeKey(mockMe, COPY), copy(), { updatedAt: 1 });
    client.setQueryData(programmesKey(mockMe, mockMe), list([listed()]), { updatedAt: 1 });
    answers[LIST] = list([listed()]);
    answers[PROGRAMME] = copy();
  });

  it("is read, done and deleted without coverage, but not changed or given", () => {
    onlineManager.setOnline(false);
    show(<ProgrammeScreen />);
    expect(screen.getByTestId("programme-from")).toHaveTextContent(/Program från Vera Ek/);
    expect(screen.getByTestId("session-start")).toBeTruthy();
    expect(screen.getByTestId("programme-fixed")).toHaveTextContent(/ge vidare/);
    for (const id of ["programme-edit", "programme-give"])
      expect(screen.queryByTestId(id)).toBeNull();
    screen.unmount();
    show(<EditProgrammeScreen />);
    expect(screen.getByTestId("not-found")).toBeTruthy();
  });

  it("is reported as the copy that was read", async () => {
    show(<ProgrammeScreen />);
    fireEvent.press(await screen.findByTestId("friend-programme-report"));
    press("report-reason-other");
    mockApi.POST.mockResolvedValue({ data: undefined });
    press("comment-report-send");
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    expect(mockApi.POST).toHaveBeenCalledWith(`${ONE}/report`, {
      ...at,
      body: { reason: "other", note: null, copy: true },
    });
    expect(cachedProgramme(client, mockMe, COPY)).toBeUndefined();
  });

  it("leads to the newer version, which nobody has to take", async () => {
    answers[PROGRAMME] = copy({}, { newer: true });
    show(<ProgrammeScreen />);
    fireEvent.press(await screen.findByTestId("programme-newer-show"));
    expect(mockRouter.push).toHaveBeenCalledWith(`/my-training/friends/programmes/${GIFT}`);
  });

  it("loses the name, the pictures and their files when the list is read again", async () => {
    answers[LIST] = list([
      listed({ fromFriend: origin({ person: null, friendProgrammeId: null }) }),
    ]);
    show(<ProgrammesScreen />);
    await waitFor(() =>
      expect(screen.getByTestId("programme-row-from")).toHaveTextContent("Program från en vän"),
    );
    expect(cachedProgramme(client, mockMe, COPY)).toMatchObject({
      media: [],
      fromFriend: { person: null },
      content: { title: "Veras program" },
    });
    expect(onPhone()).not.toContain("Vera Ek");
    expect([...(mockKeepOnly.mock.lastCall as [string, Set<string>])[1]]).toEqual([]);
  });

  it("and at once when one ends the friendship on this phone", () => {
    friendGone(client, mockMe, NILS);
    expect(cachedProgramme(client, mockMe, COPY)?.media).toHaveLength(1);
    friendGone(client, mockMe, VERA);
    expect(onPhone()).not.toContain("Vera Ek");
    expect([...(mockKeepOnly.mock.lastCall as [string, Set<string>])[1]]).toEqual([]);
  });

  it("without a name says nothing about why", async () => {
    answers[PROGRAMME] = copy({ media: [] }, { person: null, friendProgrammeId: null });
    show(<ProgrammeScreen />);
    await waitFor(() =>
      expect(screen.getByTestId("programme-from")).toHaveTextContent(/Program från en vän/),
    );
    expect(words()).not.toMatch(/tagit tillbaka|inte längre vänner|slutat/i);
    expect(screen.queryByTestId("friend-programme-report")).toBeNull();
  });
});

describe("giving", () => {
  it("starts from one's own programme, not from a leader's or a friend's", async () => {
    show(<ProgrammeScreen />);
    fireEvent.press(await screen.findByTestId("programme-give"));
    expect(mockRouter.push).toHaveBeenCalledWith(`/my-training/programmes/give/${OWN}`);
    press("programme-remove");
    expect((alert.mock.lastCall as string[])[1]).toMatch(/finns det kvar hos dem/);
    screen.unmount();
    client.clear();
    const leaders = {
      ...{ clubName: "IF Exempel", author: null, toOne: false, givenAt: soon() },
      ...{ givenProgrammeId: null, newer: false },
    };
    for (const other of [programme({ given: leaders }), programme({ fromFriend: origin() })]) {
      client.clear();
      answers[PROGRAMME] = other;
      show(<ProgrammeScreen />);
      await screen.findByTestId("programme-fixed");
      expect(screen.queryByTestId("programme-give")).toBeNull();
      screen.unmount();
      show(<GiveScreen />);
      expect(await screen.findByTestId("not-found")).toBeTruthy();
      screen.unmount();
    }
  });

  it("says what stays behind and who reads it before, to the young", async () => {
    answers[FRIENDS] = friends({ guardiansRead: true });
    show(<GiveScreen />);
    expect(await screen.findByTestId("give-media")).toHaveTextContent(
      /följer inte med.*under 18 år/,
    );
    expect(screen.getByTestId("give-readers")).toHaveTextContent(/Bådas vårdnadshavare/);
  });

  it("and to adults, whose pictures go with it", async () => {
    answers[PROGRAMME] = programme({
      content: content("Mitt program", [PICTURE]),
      media: [picture],
    });
    show(<GiveScreen />);
    expect(await screen.findByTestId("give-media")).toHaveTextContent(/programmet följer med/);
    expect(screen.getByTestId("give-readers")).toHaveTextContent(/Bara den du ger programmet till/);
  });

  it("gives to several at once, and the same gift again when no answer came", async () => {
    show(<GiveScreen />);
    fireEvent(await screen.findByTestId(`give-to-${VERA}`), "valueChange", true);
    fireEvent(screen.getByTestId(`give-to-${NILS}`), "valueChange", true);
    mockApi.POST.mockRejectedValueOnce(new TypeError("Network request failed"));
    press("give-confirm");
    expect(await screen.findByTestId("form-error")).toBeTruthy();
    const items = [line(), line({ id: COPY, person: nils, mediaLeftOut: true })];
    mockApi.POST.mockResolvedValue({ data: { items, mediaLeftOut: true } });
    answers[GIVEN] = lines(items);
    press("give-confirm");
    expect(await screen.findByTestId("give-done")).toHaveTextContent(
      /Vera Ek, Nils Ek.*följde inte med/,
    );
    const [first, second] = mockApi.POST.mock.calls as [string, { body: { clientId: string } }][];
    expect(first![0]).toBe(GIVE);
    expect(first![1].body).toMatchObject({ personIds: [VERA, NILS] });
    expect(second![1].body.clientId).toBe(first![1].body.clientId);
    expect(screen.getByTestId("give-nobody")).toHaveTextContent(/alla dina vänner/);
  });

  it("happens at once or not at all, never later", async () => {
    show(<GiveScreen />);
    fireEvent(await screen.findByTestId(`give-to-${VERA}`), "valueChange", true);
    act(() => onlineManager.setOnline(false));
    expect(screen.queryByTestId("give-confirm")).toBeNull();
    expect(screen.getByTestId("give-programme-offline")).toBeTruthy();
    act(() => onlineManager.setOnline(true));
    await act(() => client.resumePausedMutations());
    expect(mockApi.POST).not.toHaveBeenCalled();
  });

  it("waits until what was written here is saved", async () => {
    client.setQueryData(programmeKey(mockMe, OWN), programme());
    saveProgramme(client, mockMe, {
      ...{ key: OWN, id: OWN, clientId: OWN, personId: mockMe, base: 1 },
      from: programme().content as never,
      content: content("Ändrat") as never,
    });
    answers[GIVEN] = lines([line({ newer: true })]);
    show(<GiveScreen />);
    fireEvent(await screen.findByTestId(`give-to-${NILS}`), "valueChange", true);
    expect(screen.getByTestId("give-not-saved")).toBeTruthy();
    press("give-confirm");
    expect(mockApi.POST).not.toHaveBeenCalled();
    expect(screen.queryByTestId("given-newest")).toBeNull();
  });

  it("asks whoever agreed to the first text again", async () => {
    answers[FRIENDS] = friends({
      sharing: { scope: "all", since: "2026-12-10T10:00:00Z", textVersion: 1 },
    });
    show(<GiveScreen />);
    const texts = withFallback("sv") as unknown as {
      consentTexts: { training_friends: { v2: string } };
    };
    expect(await screen.findByTestId("friends-consent-text")).toHaveTextContent(
      texts.consentTexts.training_friends.v2,
    );
    expect(screen.queryByTestId("give-confirm")).toBeNull();
    mockApi.PUT.mockResolvedValue({ data: undefined });
    answers[FRIENDS] = friends();
    press("friends-consent-give");
    expect(await screen.findByTestId("give-confirm")).toBeTruthy();
    expect((mockApi.PUT.mock.calls[0] as [string, { body: object }])[1].body).toMatchObject({
      scope: "all",
      textVersion: 2,
    });
  });

  it("shows the text when the server says that the yes was to another", async () => {
    show(<GiveScreen />);
    fireEvent(await screen.findByTestId(`give-to-${VERA}`), "valueChange", true);
    mockApi.POST.mockRejectedValue(problem(409, "training_friends_text"));
    press("give-confirm");
    // The app has no newer text than the one agreed to.
    expect(await screen.findByTestId("give-old-app")).toHaveTextContent(/Uppdatera appen/);
    answers[FRIENDS] = friends({
      sharing: { scope: "none", since: null, textVersion: 1, agreedAt: "2026-12-01T10:00:00Z" },
    });
    press("give-confirm");
    expect(await screen.findByTestId("friends-consent-text")).toBeTruthy();
    mockApi.PUT.mockRejectedValue(problem(409, "training_friends_text"));
    press("friends-consent-give");
    expect(await screen.findByTestId("friends-old-app")).toHaveTextContent(/Uppdatera appen/);
  });
});

describe("what one has given", () => {
  it("says to whom and when, and nothing of what became of it", async () => {
    answers[GIVEN] = lines([line({ changedAt: soon() })]);
    show(<GiveScreen />);
    expect(await screen.findByTestId("give-given")).toHaveTextContent(/Vera Ek/);
    const row = screen.getByTestId(`given-to-${VERA}`);
    expect(row).toHaveTextContent(
      /^Vera EkGivet [^·]+ · Nyaste versionen given [^·]+VisaTa tillbaka$/,
    );
    screen.unmount();
    // Even if a server were to say it, it is not shown.
    answers[ONE] = mineGiven({ state: "added", programmeId: COPY, newer: true });
    show(<FriendProgrammeScreen />);
    expect(await screen.findByTestId("friend-programme-who")).toHaveTextContent("Till Vera Ek");
    expect(words()).not.toMatch(/lagt till|tillagt|Inte nu|svarat|kopia/i);
    expect(screen.queryByTestId("friend-programme-answer")).toBeNull();
    expect(screen.queryByTestId("friend-programme-report")).toBeNull();
    expect(onPhone()).not.toContain('"given":true');
  });

  it("can be given to the same friend again when 30 days have passed, for everybody alike", async () => {
    answers[GIVEN] = lines([
      line({ givenAt: "2026-01-01T10:00:00Z" }),
      line({ id: COPY, person: nils }),
    ]);
    show(<GiveScreen />);
    expect(await screen.findByTestId(`give-to-${VERA}`)).toBeTruthy();
    expect(screen.queryByTestId(`give-to-${NILS}`)).toBeNull();
  });

  it("is given in its newest version after what stays behind and who reads is said", async () => {
    answers[FRIENDS] = friends({ guardiansRead: true });
    answers[GIVEN] = lines([line({ newer: true })]);
    show(<GivenScreen />);
    await screen.findByTestId("given-newest");
    await waitFor(() =>
      expect(client.getQueriesData({ queryKey: ["myTraining", "friends"] })).toHaveLength(1),
    );
    mockApi.POST.mockResolvedValue({ data: line() });
    press("given-newest");
    expect(mockApi.POST).not.toHaveBeenCalled();
    expect(await sayYes()).toMatch(/följer inte med.*Bådas vårdnadshavare/);
    await waitFor(() => expect(mockApi.POST).toHaveBeenCalledWith(`${ONE}/newest`, at));
  });

  it("is taken back after one more yes that tells nothing", async () => {
    answers[GIVEN] = lines([line()]);
    show(<GivenScreen />);
    await screen.findByTestId("given-take-back");
    press("given-take-back");
    mockApi.DELETE.mockResolvedValue({ data: undefined });
    answers[GIVEN] = lines([]);
    expect(await sayYes()).toMatch(/En vän som har lagt till programmet behåller texten/);
    await waitFor(() => expect(mockApi.DELETE).toHaveBeenCalledWith(ONE, at));
    await waitFor(() => expect(screen.queryByTestId("given-take-back")).toBeNull());
  });

  it("has only its name after 30 days", async () => {
    answers[ONE] = mineGiven({ content: null });
    show(<FriendProgrammeScreen />);
    expect(await screen.findByTestId("friend-programme-past")).toHaveTextContent(/30 dagar/);
    expect(screen.getByTestId("friend-programme-take-back")).toBeTruthy();
  });

  it("is only read by a guardian, and gone without coverage", async () => {
    mockParams = { personId: CHILD };
    answers[GIVEN] = lines([line({ programmeId: null })], { personId: CHILD, canChange: false });
    show(<GivenScreen />);
    expect(await screen.findByTestId("given-show")).toBeTruthy();
    expect(mockApi.GET).toHaveBeenCalledWith(GIVEN, {
      params: { query: { limit: 50, personId: CHILD } },
    });
    for (const id of ["given-take-back", "given-newest"])
      expect(screen.queryByTestId(id)).toBeNull();
    expect(onPhone()).not.toContain("Mitt program");
    act(() => onlineManager.setOnline(false));
    expect(screen.getByTestId("given-to-friends-offline")).toBeTruthy();
    expect(words()).not.toContain("Vera");
  });
});
