// SPDX-License-Identifier: AGPL-3.0-only
// Moving a match between clubs in the app (P3.42 part D): asking, the answers
// and the choice, answering for the team, what is kept as a draft and offline,
// and that another club's words leave the phone when the request is over.
import { type ApiClient, ApiError } from "@laganda/api-client";
import { withFallback } from "@laganda/i18n";
import type { AskedMatchMove, MatchMove, MatchMoveStatus, MatchMoveTeam } from "@laganda/shared";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { Alert, Linking, Share } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import { forgetWhatIsOver, MATCH_MOVES } from "../api/match-moves-cache.ts";
import { keptOnPhone } from "../api/query-client.ts";
import MoveMatchScreen from "../app/(app)/activities/[activityId]/move.tsx";
import AskedMatchMoveScreen from "../app/(app)/groups/[groupId]/match-moves/[askId].tsx";
import AskedMatchMovesScreen from "../app/(app)/groups/[groupId]/match-moves/index.tsx";
import {
  keepMatchMoveDraft,
  keptMatchMoveDraft,
  openAccountCache,
  wipeAccountCache,
} from "../cache/account-cache.ts";
import { ThemeProvider } from "../theme.ts";
import { proposedTimes } from "./match-move-ask.tsx";
import { MatchMoveEntry } from "./match-move-entry.tsx";

const id = (n: number) => `0199a000-0000-7000-8001-${String(n).padStart(12, "0")}`;
const [MATCH, GROUP, ASK, MOVE, T1, T2, TEAM, LINK] = [1, 2, 3, 4, 5, 6, 7, 8].map(id) as [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
];
const [CLUB, OTHER, OURS, SECOND] = [9, 10, 11, 12].map(id) as [string, string, string, string];
const WORDS = "Hallen är stängd för reparation.";
const URL = "https://example.org/match-move/key";

const mockGET = jest.fn();
const mockPOST = jest.fn();
const mockPUT = jest.fn();
const mockDELETE = jest.fn();
const mockApi = {
  GET: mockGET,
  POST: mockPOST,
  PUT: mockPUT,
  DELETE: mockDELETE,
} as unknown as ApiClient;
jest.mock("../state/session.tsx", () => ({
  useSession: () => ({ personId: "me", viewingAs: null, api: mockApi }),
}));
const mockPush = jest.fn();
jest.mock("expo-router", () => ({
  router: { push: (href: string) => mockPush(href) as void },
  useLocalSearchParams: () => ({
    activityId: "0199a000-0000-7000-8001-000000000001",
    groupId: "0199a000-0000-7000-8001-000000000002",
    askId: "0199a000-0000-7000-8001-000000000003",
  }),
  useFocusEffect: () => undefined,
  Stack: { Screen: () => null },
  Link: ({ children }: { children: ReactNode }) => children,
}));

const kept = new Map<string, string>();
const secure = {
  get: (key: string) => Promise.resolve(kept.get(key) ?? null),
  set: (key: string, value: string) => Promise.resolve(void kept.set(key, value)),
  delete: (key: string) => Promise.resolve(void kept.delete(key)),
};
const alerted = jest.spyOn(Alert, "alert");
const shared = jest.spyOn(Share, "share");
const opened = jest.spyOn(Linking, "openURL");
const logged = (["log", "info", "warn", "error"] as const).map((level) =>
  jest.spyOn(console, level),
);

const DAY = 86_400_000;
/** 18.00 in Stockholm or an hour from it, some days ahead. */
const ahead = (days: number, hours = 0) =>
  new Date(
    Math.floor(Date.now() / DAY) * DAY + days * DAY + (17 + hours) * 3_600_000,
  ).toISOString();
const dayOf = (iso: string) => iso.slice(0, 10);

let client: QueryClient;
let activity: Record<string, unknown>;
let status: MatchMoveStatus;
let asked: AskedMatchMove | null;

const person = {
  id: id(20),
  displayName: "Sara Ledare",
  givenName: "Sara",
  familyName: "Ledare",
  protected: false,
};
const team = (values: Partial<MatchMoveTeam>): MatchMoveTeam => ({
  id: TEAM,
  kind: "team",
  club: "Norrby VK",
  name: "Norrby F13",
  gone: false,
  removed: false,
  answeredAt: null,
  answeredBy: null,
  counts: false,
  answers: [],
  link: null,
  ...values,
});
const byLink = (values: Partial<MatchMoveTeam> = {}) =>
  team({ id: LINK, kind: "link", club: null, name: "Lerum", ...values });
const move = (values: Partial<MatchMove>): MatchMove => ({
  id: MOVE,
  state: "open",
  from: { startsAt: ahead(10), endsAt: ahead(10, 2) },
  timeZone: "Europe/Stockholm",
  reason: "place",
  words: WORDS,
  askedBy: person,
  askedAt: new Date(Date.now() - DAY).toISOString(),
  expiresAt: ahead(5),
  times: [
    { id: T1, startsAt: ahead(12), endsAt: ahead(12, 2), agreed: false, inTheWay: [] },
    { id: T2, startsAt: ahead(13), endsAt: ahead(13, 2), agreed: false, inTheWay: [] },
  ],
  teams: [team({})],
  chosenTimeId: null,
  ...values,
});
const running = (values: Partial<MatchMove>, more: Partial<MatchMoveStatus> = {}) => ({
  canAsk: false,
  obstacle: "open_request" as const,
  applyIn: null,
  move: move(values),
  ...more,
});
const question = (values: Partial<AskedMatchMove>): AskedMatchMove => ({
  id: ASK,
  state: "open",
  club: "Bävern IF",
  team: "Bävern F13",
  opponent: "Strandviken",
  from: { startsAt: ahead(10), endsAt: ahead(10, 2) },
  timeZone: "Europe/Stockholm",
  askedAt: new Date(Date.now() - DAY).toISOString(),
  expiresAt: ahead(5),
  answeredAt: null,
  chosenTimeId: null,
  outcome: null,
  reason: "place",
  words: WORDS,
  askedBy: { name: "Bo Ledare" },
  otherTeams: 1,
  times: [
    {
      id: T1,
      startsAt: ahead(12),
      endsAt: ahead(12, 2),
      can: null,
      inTheWay: [
        {
          activityId: id(30),
          title: "Föräldramöte",
          kind: "meeting",
          allDay: false,
          startsAt: ahead(12),
          endsAt: ahead(12, 1),
        },
      ],
    },
    { id: T2, startsAt: ahead(13), endsAt: ahead(13, 2), can: null, inTheWay: [] },
  ],
  answeredBy: null,
  calendar: null,
  activityId: null,
  candidates: [
    {
      activityId: OURS,
      title: "Match",
      kind: "match",
      allDay: false,
      startsAt: ahead(10),
      endsAt: ahead(10, 2),
      opponent: "Bävern",
    },
  ],
  ...values,
});

const refusal = (code: string, httpStatus = 409) =>
  new ApiError(httpStatus, { detail: code } as never, undefined);
const settle = () =>
  act(async () => {
    await Promise.resolve();
  });
const show = async (page: ReactNode) => {
  const view = render(
    <QueryClientProvider client={client}>
      <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv") as never}>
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
  await settle();
  return view;
};
/** Presses the last alert's button that is not "cancel". */
const sayYes = async () => {
  const buttons = alerted.mock.calls.at(-1)?.[2] ?? [];
  await act(async () => {
    buttons.find((b) => b.style !== "cancel")?.onPress?.();
    await Promise.resolve();
  });
};
const press = async (testID: string) => {
  fireEvent.press(await screen.findByTestId(testID));
  await settle();
};
const disabled = (testID: string) =>
  (screen.getByTestId(testID).props as { accessibilityState?: { disabled?: boolean } })
    .accessibilityState?.disabled === true;
/** Everything that would be written to the phone. */
const onPhone = () =>
  JSON.stringify(
    client
      .getQueryCache()
      .findAll({ queryKey: [MATCH_MOVES] })
      .filter(keptOnPhone)
      .map((q) => [q.queryKey, q.state.data]),
  );

beforeEach(async () => {
  await wipeAccountCache("me", secure);
  await openAccountCache("me", secure);
  jest.clearAllMocks();
  alerted.mockImplementation(() => undefined);
  shared.mockResolvedValue({ action: "sharedAction" });
  opened.mockResolvedValue(true);
  onlineManager.setOnline(true);
  activity = {
    id: MATCH,
    clubId: CLUB,
    kind: "match",
    status: "scheduled",
    title: "Match mot Norrby",
    startsAt: ahead(10),
    endsAt: ahead(10, 2),
    allDay: false,
    timeZone: "Europe/Stockholm",
    canManage: true,
    groups: [{ id: GROUP, name: "SVK F13" }],
    location: { id: id(40), name: "Storhallen" },
  };
  status = { canAsk: true, obstacle: null, applyIn: null, move: null };
  asked = question({});
  client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 60_000, gcTime: Infinity },
      // No timer of what was sent outlives the tests.
      mutations: { gcTime: Infinity },
    },
  });
  mockGET.mockImplementation((path: string) => {
    if (path === "/api/v1/activities/{activityId}") return Promise.resolve({ data: activity });
    if (path.endsWith("/move")) return Promise.resolve({ data: status });
    if (path.endsWith("/move-teams"))
      return Promise.resolve({
        data: { items: [{ clubId: OTHER, club: "Norrby VK", groupId: TEAM, team: "Norrby F13" }] },
      });
    if (path.endsWith("/{askId}"))
      return asked ? Promise.resolve({ data: asked }) : Promise.reject(refusal("not_found", 404));
    if (path.endsWith("/match-moves"))
      return Promise.resolve({ data: { items: asked ? [asked] : [], nextCursor: null } });
    return Promise.reject(new Error(`not mocked: ${path}`));
  });
  mockPOST.mockImplementation((path: string) =>
    path.endsWith("/check")
      ? Promise.resolve({
          data: {
            timeZone: "Europe/Stockholm",
            items: [
              {
                startsAt: ahead(12),
                endsAt: ahead(12, 2),
                inTheWay: [
                  {
                    activityId: id(30),
                    title: "Föräldramöte",
                    kind: "meeting",
                    allDay: false,
                    startsAt: ahead(12),
                    endsAt: ahead(12, 1),
                  },
                ],
              },
            ],
          },
        })
      : Promise.resolve({ data: status }),
  );
  mockPUT.mockImplementation(() => Promise.resolve({ data: status }));
  mockDELETE.mockImplementation(() => Promise.resolve({ data: status }));
});
afterEach(() => {
  onlineManager.setOnline(true);
  client.clear();
  // Nobody's words, name or link in a log, whatever happened.
  for (const spy of logged) {
    expect(JSON.stringify(spy.mock.calls)).not.toMatch(
      /Hallen är stängd|Bo Ledare|match-move\/key/,
    );
  }
});

/** What the form holds when it was begun some other day. */
const draftOf = (more: object = {}) =>
  keepMatchMoveDraft(`ask:${MATCH}`, {
    ...{ times: [{ id: 1, date: dayOf(ahead(12)), time: "18:30" }], reason: "place" },
    ...{ words: "", teams: [], links: ["Lerum"], until: ahead(10) },
    ...more,
  });

describe("the way in from the match", () => {
  const entry = (values: object) =>
    show(<MatchMoveEntry activity={{ ...activity, ...values } as never} />);

  it("is for those who plan it, and says what is under way", async () => {
    const view = await entry({});
    fireEvent.press(screen.getByTestId("open-match-move"));
    expect(mockPush).toHaveBeenCalledWith(`/activities/${MATCH}/move`);
    expect(screen.queryByTestId("match-move-state")).toBeNull();
    view.unmount();
    await entry({
      move: {
        id: MOVE,
        state: "applying",
        agreed: { startsAt: "2027-01-10T17:00:00Z", endsAt: "2027-01-10T19:00:00Z" },
      },
    });
    expect(screen.getByTestId("match-move-state")).toHaveTextContent(
      "Lagen är överens om söndag 10 januari 2027 18:00–20:00. Matchen är kvar på sin gamla tid tills vidare.",
    );
  });

  it.each([
    [{ canManage: false }],
    [{ kind: "training" }],
    [{ status: "cancelled" }],
    [{ startsAt: new Date(Date.now() - 1000).toISOString() }],
  ])("is not there for %j", async (values) => {
    await entry(values);
    expect(screen.queryByTestId("open-match-move")).toBeNull();
  });
});

describe("asking", () => {
  it("shows what is in the way beside a time, finds a team and sends it all", async () => {
    status = { ...status, applyIn: { name: "Profixio", link: null } };
    draftOf({ links: [] });
    await show(<MoveMatchScreen />);
    expect(await screen.findByTestId("match-move-apply-in")).toHaveTextContent(/Profixio/);
    expect(await screen.findByText(/^Föräldramöte, /)).toBeTruthy();
    expect(disabled("match-move-send")).toBe(true);

    fireEvent.changeText(screen.getByTestId("field-match-move-search"), "norr");
    await press("match-move-search");
    await press(`match-move-add-${TEAM}`);
    fireEvent.changeText(screen.getByTestId("field-match-move-words"), ` ${WORDS} `);
    expect(screen.getByText(/Skriv inget om en enskild person/)).toBeTruthy();
    status = running({});
    await press("match-move-send");
    expect(mockPOST).toHaveBeenLastCalledWith(
      "/api/v1/activities/{activityId}/move",
      expect.objectContaining({
        body: {
          times: [{ startsAt: expect.stringContaining(dayOf(ahead(12))) as string }],
          reason: "place",
          words: WORDS,
          teams: [{ clubId: OTHER, groupId: TEAM }],
          links: [],
        },
      }),
    );
    expect(await screen.findByTestId("match-move-open")).toBeTruthy();
    expect(shared).not.toHaveBeenCalled();
    // Sent: nothing of it waits on the phone.
    expect(keptMatchMoveDraft(`ask:${MATCH}`)).toBeNull();
  });

  it("shares a new link at once, and keeps it nowhere", async () => {
    draftOf();
    await show(<MoveMatchScreen />);
    status = running({ teams: [byLink({ link: URL })] });
    await press("match-move-send");
    await waitFor(() => expect(shared).toHaveBeenCalledTimes(1));
    const { message } = shared.mock.calls[0]![0] as { message: string };
    expect(message).toContain(URL);
    expect(message).toContain("SVK F13");
    // The reason and the words are on the page behind the link, not in a chat.
    expect(message).not.toContain(WORDS);
    expect(await screen.findByText(/Länken visas bara nu/)).toBeTruthy();
    fireEvent.press(screen.getByLabelText("Skicka länken till Lerum"));
    expect(shared).toHaveBeenCalledTimes(2);
    expect(onPhone()).toContain("Lerum");
    expect(onPhone()).not.toContain(URL);
  });

  it("keeps what is filled in without coverage, sends nothing later, and says so", async () => {
    draftOf();
    const first = await show(<MoveMatchScreen />);
    await screen.findByTestId("match-move-form");
    act(() => onlineManager.setOnline(false));
    expect(await screen.findByTestId("match-move-offline")).toHaveTextContent(/kräver anslutning/);
    fireEvent.changeText(screen.getByTestId("field-match-move-words"), WORDS);
    fireEvent.press(screen.getByTestId("match-move-reason-clash"));
    expect(disabled("match-move-send")).toBe(true);
    fireEvent.press(screen.getByTestId("match-move-send"));
    first.unmount();
    act(() => onlineManager.setOnline(true));
    await settle();
    expect(mockPOST.mock.calls.filter(([path]) => String(path).endsWith("/move"))).toEqual([]);
    expect(client.getMutationCache().getAll()).toEqual([]);

    await show(<MoveMatchScreen />);
    expect(await screen.findByDisplayValue(WORDS)).toBeTruthy();
    expect(keptMatchMoveDraft(`ask:${MATCH}`)).toMatchObject({ reason: "clash", words: WORDS });
  });

  it("says why it cannot be asked", async () => {
    status = { ...status, canAsk: false, obstacle: "too_late" };
    await show(<MoveMatchScreen />);
    expect(await screen.findByTestId("match-move-obstacle")).toHaveTextContent(/Det är för sent/);
    expect(screen.queryByTestId("match-move-form")).toBeNull();
  });

  it("explains a refusal and keeps the draft", async () => {
    draftOf();
    await show(<MoveMatchScreen />);
    await screen.findByTestId("match-move-form");
    mockPOST.mockImplementation((path: string) =>
      Promise.reject(refusal(path.endsWith("/check") ? "invalid_input" : "match_move_declined")),
    );
    await press("match-move-send");
    expect(await screen.findByText(/Laget har redan sagt nej/)).toBeTruthy();
    expect(keptMatchMoveDraft(`ask:${MATCH}`)).toMatchObject({ links: ["Lerum"] });
  });

  it("knows a time that cannot be proposed", () => {
    const match = { startsAt: "2027-03-20T17:00:00.000Z", timeZone: "Europe/Stockholm" };
    const now = Date.parse("2027-03-01T12:00:00Z");
    const problems = (...times: [string, string][]) =>
      proposedTimes(
        times.map(([date, time], i) => ({ id: i, date, time })),
        match,
        now,
      ).map((p) => p.problem ?? p.startsAt);
    expect(
      problems(
        ["2027-03-01", "12:00"],
        ["2027-03-20", "18:00"],
        ["2027-03-21", "18:00"],
        ["2027-03-21", "18:00"],
        // Summer time begins.
        ["2027-03-28", "02:30"],
        ["2027-03-28", "18:00"],
        ["", "18:00"],
      ),
    ).toEqual([
      "past",
      "same",
      "2027-03-21T17:00:00.000Z",
      "twice",
      "noSuchTime",
      "2027-03-28T16:00:00.000Z",
      null,
    ]);
  });
});

describe("the request", () => {
  const answered = new Date(Date.now() - 3_600_000).toISOString();
  const both = [
    { timeId: T1, can: true },
    { timeId: T2, can: false },
  ];
  const agreedOn = (teams: MatchMoveTeam[]) =>
    running({ teams, times: move({}).times.map((x, i) => ({ ...x, agreed: i === 0 })) });

  it("reads out each team's answer, and a leader without a name as a leader", async () => {
    status = running({
      teams: [
        team({ answeredAt: answered, counts: true, answers: both }),
        byLink({
          answeredAt: answered,
          answeredBy: { name: "Kim", role: "tränare" },
          answers: both,
        }),
      ],
    });
    await show(<MoveMatchScreen />);
    expect(await screen.findByLabelText("Norrby F13: kan")).toBeTruthy();
    expect(screen.getByLabelText("Norrby F13: kan inte")).toBeTruthy();
    expect(screen.getByLabelText("Lerum: kan (inte bekräftat)")).toBeTruthy();
    expect(screen.getByText(/Svarade: en ledare i laget, /)).toBeTruthy();
    expect(screen.getByText(/Svarade: Kim, tränare, /)).toBeTruthy();
    // Beside what can be chosen, always.
    expect(screen.getByTestId("match-move-rules")).toHaveTextContent(/Förbundets regler gäller/);

    fireEvent.press(screen.getByLabelText("Bekräfta svaret från Kim, tränare"));
    await settle();
    expect(mockPOST).toHaveBeenLastCalledWith(
      "/api/v1/activities/{activityId}/moves/{moveId}/teams/{askId}/confirm",
      {
        params: { path: { activityId: MATCH, moveId: MOVE, askId: LINK } },
        body: { answeredAt: answered },
      },
    );
  });

  it("makes a new link after a question, and takes a team out", async () => {
    status = running({ teams: [team({}), byLink()] });
    await show(<MoveMatchScreen />);
    await press(`match-move-new-link-${LINK}`);
    expect(mockPOST).not.toHaveBeenCalled();
    const before = status;
    status = running({ teams: [team({}), byLink({ link: URL })] });
    await sayYes();
    await waitFor(() => expect(shared).toHaveBeenCalledTimes(1));
    status = before;
    await press(`match-move-remove-team-${TEAM}`);
    await sayYes();
    expect(mockDELETE).toHaveBeenCalledWith(
      "/api/v1/activities/{activityId}/moves/{moveId}/teams/{askId}",
      { params: { path: { activityId: MATCH, moveId: MOVE, askId: TEAM } } },
    );
  });

  it("changes the words and takes the request back", async () => {
    status = running({});
    await show(<MoveMatchScreen />);
    // The only team is not taken out: the request is taken back.
    expect(await screen.findByTestId("match-move-own-words")).toHaveTextContent(WORDS);
    expect(screen.queryByTestId(`match-move-remove-team-${TEAM}`)).toBeNull();
    await press("match-move-change-words");
    fireEvent.changeText(screen.getByTestId("field-match-move-words"), "");
    await press("match-move-save-words");
    expect(mockPUT).toHaveBeenLastCalledWith(
      "/api/v1/activities/{activityId}/moves/{moveId}/words",
      expect.objectContaining({ body: { words: null } }),
    );
    expect(screen.queryByTestId("match-move-save-words")).toBeNull();
    await press("match-move-withdraw");
    status = { ...status, canAsk: true, obstacle: null, move: move({ state: "withdrawn" }) };
    await sayYes();
    expect(await screen.findByText("Frågan är tillbakatagen.")).toBeTruthy();
    // What was written is not shown or kept when it is over.
    expect(screen.queryByText(WORDS)).toBeNull();
    expect(onPhone()).not.toContain(WORDS);
    await press("match-move-again");
    expect(await screen.findByTestId("match-move-form")).toBeTruthy();
  });

  it("chooses a time all can after a question, and says when the place is taken", async () => {
    status = agreedOn([team({ answeredAt: answered, counts: true, answers: both })]);
    await show(<MoveMatchScreen />);
    await press(`match-move-choose-${T1}`);
    expect(screen.queryByTestId(`match-move-choose-${T2}`)).toBeNull();
    expect(alerted.mock.calls[0]![1]).toMatch(/flyttas i er kalender.*Förbundets regler gäller/);
    expect(mockPOST).not.toHaveBeenCalled();
    status = {
      ...status,
      move: move({ state: "moved", chosenTimeId: T1 }),
      placeBooking: {
        status: "taken",
        spaceName: "Storhallen",
        requestId: null,
        kept: null,
        collisions: [],
      },
    };
    await sayYes();
    expect(mockPOST).toHaveBeenCalledWith(
      "/api/v1/activities/{activityId}/moves/{moveId}/choose",
      expect.objectContaining({ body: { timeId: T1 } }),
    );
    expect(await screen.findByTestId("match-move-moved")).toBeTruthy();
    expect(screen.getByTestId("match-move-place-taken")).toHaveTextContent(/platsen är upptagen/);
    await press("match-move-change-place");
    expect(mockPush).toHaveBeenCalledWith(`/activities/edit/${MATCH}`);
  });

  it("says so when a time is not agreed any more", async () => {
    status = agreedOn([team({ answeredAt: answered, counts: true, answers: both })]);
    await show(<MoveMatchScreen />);
    await press(`match-move-choose-${T1}`);
    mockPOST.mockRejectedValue(refusal("match_move_not_agreed"));
    status = running({});
    await sayYes();
    expect(await screen.findByText(/Alla lag kan inte den tiden längre/)).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId(`match-move-choose-${T1}`)).toBeNull());
  });

  it("leads to the federation's page with the agreed time to copy", async () => {
    status = running(
      { state: "applying", chosenTimeId: T1 },
      { applyIn: { name: "Profixio", link: "https://matcher.example.org/1" } },
    );
    await show(<MoveMatchScreen />);
    expect(await screen.findByText(/Matchen är kvar på sin gamla tid/)).toBeTruthy();
    expect(screen.getByLabelText("Kopiera tiden")).toBeTruthy();
    fireEvent.press(screen.getByText("Ansök i Profixio"));
    expect(opened).toHaveBeenCalledWith("https://matcher.example.org/1");
    // Agreed is not approved.
    expect(screen.queryByText(/godkän/i)).toBeNull();
  });

  it("is read without coverage, and nothing can be done with it then", async () => {
    status = agreedOn([team({ answeredAt: answered, counts: true, answers: both })]);
    const first = await show(<MoveMatchScreen />);
    await screen.findByTestId("match-move-open");
    first.unmount();
    onlineManager.setOnline(false);
    mockGET.mockRejectedValue(new TypeError("Network request failed"));
    await show(<MoveMatchScreen />);
    expect(screen.getByLabelText("Norrby F13: kan")).toBeTruthy();
    expect(screen.getByTestId("match-move-offline")).toBeTruthy();
    expect(disabled(`match-move-choose-${T1}`)).toBe(true);
    expect(disabled("match-move-withdraw")).toBe(true);
  });
});

describe("answering for the team", () => {
  it("lists what is asked, the state first, and more at a time", async () => {
    mockGET.mockImplementation((_path: string, { params }: { params: { query?: object } }) =>
      Promise.resolve({
        data:
          JSON.stringify(params.query) === "{}"
            ? { items: [question({})], nextCursor: ASK }
            : {
                items: [question({ id: SECOND, state: "moved", outcome: "moved" })],
                nextCursor: null,
              },
      }),
    );
    await show(<AskedMatchMovesScreen />);
    const row = await screen.findByTestId(`asked-match-move-${ASK}`);
    expect((row.props as { accessibilityLabel: string }).accessibilityLabel).toMatch(
      /^Väntar på ert svar\. Bävern F13 i Bävern IF vill flytta matchen .*Svara senast/,
    );
    fireEvent.press(row);
    expect(mockPush).toHaveBeenCalledWith(`/groups/${GROUP}/match-moves/${ASK}`);
    await press("asked-match-moves-more");
    expect(await screen.findByText("En tid är vald")).toBeTruthy();
    expect(screen.queryByTestId("asked-match-moves-more")).toBeNull();
  });

  it("answers every time, points out the match and sends what was seen", async () => {
    await show(<AskedMatchMoveScreen />);
    expect(await screen.findByTestId("asked-words")).toHaveTextContent(WORDS);
    expect(screen.getByTestId("asked-by")).toHaveTextContent("Frågar: Bo Ledare");
    expect(screen.getByText(/^Föräldramöte, /)).toBeTruthy();
    expect(disabled("answer-send")).toBe(true);
    const can = screen.getByTestId(`answer-${T1}-can`);
    expect(can.props).toMatchObject({
      accessibilityRole: "radio",
      accessibilityState: { checked: false },
      accessibilityLabel: expect.stringMatching(/ 20\d\d .*: Kan$/) as string,
    });
    fireEvent.press(can);
    expect(screen.getByTestId(`answer-${T1}-can`).props).toMatchObject({
      accessibilityState: { checked: true },
    });
    fireEvent.press(screen.getByTestId(`answer-${T2}-cannot`));
    fireEvent.press(screen.getByTestId(`answer-match-${OURS}`));
    const at = new Date().toISOString();
    mockPUT.mockImplementation(() => {
      asked = question({
        ...{ answeredAt: at, answeredBy: person, calendar: "pointed", activityId: OURS },
        times: question({}).times.map((x, i) => ({ ...x, can: i === 0 })),
      });
      return Promise.resolve({ data: asked });
    });
    await press("answer-send");
    expect(mockPUT).toHaveBeenCalledWith("/api/v1/groups/{groupId}/match-moves/{askId}/answer", {
      params: { path: { groupId: GROUP, askId: ASK } },
      body: {
        answers: [
          { timeId: T1, can: true },
          { timeId: T2, can: false },
        ],
        activityId: OURS,
        seenAnsweredAt: null,
      },
    });
    expect(await screen.findByTestId("answer-saved")).toBeTruthy();
    expect(screen.queryByTestId("answer-overtaken")).toBeNull();
    expect(keptMatchMoveDraft(`answer:${ASK}`)).toBeNull();
    // Nothing has been changed: nothing to send.
    expect(disabled("answer-send")).toBe(true);
    fireEvent.press(screen.getByTestId("answer-match-none"));
    await press("answer-send");
    expect(mockPUT).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({
        body: expect.objectContaining({ activityId: null, seenAnsweredAt: at }) as object,
      }),
    );
  });

  it("shows a colleague's answer before one's own replaces it", async () => {
    await show(<AskedMatchMoveScreen />);
    await press(`answer-${T1}-can`);
    await press(`answer-${T2}-can`);
    const at = new Date().toISOString();
    asked = question({
      ...{ answeredAt: at, answeredBy: person },
      times: question({}).times.map((x) => ({ ...x, can: false })),
    });
    mockPUT.mockRejectedValueOnce(refusal("match_move_answer_changed"));
    await press("answer-send");
    expect(await screen.findByTestId("answer-overtaken")).toBeTruthy();
    expect(screen.getAllByLabelText(/: Kan inte$/)).toHaveLength(2);
    mockPUT.mockResolvedValue({ data: asked });
    await press("answer-use-mine");
    await press("answer-send");
    expect(mockPUT).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({
        body: {
          answers: [
            { timeId: T1, can: true },
            { timeId: T2, can: true },
          ],
          seenAnsweredAt: at,
        },
      }),
    );
  });

  it("keeps the answer as a draft without coverage", async () => {
    const first = await show(<AskedMatchMoveScreen />);
    await screen.findByTestId("answer-form");
    act(() => onlineManager.setOnline(false));
    await press(`answer-${T1}-can`);
    await press(`answer-${T2}-cannot`);
    expect(screen.getByTestId("match-move-offline")).toBeTruthy();
    expect(disabled("answer-send")).toBe(true);
    first.unmount();
    act(() => onlineManager.setOnline(true));
    await settle();
    expect(mockPUT).not.toHaveBeenCalled();
    await show(<AskedMatchMoveScreen />);
    expect((await screen.findByTestId(`answer-${T2}-cannot`)).props).toMatchObject({
      accessibilityState: { checked: true },
    });
  });

  it.each([
    [{ state: "moved", outcome: "no_place" }, /platsen är upptagen/],
    [{ state: "moved", outcome: "none" }, /Lägg in den på den nya tiden/],
    [{ state: "moved", outcome: null }, /ändras strax/],
    [{ state: "applying" }, /kvar på sin gamla tid/],
    [{ state: "withdrawn" }, /tagit tillbaka frågan/],
    // Its time has passed, and the server has not said so yet.
    [{ state: "open", expiresAt: new Date(Date.now() - 1000).toISOString() }, /Ingen tid valdes/],
  ] as const)("says what became of it: %j", async (values, text) => {
    asked = question({ ...values, chosenTimeId: T1 });
    await show(<AskedMatchMoveScreen />);
    expect(await screen.findByTestId("asked-outcome-text")).toHaveTextContent(text);
    expect(screen.queryByTestId("answer-form")).toBeNull();
    expect(screen.queryByText(WORDS) !== null).toBe(values.state === "applying");
  });

  it("names nobody where the server names nobody, and says when it is gone", async () => {
    asked = question({ askedBy: null });
    const first = await show(<AskedMatchMoveScreen />);
    expect(await screen.findByTestId("asked-by")).toHaveTextContent("Frågar: en ledare i laget");
    first.unmount();
    asked = null;
    await show(<AskedMatchMoveScreen />);
    expect(await screen.findByText("Frågan finns inte längre.")).toBeTruthy();
    expect(onPhone()).not.toContain(WORDS);
  });
});

describe("what the phone keeps", () => {
  it("lets the words go when the request's time is over, and old drafts", async () => {
    await show(<AskedMatchMoveScreen />);
    await screen.findByTestId("asked-words");
    draftOf();
    keepMatchMoveDraft("ask:later", { until: ahead(30) });
    expect(onPhone()).toContain(WORDS);
    act(() => forgetWhatIsOver(client));
    expect(onPhone()).toContain(WORDS);
    expect(keptMatchMoveDraft(`ask:${MATCH}`)).not.toBeNull();
    act(() => forgetWhatIsOver(client, Date.parse(ahead(20))));
    expect(onPhone()).not.toContain(WORDS);
    expect(onPhone()).toContain("Bävern F13");
    expect(keptMatchMoveDraft(`ask:${MATCH}`)).toBeNull();
    expect(keptMatchMoveDraft("ask:later")).not.toBeNull();
  });

  it("lets them go when the list says that it is over", async () => {
    const first = await show(<AskedMatchMoveScreen />);
    await screen.findByTestId("asked-words");
    first.unmount();
    asked = question({ state: "withdrawn", words: null });
    await show(<AskedMatchMovesScreen />);
    expect(await screen.findByText("Avslutad")).toBeTruthy();
    expect(onPhone()).not.toContain(WORDS);
  });

  it("does not keep what was looked up while asking", async () => {
    draftOf();
    await show(<MoveMatchScreen />);
    expect(await screen.findByText(/^Föräldramöte, /)).toBeTruthy();
    fireEvent.changeText(screen.getByTestId("field-match-move-search"), "norr");
    await press("match-move-search");
    await screen.findByTestId(`match-move-add-${TEAM}`);
    expect(onPhone()).not.toMatch(/Föräldramöte|Norrby/);
  });

  it("has nothing left after logging out", async () => {
    draftOf({ words: WORDS });
    keepMatchMoveDraft(`answer:${ASK}`, { until: ahead(5) });
    await wipeAccountCache("me", secure);
    await openAccountCache("me", secure);
    expect(keptMatchMoveDraft(`ask:${MATCH}`)).toBeNull();
    expect(keptMatchMoveDraft(`answer:${ASK}`)).toBeNull();
  });
});
