// SPDX-License-Identifier: AGPL-3.0-only
// The pages of a development plan (P3.41, docs/dpia-development-plan.md): the
// whole text before a yes, who reads always one tap away and by name, and
// said before the first word; nothing about anybody without a plan, and no
// count, score or reminder; what needs the network says so.
import { withFallback } from "@laganda/i18n";
import { addDays, localDate } from "@laganda/shared";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { Alert } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import DevelopmentScreen from "../app/(app)/development/index.tsx";
import DevelopmentPlanScreen from "../app/(app)/development-plans/[planId].tsx";
import GroupDevelopmentScreen from "../app/(app)/group-development/[groupId].tsx";

const PLAN = "0199a000-0000-7000-8000-0000000000a1";
const TEAM = "0199a000-0000-7000-8000-0000000000b1";
const TEAM_2 = "0199a000-0000-7000-8000-0000000000b2";
const VERA = "0199a000-0000-7000-8000-000000000001";
const VERSION = "0199a000-0000-7000-8000-0000000000e1";
const sv = withFallback("sv") as unknown as Record<string, unknown>;
const consentText = (sv.consentTexts as { development_plan: { v1: string } }).development_plan.v1;

const mockPush = jest.fn<void, [string]>();
const mockProtect = jest.fn<void, [boolean, string]>();
let mockParams: Record<string, string> = {};
let mockOnline = true;
jest.mock("expo-router", () => ({
  router: { push: (to: string) => mockPush(to), back: jest.fn(), replace: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));
jest.mock("./protect-screen.ts", () => ({
  useProtectScreen: (on: boolean, key: string) => mockProtect(on, key),
}));
jest.mock("./form.tsx", () => ({
  ...jest.requireActual<object>("./form.tsx"),
  useOnline: () => mockOnline,
}));
jest.mock("../api/realtime.ts", () => ({ useRealtime: () => ({ connected: true }) }));
jest.mock("../api/chat-ids.ts", () => ({ messageId: () => "client-1" }));

const person = (id: string, givenName: string, isProtected = false) => ({
  ...{ id, givenName, familyName: "Ek", displayName: `${givenName} Ek`, protected: isProtected },
  picture: null,
});
const vera = person(VERA, "Vera");
const karin = person("c1", "Karin");
const mockVera = vera;
const mockKarin = karin;
const mockLibrary = [{ id: "i9", versionId: "v9", title: "Väggpass" }];
let mockReadsLibrary = false;
jest.mock("../api/queries.ts", () => ({
  useMe: () => ({ data: { person: mockVera, myTraining: true, developmentPlans: true } }),
  useMyClubs: () => ({
    data: {
      clubs: [
        {
          club: { id: "club-1", country: "SE", timeZone: "Europe/Stockholm" },
          permissions: mockReadsLibrary ? ["club.training_library.read"] : [],
        },
      ],
    },
  }),
  useRoster: () => ({
    data: {
      pages: [
        {
          items: [
            { person: mockVera, functions: ["member"] },
            { person: mockKarin, functions: ["coach"] },
          ],
        },
      ],
    },
  }),
}));
jest.mock("../api/training.ts", () => ({
  useTrainingItems: (_club: string, _q: string, on: boolean) => ({
    data: on ? { items: mockLibrary } : undefined,
  }),
}));
let mockProgrammes: unknown[] = [];
jest.mock("../api/training-programmes.ts", () => ({
  useProgrammes: () => ({ data: { items: mockProgrammes } }),
}));
let mockShared: Record<string, unknown[]> = {};
const mockAsked = jest.fn<void, [string]>();
jest.mock("../api/workout-sharing.ts", () => ({
  useSharedWorkouts: (groupId: string) => {
    mockAsked(groupId);
    return { data: { pages: [{ items: mockShared[groupId] ?? [] }] }, isPending: false };
  },
}));
const mockSave = jest.fn<void, [Record<string, unknown>]>();
let mockWaiting: unknown[] = [];
jest.mock("../api/outbox.ts", () => ({
  useOutbox: () => mockSave,
  usePendingWrites: () => mockWaiting,
}));

type Options = { onSuccess?: (value: unknown) => void } | undefined;
const mockChange = jest.fn<void, [unknown, Options]>();
const mockChanging = (what: string) => ({
  mutate: (change: unknown, options?: Options) => mockChange({ [what]: change }, options),
  reset: () => undefined,
  isPending: false,
  error: null,
});
let mockPlan: unknown;
let mockMine: unknown;
let mockPeople: unknown[] = [];
let mockFollowups: unknown[] = [];
let mockTalk: unknown;
let mockRefusedMessage: unknown;
const mockForgetMessage = jest.fn();
const mockRead = jest.fn<void, [string, unknown]>();
let mockRefused: unknown;
const mockForget = jest.fn();
let mockDraft: unknown = null;
let mockTemplates: unknown[] = [];
let mockChoices: unknown;
const mockMore = jest.fn();
let mockTeam: unknown = null;
let mockSent: unknown[] = [];
jest.mock("../api/development-plans.ts", () => ({
  useMyDevelopment: () => ({ items: mockPeople, pending: false, error: null, updatedAt: 0 }),
  useDevelopmentPlan: () => ({ data: mockPlan, isError: false, dataUpdatedAt: Date.now() }),
  useDevelopmentOf: () => mockMine,
  useFollowups: () => ({
    data: { pages: [{ items: mockFollowups }] },
    isSuccess: true,
    isError: false,
  }),
  useConversation: () => ({
    data: mockTalk ? { pages: [mockTalk] } : undefined,
    isError: false,
    dataUpdatedAt: Date.now(),
  }),
  useReadConversation: (planId: string, page: unknown) => mockRead(planId, page),
  useRefusedMessage: () => ({ refused: mockRefusedMessage, forget: mockForgetMessage }),
  useRefusedFollowup: () => ({ refused: mockRefused, forget: mockForget }),
  useFollowupTemplates: (_planId: string, on: boolean) => (on ? mockTemplates : []),
  useGoalChoices: () => ({
    data: mockChoices ? { pages: [mockChoices] } : undefined,
    hasNextPage: true,
    fetchNextPage: mockMore,
  }),
  useDraft: () => ({ asked: true, draft: mockDraft }),
  useChangeDraft: () => mockChanging("draft"),
  useChangePlan: () => mockChanging("plan"),
  useAnswerOffer: () => mockChanging("answer"),
  useDownloadPlan: () => mockChanging("download"),
  useTeamPlans: () => ({ data: { pages: [mockTeam] }, dataUpdatedAt: Date.now() }),
  useSentOffers: () => ({ data: { pages: [{ items: mockSent }] } }),
  useOfferPlan: () => mockChanging("offer"),
}));

const show = (children: ReactNode) =>
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 800 },
        insets: { top: 0, left: 0, right: 0, bottom: 0 },
      }}
    >
      <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
        {children}
      </IntlProvider>
    </SafeAreaProvider>,
  );
const press = (id: string) => fireEvent.press(screen.getByTestId(id));
/** The words of the whole screen. */
const words = () =>
  screen
    .queryAllByText(/./)
    .map((text) =>
      [text.props.children]
        .flat(9)
        .filter((c) => typeof c !== "object")
        .join(""),
    )
    .join("\n");
const last = () => mockChange.mock.calls.at(-1)!;

const club = (more: object = {}) => ({
  ...{ clubId: "club-1", clubName: "SVK", state: "none", planId: null, waitingFor: [] },
  ...{ readOnly: false, deletedOn: null, offers: [] },
  teams: [{ groupId: TEAM, groupName: "F2012", chosen: false }],
  ...more,
});
const of = (as: "person" | "guardian", mine: object, items: unknown[]) => ({
  person: vera,
  self: as === "person",
  mine: {
    ...{ personId: VERA, as, canConsent: true, birthDateMissing: false, askChild: false },
    ...mine,
    items,
  },
});
const offer = {
  ...{ id: "o1", groupId: TEAM, offeredBy: karin },
  ...{ createdAt: "2026-12-20T10:00:00Z", expiresAt: "2027-01-19T10:00:00Z" },
};
const CAN = {
  ...{ consent: false, decide: false, teams: false, propose: false },
  ...{ writeFollowup: false, end: false, download: false },
};
const goal = (id: string, more: object = {}) => ({
  ...{ id, status: "active", text: `Mål ${id}`, practice: "", exercises: [], programmes: [] },
  ...{ works: [], badges: [] },
  ...{ proposedAs: "person", proposedBy: vera, reworded: false, mine: false, canChange: false },
  ...{ agreedAt: "2026-12-01T10:00:00Z", closedAt: null, createdAt: "2026-12-01T10:00:00Z" },
  ...more,
});
const plan = (as: string, can: object, more: object = {}) => ({
  ...{ id: PLAN, clubId: "club-1", person: vera, as, state: "open", waitingFor: [] },
  ...{ readOnly: false, deletedOn: null, can: { ...CAN, ...can } },
  teams: [{ groupId: TEAM, groupName: "F2012" }],
  readers: [
    { person: vera, as: "person", groupId: null },
    { person: person("g1", "Maria"), as: "guardian", groupId: null },
    { person: karin, as: "leader", groupId: TEAM },
  ],
  ...{ readersHidden: 0, goals: [], nextFollowupOn: null },
  ...{ createdAt: "2026-12-01T10:00:00Z" },
  ...more,
});
const talk = (items: unknown[], more: object = {}) => ({
  ...{ items, nextCursor: null, unread: 0, canWrite: true, closed: null, readsFrom: null },
  ...more,
});
const message = (id: string, more: object = {}) => ({
  ...{ id, text: `Ord ${id}`, writtenAs: "leader", author: karin, goalId: null, mine: false },
  ...{ hidden: null, earlier: [], createdAt: "2026-12-20T17:00:00Z", editedAt: null },
  ...more,
});
const PERSON = {
  ...{ decide: true, teams: true, propose: true, writeFollowup: true },
  ...{ end: true, download: true },
};
const LEADER = { propose: true, writeFollowup: true };

beforeEach(() => {
  jest.clearAllMocks();
  mockOnline = true;
  mockReadsLibrary = false;
  mockParams = { planId: PLAN, groupId: TEAM };
  mockPlan = plan("person", PERSON);
  mockMine = { askChild: false, canConsent: true, items: [club({ planId: PLAN })] };
  mockPeople = [];
  mockFollowups = [];
  mockWaiting = [];
  mockProgrammes = [];
  mockRefused = undefined;
  mockRefusedMessage = undefined;
  mockTalk = talk([]);
  mockDraft = null;
  mockTemplates = [];
  mockChoices = undefined;
  mockTeam = { items: [], nextCursor: null };
  mockSent = [];
  mockShared = {};
});

describe("Min utveckling", () => {
  it("answers an offer: the whole text, then a yes of its own", () => {
    mockPeople = [of("person", {}, [club({ offers: [offer] })])];
    show(<DevelopmentScreen />);
    expect(words()).toContain("Karin Ek undrar om du vill ha en utvecklingsplan");
    expect(words()).toContain("Ledaren får inte veta att du har sagt nej.");
    expect(words()).not.toContain(consentText);
    press("development-offer-read");
    expect(words()).toContain(consentText);
    expect(words()).toContain("Alla som leder F2012 läser hela planen.");
    expect(mockChange).not.toHaveBeenCalled();
    press("plan-consent-yes");
    expect(last()[0]).toEqual({
      answer: {
        start: { clubId: "club-1", groupId: TEAM, textVersion: 1, childAsked: false },
      },
    });
    act(() => last()[1]!.onSuccess!(PLAN));
    expect(mockPush).toHaveBeenCalledWith(`/development-plans/${PLAN}`);
  });

  it("declines without telling anybody", () => {
    mockPeople = [of("person", {}, [club({ offers: [{ ...offer, offeredBy: null }] })])];
    show(<DevelopmentScreen />);
    expect(words()).toContain("En ledare undrar");
    press("development-offer-decline");
    expect(last()[0]).toEqual({ answer: { decline: "o1" } });
    act(() => last()[1]!.onSuccess!(null));
    expect(words()).toContain("Ledaren får inte veta varför.");
  });

  it("a guardian says that the child under 13 has been asked, before the yes", () => {
    mockPeople = [of("guardian", { askChild: true }, [club()])];
    show(<DevelopmentScreen />);
    press("development-create");
    expect(words()).not.toContain("Från 13 till 15 år");
    press("plan-consent-yes");
    expect(mockChange).not.toHaveBeenCalled();
    fireEvent(screen.getByTestId("plan-child-asked"), "valueChange", true);
    press("plan-consent-yes");
    expect(last()[0]).toMatchObject({
      answer: { start: { personId: VERA, childAsked: true } },
    });
  });

  it("has to choose the team when there are two", () => {
    const teams = [
      { groupId: TEAM, groupName: "F2012", chosen: false },
      { groupId: TEAM_2, groupName: "F2011", chosen: false },
    ];
    mockPeople = [of("person", {}, [club({ teams })])];
    show(<DevelopmentScreen />);
    press("development-create");
    press("plan-consent-yes");
    expect(mockChange).not.toHaveBeenCalled();
    fireEvent.press(screen.getByText("F2011"));
    press("plan-consent-yes");
    expect(last()[0]).toMatchObject({ answer: { start: { groupId: TEAM_2 } } });
  });

  it.each([
    ["a child under 13", "person", {}, "Be en av dina vårdnadshavare"],
    ["a guardian of somebody of 16", "guardian", {}, "Från 16 år svarar Vera Ek själv."],
    ["no birth date", "guardian", { birthDateMissing: true }, "medlemsansvarig"],
  ] as const)("says who answers: %s", (_what, as, more, said) => {
    mockPeople = [of(as, { canConsent: false, ...more }, [club()])];
    show(<DevelopmentScreen />);
    expect(words()).toContain(said);
    expect(screen.queryByTestId("development-create")).toBeNull();
  });

  it("opens an ended plan, says when it is deleted, and starts it again", () => {
    mockPeople = [
      of("person", {}, [
        club({ state: "ended", planId: PLAN, readOnly: true, deletedOn: "2027-01-28" }),
      ]),
    ];
    show(<DevelopmentScreen />);
    expect(words()).toContain("28 jan. 2027");
    press("development-open");
    expect(mockPush).toHaveBeenCalledWith(`/development-plans/${PLAN}`);
    press("development-again");
    expect(words()).toContain("Ja, starta igen");
    expect(words()).toContain(consentText);
  });

  it("looks like any address without anything where there is nothing", () => {
    show(<DevelopmentScreen />);
    expect(words()).toContain("Sidan finns inte");
    expect(words()).not.toMatch(/utveckling|plan/i);
  });

  it("without coverage nothing can be answered, and the page says so", () => {
    mockOnline = false;
    mockPeople = [of("person", {}, [club({ offers: [offer] })])];
    show(<DevelopmentScreen />);
    press("development-offer-decline");
    press("development-offer-read");
    press("plan-consent-yes");
    expect(mockChange).not.toHaveBeenCalled();
    expect(words()).toContain("Kräver anslutning.");
  });
});

describe("one plan", () => {
  it("one that is not there looks like any 404", () => {
    mockPlan = null;
    show(<DevelopmentPlanScreen />);
    expect(words()).toContain("Sidan finns inte");
    expect(words()).not.toMatch(/utveckling|plan/i);
  });

  it("who reads is one tap away, by name", () => {
    mockPlan = plan("person", PERSON, { readersHidden: 2 });
    show(<DevelopmentPlanScreen />);
    press("plan-readers-toggle");
    const said = words();
    for (const w of ["Maria Ek", "Karin Ek", "leder F2012", "och 2 till vars namn du inte kan se"])
      expect(said).toContain(w);
  });

  it("blocks screenshots when somebody in it is protected", () => {
    mockPlan = plan("leader", LEADER, { person: person(VERA, "Vera", true) });
    show(<DevelopmentPlanScreen />);
    expect(mockProtect).toHaveBeenCalledWith(true, `development-plan-${PLAN}`);
  });

  it("one's own: at most three goals, and a proposal cannot be the fourth", () => {
    mockPlan = plan("person", PERSON, {
      goals: [
        goal("a"),
        goal("b"),
        goal("c"),
        goal("p", {
          ...{ status: "proposed", agreedAt: null, proposedAs: "leader", proposedBy: null },
          ...{ canChange: true, reworded: true },
        }),
      ],
    });
    show(<DevelopmentPlanScreen />);
    expect(screen.queryByTestId("goal-new")).toBeNull();
    expect(words()).toContain("Planen har tre mål.");
    expect(words()).toContain("Föreslaget av en ledare, ändrat sedan dess");
    press("goal-yes");
    expect(mockChange).not.toHaveBeenCalled();
    press("goal-remove");
    expect(last()[0]).toEqual({ plan: { removeGoal: "p" } });
  });

  it("the person says yes to a proposal, and marks a goal as reached", () => {
    mockPlan = plan("person", PERSON, {
      goals: [goal("a"), goal("p", { status: "proposed", agreedAt: null })],
    });
    show(<DevelopmentPlanScreen />);
    press("goal-yes");
    expect(last()[0]).toEqual({ plan: { goalId: "p", status: "active" } });
    press("goal-reach");
    expect(last()[0]).toEqual({ plan: { goalId: "a", status: "reached" } });
  });

  it("writes a goal: who reads is said first, and it cannot be empty", () => {
    mockReadsLibrary = true;
    mockProgrammes = [{ id: "pr1", title: "Hemma" }];
    show(<DevelopmentPlanScreen />);
    press("goal-new");
    expect(words()).toContain("Dina vårdnadshavare läser allt som står i planen");
    expect(words()).toContain("Skriv inte diagnoser.");
    press("goal-save");
    expect(screen.getByTestId("field-error-goal-text")).toBeTruthy();
    expect(mockChange).not.toHaveBeenCalled();
    fireEvent.changeText(screen.getByTestId("field-goal-text"), " Skjuta oftare ");
    press("goal-add-exercise");
    press("goal-add-v9");
    press("goal-save");
    // Programmes that were not touched are not mentioned.
    expect(last()[0]).toEqual({
      plan: {
        goalId: null,
        goal: { text: "Skjuta oftare", practice: "", exercises: ["v9"] },
      },
    });
    fireEvent(screen.getByTestId("goal-programme-choice-pr1"), "valueChange", true);
    press("goal-save");
    expect(last()[0]).toMatchObject({ plan: { goal: { programmes: ["pr1"] } } });
  });

  it("has works and badges under a goal, one more at a time, at most five", () => {
    const work = (id: string, title: string, composer: string | null = null) => ({
      ...{ id, title, composer },
    });
    mockPlan = plan("person", PERSON, {
      goals: [
        goal("a", {
          canChange: true,
          works: [work("w1", "Sonat", "Clara Schumann")],
          badges: [{ id: "b1", name: "Simborgare", description: "200 meter" }],
        }),
      ],
    });
    mockChoices = {
      works: [work("w1", "Sonat"), work("w2", "Vals")],
      badges: [{ id: "b1", name: "Simborgare", description: null }],
      nextCursor: "w2",
    };
    show(<DevelopmentPlanScreen />);
    for (const w of ["Sonat, Clara Schumann", "Simborgare", "200 meter"])
      expect(words()).toContain(w);
    press("goal-change");
    // Untouched, they are not mentioned.
    press("goal-save");
    const sent = () => (last()[0] as { plan: { goal: object } }).plan.goal;
    expect(sent()).not.toHaveProperty("works");
    expect(sent()).not.toHaveProperty("badges");
    expect(screen.queryByTestId("goal-add-badge")).toBeNull();
    press("goal-add-work");
    expect(screen.queryByTestId("goal-add-w1")).toBeNull();
    press("goal-more-works");
    expect(mockMore).toHaveBeenCalled();
    press("goal-add-w2");
    fireEvent(screen.getByTestId("goal-has-b1"), "valueChange", false);
    press("goal-save");
    expect(sent()).toMatchObject({ works: ["w1", "w2"], badges: [] });
  });

  it("reads a plan that the phone kept from before there were works, badges and days", () => {
    const { works: _w, badges: _b, ...old } = goal("a");
    const { nextFollowupOn: _n, ...kept } = plan("leader", { ...LEADER }, { goals: [old] });
    mockPlan = kept;
    show(<DevelopmentPlanScreen />);
    expect(words()).toContain("Mål a");
    expect(screen.queryByTestId("goal-works")).toBeNull();
    expect(screen.queryByTestId("next-followup-on")).toBeNull();
  });

  it("a leader proposes, and is told nothing of programmes or of what is not shared", () => {
    mockProgrammes = [{ id: "pr1", title: "Hemma" }];
    mockPlan = plan("leader", LEADER, {
      goals: [
        goal("a", {
          exercises: [{ versionId: VERSION, itemId: "i1", title: "Skott" }],
          programmes: [{ id: "pr1", title: null }],
        }),
      ],
    });
    show(<DevelopmentPlanScreen />);
    expect(words()).toContain("Det är frivilligt att ha en plan.");
    expect(words()).not.toMatch(/träningsprogram|Träningen/i);
    expect(screen.queryByTestId("plan-training")).toBeNull();
    expect(screen.queryByTestId("plan-teams")).toBeNull();
    press(`goal-exercise-${VERSION}`);
    expect(mockPush).toHaveBeenCalledWith(`/development-exercise/${PLAN}/a/${VERSION}`);
    press("goal-new");
    expect(words()).toContain("Vera Ek och vårdnadshavarna läser det du skriver, direkt.");
    expect(words()).toContain("Här finns inget som bara ledare ser.");
    expect(screen.queryByTestId("goal-form-programmes")).toBeNull();
  });

  it("shows a leader what is shared with the team, from the first where there is something", () => {
    mockPlan = plan("leader", LEADER, {
      teams: [
        { groupId: TEAM, groupName: "F2012" },
        { groupId: TEAM_2, groupName: "F2011" },
      ],
    });
    const workout = { id: "w1", person: vera, form: "gym", day: "2026-12-14" };
    mockShared = {
      [TEAM_2]: [
        { ...workout, durationS: 1800, distanceM: null, climbM: null, measures: {}, pulse: null },
      ],
    };
    show(<DevelopmentPlanScreen />);
    expect(mockAsked.mock.calls.flat()).toEqual([TEAM, TEAM_2]);
    press("plan-workout-w1");
    expect(mockPush).toHaveBeenCalledWith(`/shared-workouts/${TEAM_2}/w1`);
  });

  it("a guardian of somebody from 13 proposes a goal and writes nothing about how it goes", () => {
    mockPlan = plan(
      "guardian",
      { propose: true, consent: false },
      {
        goals: [goal("a", { programmes: [{ id: "pr1", title: null }] })],
      },
    );
    show(<DevelopmentPlanScreen />);
    expect(screen.queryByTestId("followup-new")).toBeNull();
    expect(words()).toContain("Ett eget träningsprogram");
    press("goal-new");
    expect(words()).toContain("Du kan läsa allt och föreslå ett mål.");
  });

  it("a waiting plan asks for the reader's yes, with the whole text", () => {
    mockPlan = plan("guardian", { consent: true }, { state: "waiting", waitingFor: ["guardian"] });
    show(<DevelopmentPlanScreen />);
    expect(words()).toContain("Planen väntar på ditt svar.");
    expect(words()).toContain(consentText);
    press("plan-consent-yes");
    expect(last()[0]).toEqual({ plan: { consent: { textVersion: 1, childAsked: false } } });
  });

  it("adds a team after saying that its leaders read everything, and stops", () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    mockMine = {
      askChild: false,
      canConsent: true,
      items: [
        club({
          planId: PLAN,
          teams: [
            { groupId: TEAM, groupName: "F2012", chosen: true },
            { groupId: TEAM_2, groupName: "F2011", chosen: false },
          ],
        }),
      ],
    };
    show(<DevelopmentPlanScreen />);
    press(`plan-team-add-${TEAM_2}`);
    expect(words()).toContain("läser hela planen, också det som redan är skrivet");
    press("plan-team-add-yes");
    expect(last()[0]).toEqual({ plan: { addTeam: TEAM_2 } });
    press(`plan-team-remove-${TEAM}`);
    act(() => alert.mock.calls[0]![2]![1]!.onPress!());
    expect(last()[0]).toEqual({ plan: { removeTeam: TEAM } });
  });

  it("ends the plan after saying what happens, with a copy offered first", () => {
    show(<DevelopmentPlanScreen />);
    press("plan-end");
    expect(words()).toContain("Planen tas bort efter 30 dagar.");
    press("plan-download");
    expect(last()[0]).toEqual({ download: undefined });
    press("plan-end-yes");
    expect(last()[0]).toEqual({ plan: { end: true } });
  });
});

describe("how it goes", () => {
  const followup = (more: object = {}) => ({
    ...{ id: "f1", day: "2026-12-28", goalId: null, text: "Tio i rad", writtenAs: "leader" },
    ...{ author: null, mine: false, canChange: false, createdAt: "2026-12-28T10:00:00Z" },
    ...more,
  });

  it("is written without coverage too, for a day that is not to come", () => {
    mockOnline = false;
    mockPlan = plan("person", PERSON, { goals: [goal("a")] });
    show(<DevelopmentPlanScreen />);
    press("followup-new");
    press("followup-send");
    expect(mockSave).not.toHaveBeenCalled();
    fireEvent.changeText(screen.getByTestId("field-followup-text"), "Gick bra");
    fireEvent.press(screen.getAllByText("Mål a").at(-1)!);
    press("followup-send");
    expect(mockSave).toHaveBeenCalledWith({
      kind: "developmentFollowup",
      planId: PLAN,
      followup: {
        ...{ clientId: "client-1", text: "Gick bra", goalId: "a" },
        day: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) as string,
      },
    });
    expect(screen.queryByTestId("followup-form")).toBeNull();
  });

  it("what waits is shown as waiting, and only in its own plan", () => {
    const write = { clientId: "x1", text: "Sparat här", day: "2026-12-29", goalId: null };
    mockWaiting = [
      { kind: "developmentFollowup", planId: PLAN, followup: write },
      { kind: "developmentFollowup", planId: "p2", followup: { ...write, text: "Annan plan" } },
    ];
    show(<DevelopmentPlanScreen />);
    expect(words()).toContain("Sparat här");
    expect(words()).toContain("Det skickas när du har nät.");
    expect(words()).not.toContain("Annan plan");
  });

  it("what was refused is back in the field", () => {
    mockRefused = { text: "Mina ord", goalId: null };
    show(<DevelopmentPlanScreen />);
    expect(screen.getByTestId("field-followup-text").props.value).toBe("Mina ord");
    expect(words()).toContain("Texten finns kvar här");
    press("followup-send");
    expect(mockForget).toHaveBeenCalled();
  });

  it("a leader's draft is said to be their own, and needs the network", () => {
    mockPlan = plan("leader", LEADER);
    mockDraft = { text: "Tänker", goalId: null, expiresAt: "2027-01-12T10:00:00Z" };
    show(<DevelopmentPlanScreen />);
    press("followup-new");
    expect(screen.getByTestId("field-followup-text").props.value).toBe("Tänker");
    expect(words()).toContain("Bara du ser utkastet.");
    expect(words()).toContain("Skicka till Vera Ek");
    press("followup-keep-draft");
    expect(last()[0]).toEqual({ draft: { text: "Tänker", goalId: null } });
  });

  it("begins with a template, without coverage too: a copy after what is written", () => {
    mockOnline = false;
    mockTemplates = [
      { id: "m1", name: "Samtal", questions: ["Vad har gått bra?", "Vad vill du?"] },
    ];
    show(<DevelopmentPlanScreen />);
    press("followup-new");
    const field = () => screen.getByTestId("field-followup-text").props.value as string;
    expect(field()).toBe("");
    fireEvent.changeText(screen.getByTestId("field-followup-text"), "Bra vecka");
    press("followup-template-m1");
    expect(field()).toBe("Bra vecka\n\nVad har gått bra?\n\nVad vill du?\n");
    press("followup-send");
    expect(mockSave).toHaveBeenCalledWith(
      expect.objectContaining({
        followup: expect.objectContaining({
          text: "Bra vecka\n\nVad har gått bra?\n\nVad vill du?",
        }) as object,
      }),
    );
  });

  it("says nothing of templates or a day where there are none", () => {
    mockPlan = plan("guardian", { propose: true });
    show(<DevelopmentPlanScreen />);
    expect(screen.queryByTestId("next-followup")).toBeNull();
    mockPlan = plan("person", PERSON);
    show(<DevelopmentPlanScreen />);
    press("followup-new");
    expect(screen.queryByTestId("followup-templates")).toBeNull();
    expect(words()).not.toMatch(/försenad|saknar/i);
  });

  it("has a day for the next one, from tomorrow, that can be moved and taken away", () => {
    const today = localDate(new Date(), "Europe/Stockholm");
    const day = addDays(today, 14);
    show(<DevelopmentPlanScreen />);
    press("next-followup-open");
    press("next-followup-save");
    expect(screen.getByTestId("field-error-next-followup-day")).toBeTruthy();
    expect(mockChange).not.toHaveBeenCalled();
    screen.unmount();

    mockPlan = plan("person", PERSON, { nextFollowupOn: today });
    show(<DevelopmentPlanScreen />);
    press("next-followup-open");
    press("next-followup-save");
    expect(screen.getByTestId("field-error-next-followup-day")).toBeTruthy();
    expect(mockChange).not.toHaveBeenCalled();
    screen.unmount();

    mockPlan = plan("person", PERSON, { nextFollowupOn: day });
    show(<DevelopmentPlanScreen />);
    expect(screen.getByTestId("next-followup-on")).toBeTruthy();
    press("next-followup-open");
    press("next-followup-save");
    expect(last()[0]).toEqual({ plan: { nextFollowup: day } });
    press("next-followup-remove");
    expect(last()[0]).toEqual({ plan: { nextFollowup: null } });
    act(() => last()[1]!.onSuccess!(null));
    expect(words()).toContain("Dagen är borttagen.");
  });

  it("a day that has passed is not there, and whoever only reads sees the one to come", () => {
    const today = localDate(new Date(), "Europe/Stockholm");
    mockPlan = plan("guardian", { propose: true }, { nextFollowupOn: addDays(today, -1) });
    show(<DevelopmentPlanScreen />);
    expect(screen.queryByTestId("next-followup")).toBeNull();
    screen.unmount();
    mockPlan = plan("guardian", { propose: true }, { nextFollowupOn: addDays(today, 1) });
    show(<DevelopmentPlanScreen />);
    expect(words()).toContain("Den dagen får alla som läser planen en notis.");
    expect(screen.queryByTestId("next-followup-open")).toBeNull();
  });

  it("nobody but a leader has a draft", () => {
    show(<DevelopmentPlanScreen />);
    press("followup-new");
    expect(screen.queryByTestId("followup-keep-draft")).toBeNull();
    expect(words()).not.toContain("utkast");
  });

  it("names who wrote, or what they are, and lets one change one's own for a day", () => {
    mockFollowups = [
      followup(),
      followup({ id: "f2", mine: true, canChange: true, text: "Mitt", author: vera }),
    ];
    show(<DevelopmentPlanScreen />);
    expect(words()).toContain("En ledare");
    press("followup-change");
    fireEvent.changeText(screen.getByTestId("field-followup-change"), "Mitt, ändrat");
    press("followup-change-save");
    expect(last()[0]).toEqual({ plan: { followupId: "f2", text: "Mitt, ändrat" } });
  });
});

describe("a team's leader", () => {
  it("sees those the team has a plan with, and no word of others", () => {
    mockTeam = {
      items: [{ id: PLAN, person: vera, changedAt: "2026-12-28T10:00:00Z" }],
      nextCursor: null,
    };
    show(<GroupDevelopmentScreen />);
    press(`team-plan-${PLAN}`);
    expect(mockPush).toHaveBeenCalledWith(`/development-plans/${PLAN}`);
    expect(words()).not.toMatch(/har ingen plan|utan plan|\d+ av \d+/);
  });

  it("offers a plan, and is told that it is sent and nothing else", () => {
    mockSent = [
      {
        ...{ id: "o1", person: vera },
        ...{ createdAt: "2026-12-20T10:00:00Z", expiresAt: "2027-01-19T10:00:00Z" },
      },
    ];
    show(<GroupDevelopmentScreen />);
    expect(words()).toContain("Du får inte veta om någon har tackat nej.");
    press("offer-choose");
    // Those who take part, not the leaders.
    expect(screen.queryByTestId("offer-person-c1")).toBeNull();
    press(`offer-person-${VERA}`);
    press("offer-send");
    expect(last()[0]).toEqual({ offer: VERA });
    act(() => last()[1]!.onSuccess!(null));
    expect(words()).toContain("Erbjudandet är skickat.");
  });

  it("looks like any 404 where the club or the team does not use plans", () => {
    mockTeam = null;
    show(<GroupDevelopmentScreen />);
    expect(words()).toContain("Sidan finns inte");
  });
});

describe("the conversation", () => {
  const open = (items: unknown[], more: object = {}) => {
    mockTalk = talk(items, more);
    mockParams = { planId: PLAN, tab: "conversation" };
    show(<DevelopmentPlanScreen />);
  };

  it("is a tab of the plan, which says how much is new", () => {
    mockTalk = talk([message("m1")], { unread: 2 });
    show(<DevelopmentPlanScreen />);
    expect(screen.getByText("Samtalet: 2 nya meddelanden")).toBeTruthy();
    expect(screen.queryByTestId("message-m1")).toBeNull();
    expect(mockRead).not.toHaveBeenCalled();
    press("plan-tab-conversation");
    expect(screen.getByTestId("message-m1")).toBeTruthy();
    expect(screen.queryByTestId("plan-followups")).toBeNull();
    expect(mockRead).toHaveBeenCalledWith(PLAN, mockTalk);
    press("plan-tab-plan");
    expect(screen.getByTestId("plan-followups")).toBeTruthy();
  });

  it("is written without coverage too, about a goal, and shown as waiting", () => {
    mockOnline = false;
    mockPlan = plan("person", PERSON, { goals: [goal("a"), goal("b", { status: "reached" })] });
    open([]);
    expect(screen.getByTestId("plan-before-writing")).toBeTruthy();
    expect(screen.queryByText("Mål b")).toBeNull();
    fireEvent.press(screen.getByText("Mål a"));
    fireEvent.changeText(screen.getByTestId("field-message-text"), " Hur gör jag? ");
    press("message-send");
    expect(mockSave).toHaveBeenCalledWith({
      kind: "developmentMessage",
      planId: PLAN,
      message: { clientId: "client-1", text: "Hur gör jag?", goalId: "a" },
    });
    expect(screen.getByTestId("field-message-text").props.value).toBe("");
  });

  it("shows what waits, only in its own plan, and what was refused in the field", () => {
    const wait = (planId: string, clientId: string) => ({
      ...{ kind: "developmentMessage", planId },
      message: { clientId, text: "Väntar", goalId: null },
    });
    mockWaiting = [wait(PLAN, "w1"), wait("another", "w2")];
    mockRefusedMessage = { text: "Igen", goalId: null };
    open([]);
    expect(screen.getByTestId("message-waiting-w1")).toBeTruthy();
    expect(screen.queryByTestId("message-waiting-w2")).toBeNull();
    expect(screen.getByTestId("field-message-text").props.value).toBe("Igen");
  });

  it("says why nobody can write, and keeps the refused words within reach", () => {
    mockRefusedMessage = { text: "Mina ord", goalId: null };
    open([message("m1")], { canWrite: false, closed: "no_guardian" });
    expect(screen.queryByTestId("message-form")).toBeNull();
    expect(words()).toContain("Den som är under 18 år behöver ha en vårdnadshavare med i det.");
    expect(screen.getByText("Mina ord")).toBeTruthy();
    press("message-forget");
    expect(mockForgetMessage).toHaveBeenCalled();
  });

  it("a guardian of somebody from 13 is told that what they write is read", () => {
    mockPlan = plan("guardian", { propose: true });
    open([]);
    expect(words()).toContain("Vera Ek läser det du skriver, och det gör ledarna också.");
  });

  it("changes and takes back one's own, and reports only others'", () => {
    open([message("m1"), message("m2", { mine: true, author: vera, writtenAs: "person" })]);
    expect(screen.getAllByTestId("message-change-open")).toHaveLength(1);
    expect(screen.getAllByTestId("message-report-open")).toHaveLength(1);
    press("message-change-open");
    fireEvent.changeText(screen.getByTestId("field-message-change"), "Bättre ord");
    press("message-change-save");
    expect(last()[0]).toEqual({ plan: { messageId: "m2", text: "Bättre ord" } });
    act(() => last()[1]!.onSuccess!(null));
    expect(screen.getByText(/Meddelandet är ändrat/)).toBeTruthy();
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    press("message-remove");
    act(() => alert.mock.calls[0]![2]![1]!.onPress!());
    expect(last()[0]).toEqual({ plan: { removeMessage: "m2" } });
    press("message-report-open");
    press("message-report-send");
    expect(mockChange).toHaveBeenCalledTimes(2);
    fireEvent.press(screen.getByText("Mobbning, hot eller trakasserier"));
    press("message-report-send");
    expect(last()[0]).toEqual({
      plan: { reportMessage: "m1", reason: "bullying", note: null },
    });
  });

  it("shows what stood before a change, and nothing of what was taken back", () => {
    const earlier = [{ text: "Första orden", writtenAt: "2026-12-20T17:00:00Z" }];
    open([
      message("m1", { earlier, editedAt: "2026-12-20T18:00:00Z" }),
      message("m2", { hidden: "sender", text: "" }),
      message("m3", { hidden: "moderator", text: "" }),
    ]);
    expect(screen.queryByText("Första orden")).toBeNull();
    press("message-earlier");
    expect(screen.getByText("Första orden")).toBeTruthy();
    expect(screen.getByText("Meddelandet togs bort.")).toBeTruthy();
    expect(
      screen.getByText("Meddelandet har dolts av föreningens trygghetsansvariga."),
    ).toBeTruthy();
  });

  it("without coverage it is read, and nothing in it can be changed", () => {
    mockOnline = false;
    open([message("m1"), message("m2", { mine: true })]);
    expect(screen.getByText("Ord m1")).toBeTruthy();
    for (const id of ["message-change-open", "message-remove", "message-report-open"])
      expect(screen.queryByTestId(id)).toBeNull();
  });

  it("blocks screenshots when somebody in it is protected", () => {
    open([message("m1", { author: person("p9", "Elin", true) })]);
    expect(mockProtect).toHaveBeenCalledWith(true, `conversation-${PLAN}`);
  });
});
