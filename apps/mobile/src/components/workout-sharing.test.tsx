// SPDX-License-Identifier: AGPL-3.0-only
// Sharing one's workouts with a team's leaders (P3.25 part D): who reads is
// said by name, nothing is sent before one has seen how it looks and said yes,
// health is asked once more, a guardian of a child from 13 only reads; the
// leader's pages say nothing about what is not there; tips are suggestions.
import { withFallback } from "@laganda/i18n";
import { fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { Alert } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import GroupTipsScreen, { readTip } from "../app/(app)/group-tips/[groupId].tsx";
import SharingScreen from "../app/(app)/my-training/sharing.tsx";
import SharedWorkoutScreen from "../app/(app)/shared-workouts/[groupId]/[workoutId].tsx";
import SharedWorkoutsScreen from "../app/(app)/shared-workouts/[groupId]/index.tsx";
import { MyTips } from "./training-tips.tsx";
import { OwnWorkoutComments } from "./workout-comments.tsx";
import { WorkoutAudience } from "./workout-sharing.tsx";

const ME = "0199a000-0000-7000-8000-000000000001";
const TEAM = "0199a000-0000-7000-8000-0000000000b1";
const WORKOUT = "0199a000-0000-7000-8000-0000000000c1";
const TIP = "0199a000-0000-7000-8000-0000000000d1";

const mockPush = jest.fn<void, [string]>();
const mockProtect = jest.fn<void, [boolean, string]>();
let mockParams: Record<string, string> = {};
let mockOnline = true;
jest.mock("expo-router", () => ({
  router: { push: (to: string) => mockPush(to), back: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));
jest.mock("../state/session.tsx", () => ({ useSession: () => ({ viewingAs: null }) }));
jest.mock("./protect-screen.ts", () => ({
  useProtectScreen: (on: boolean, key: string) => mockProtect(on, key),
}));
jest.mock("./form.tsx", () => ({
  ...jest.requireActual<object>("./form.tsx"),
  useOnline: () => mockOnline,
}));

const person = (id: string, givenName: string, isProtected = false) => ({
  ...{ id, givenName, familyName: "Ek", displayName: `${givenName} Ek`, protected: isProtected },
  picture: null,
});
const coach = person("c1", "Karin");
let mockPerson: Record<string, unknown> = {};
jest.mock("../api/my-training.ts", () => ({
  useMyTraining: () => ({ data: { people: [mockPerson], personId: ME }, isError: false }),
  useExampleWorkout: () => WORKOUT,
}));
jest.mock("../api/queries.ts", () => ({
  useGroup: () => ({ data: { clubId: "club-1" } }),
  useMyClubs: () => ({ data: { clubs: [] } }),
  useRoster: () => ({
    data: {
      pages: [
        {
          items: [
            { person: mockPlayer, functions: ["member"] },
            { person: mockCoach, functions: ["coach"] },
          ],
        },
      ],
    },
  }),
}));
const mockCoach = coach;
const mockPlayer = person("p1", "Vera");

const mockChange = jest.fn<void, [unknown, { onSuccess?: () => void } | undefined]>();
const mockKinds = jest.fn<void, [unknown, unknown]>();
let mockShares: unknown;
let mockSharing: unknown;
let mockComments: unknown;
let mockList: Record<string, unknown> = {};
let mockOne: Record<string, unknown> = {};
let mockTips: unknown[] = [];
let mockSent: unknown[] = [];
const mockChanging = () => ({
  mutate: (change: unknown, options?: { onSuccess?: () => void }) => mockChange(change, options),
  reset: () => undefined,
  isPending: false,
  isSuccess: false,
  error: null,
});
jest.mock("../api/workout-sharing.ts", () => ({
  useTrainingShares: () => ({ data: mockShares, dataUpdatedAt: Date.now() }),
  useWorkoutSharing: () => ({ data: mockSharing, isError: false }),
  useWorkoutComments: () => ({ data: mockComments }),
  useAsShared: (workoutId: unknown, kinds: unknown) => {
    mockKinds(workoutId, kinds);
    return { data: mockOne.data };
  },
  useChangeSharing: () => mockChanging(),
  useChangeComments: () => mockChanging(),
  useLeaderComments: () => mockChanging(),
  useSharedWorkouts: () => mockList,
  useSharedWorkout: () => mockOne,
  useTrainingTips: () => ({ data: { items: mockTips } }),
  useDismissTip: () => mockChanging(),
  useGroupTips: () => ({ data: { pages: [{ open: true, items: mockSent }] } }),
  useChangeGroupTips: () => mockChanging(),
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

const share = (more: object = {}) => ({
  ...{ groupId: TEAM, groupName: "F2012", clubId: "club-1", clubName: "SVK", open: true },
  ...{ scope: "none", kinds: [], since: null, chosenAt: null, endedAtThirteen: false },
  ...{ leaders: [coach], leadersHidden: 2 },
  ...more,
});
const detail = (more: object = {}) => ({
  ...{ id: WORKOUT, person: mockPlayer, form: "gym", day: "2026-12-14" },
  ...{ durationS: 1800, distanceM: null, climbM: null, measures: {}, pulse: null, feeling: null },
  exercises: [{ name: null, sets: [{ reps: 5, weightG: 60_000, seconds: null }] }],
  ...more,
});
const comment = (more: object = {}) => ({
  ...{ id: "k1", author: coach, writtenAs: "leader", mine: false, text: "Bra jobbat!" },
  createdAt: "2026-12-14T10:00:00Z",
  ...more,
});

beforeEach(() => {
  mockParams = {};
  mockOnline = true;
  mockPerson = {
    ...{ person: person(ME, "Anna"), self: true, consentedAt: "2026-12-01T10:00:00Z" },
    ...{ canConsent: true, birthDateMissing: false, canManage: true, audience: "self" },
  };
  mockShares = { personId: ME, canChoose: true, items: [share()] };
  mockOne = { data: detail({ comments: [] }) };
  mockTips = [];
  mockSent = [];
  for (const mock of [mockPush, mockProtect, mockChange, mockKinds]) mock.mockClear();
});

describe("what a team's leaders get", () => {
  it("is said yes to after seeing it, with the leaders named before and after", () => {
    show(<SharingScreen />);
    expect(screen.getByTestId("sharing-free")).toHaveTextContent(
      "Du behöver inte dela. Det påverkar inte uttagningar.",
    );
    expect(screen.getByTestId("share-leaders")).toHaveTextContent(/Karin Ek.*och 2 till/);
    press("share-choose");
    // Nothing is chosen for one: there is no way on until one has.
    expect(screen.queryByTestId("share-next")).toBeNull();
    press("share-scope-all");
    press("share-next");
    expect(screen.getByTestId("share-leaders")).toHaveTextContent(/Karin Ek/);
    expect(screen.getByTestId("share-preview")).toHaveTextContent(/Egen övning/);
    expect(mockKinds).toHaveBeenLastCalledWith(WORKOUT, ["basic", "sets"]);
    expect(screen.getByTestId("share-review-scope")).toHaveTextContent(/från och med i dag/);
    expect(screen.getByTestId("share-consent-text")).toHaveTextContent(/Jag går med på/);
    expect(mockChange).not.toHaveBeenCalled();
    press("share-give");
    expect(mockChange.mock.calls[0]![0]).toEqual({
      groupId: TEAM,
      personId: ME,
      share: {
        ...{ scope: "all", kinds: ["basic", "sets"], includeOlder: false },
        ...{ textVersion: 1, confirmHealth: false },
      },
    });
  });

  it("has pulse and feeling only after one more question, and a no takes them away", () => {
    show(<SharingScreen />);
    press("share-choose");
    press("share-scope-chosen");
    fireEvent(screen.getByTestId("share-kind-pulse"), "valueChange", true);
    press("share-next");
    expect(screen.queryByTestId("share-give")).toBeNull();
    expect(screen.getByTestId("share-health")).toHaveTextContent(/Pulsen kan visa/);
    press("share-health-yes");
    press("share-give");
    expect(mockChange.mock.calls[0]![0]).toMatchObject({
      share: { kinds: ["basic", "sets", "pulse"], confirmHealth: true },
    });
    press("share-back");
    press("share-next");
    press("share-health-no");
    press("share-give");
    expect(mockChange.mock.calls[1]![0]).toMatchObject({
      share: { kinds: ["basic", "sets"], confirmHealth: false },
    });
  });

  it("does not ask again about pulse that is shared already", () => {
    mockShares = {
      ...{ personId: ME, canChoose: true },
      items: [share({ scope: "all", kinds: ["basic", "pulse"], since: "2026-12-01T00:00:00Z" })],
    };
    show(<SharingScreen />);
    expect(screen.getByTestId("share-state")).toHaveTextContent(/från och med 1 dec. 2026/);
    press("share-choose");
    press("share-next");
    expect(screen.getByTestId("share-review-scope")).toHaveTextContent(/1 dec. 2026/);
  });

  it("ends with one yes", () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    mockShares = {
      ...{ personId: ME, canChoose: true },
      items: [share({ scope: "chosen", kinds: ["basic"], open: false })],
    };
    show(<SharingScreen />);
    // The club turned it off: nothing can be chosen, only ended.
    expect(screen.queryByTestId("share-choose")).toBeNull();
    press("share-stop");
    expect(alert.mock.calls[0]![1]).toMatch(/går inte att ta tillbaka/);
    alert.mock.calls[0]![2]![1]!.onPress!();
    expect(mockChange.mock.calls[0]![0]).toEqual({
      groupId: TEAM,
      personId: ME,
      share: { scope: "none" },
    });
    alert.mockRestore();
  });

  it("is only read by the guardian of a child from 13", () => {
    mockPerson = { ...mockPerson, self: false, canManage: false, person: person(ME, "Elin") };
    mockShares = {
      ...{ personId: ME, canChoose: false },
      items: [share({ scope: "all", kinds: ["basic", "pulse"], endedAtThirteen: true })],
    };
    show(<SharingScreen />);
    expect(screen.getByTestId("sharing-read-only")).toHaveTextContent(/Elin Ek väljer själv/);
    expect(screen.getByTestId("share-ended-at-thirteen")).toHaveTextContent(/Elin Ek har fyllt 13/);
    expect(screen.queryByTestId("share-choose")).toBeNull();
    expect(screen.queryByTestId("share-stop")).toBeNull();
  });

  it("can be read without coverage, and says that a choice needs it", () => {
    mockOnline = false;
    show(<SharingScreen />);
    expect(screen.getByTestId("share-choose")).toBeDisabled();
    expect(screen.getByText(/Kräver anslutning/)).toBeTruthy();
  });

  it("protects the screen when a leader's identity is protected", () => {
    mockShares = {
      ...{ personId: ME, canChoose: true },
      items: [share({ leaders: [person("c2", "Kim", true)] })],
    };
    show(<SharingScreen />);
    expect(mockProtect).toHaveBeenCalledWith(true, "workout-sharing");
  });
});

describe("one workout", () => {
  const item = (more: object = {}) => ({
    ...{ groupId: TEAM, groupName: "F2012", clubId: "club-1", clubName: "SVK", open: true },
    ...{ scope: "all", teamKinds: ["basic"], choice: "team", kinds: ["basic"], otherClub: false },
    ...more,
  });
  const audience = (...items: object[]) => {
    mockSharing = { workoutId: WORKOUT, canChoose: true, items };
    return show(
      <WorkoutAudience workout={{ id: WORKOUT, personId: ME, audience: "self" }} wardName={null} />,
    );
  };

  it("says who sees it, and is left out with one tap", () => {
    audience(item());
    expect(screen.getByTestId("workout-audience")).toHaveTextContent(
      "Du och ledarna i F2012 kan se det här passet.",
    );
    press("workout-hide");
    expect(mockChange.mock.calls[0]![0]).toEqual({
      groupId: TEAM,
      workoutId: WORKOUT,
      sharing: { choice: "left_out" },
    });
  });

  it("is only one's own when no team gets it, or when the club has turned it off", () => {
    audience(item({ open: false }));
    expect(screen.getByTestId("workout-audience")).toHaveTextContent(
      "Bara du kan se det här passet.",
    );
    expect(screen.queryByTestId("workout-share")).toBeNull();
  });

  it("from another club's session is explained and never offered", () => {
    audience(item({ otherClub: true, kinds: null }));
    expect(screen.getByTestId("workout-team-state")).toHaveTextContent(/en annan förening/);
    expect(screen.queryByTestId("workout-share")).toBeNull();
  });

  it("never says 'only you' before it is known", () => {
    mockSharing = undefined;
    mockOnline = false;
    show(
      <WorkoutAudience workout={{ id: WORKOUT, personId: ME, audience: "self" }} wardName={null} />,
    );
    expect(screen.getByTestId("workout-audience")).toHaveTextContent(/Anslut till internet/);
  });

  it("is shown to a team after the preview of that very workout", () => {
    audience(item({ scope: "chosen", kinds: null }));
    press("workout-share");
    press("share-next");
    expect(mockKinds).toHaveBeenLastCalledWith(WORKOUT, ["basic"]);
    press("share-give");
    expect(mockChange.mock.calls[0]![0]).toMatchObject({
      sharing: { choice: "shared", kinds: ["basic"], confirmHealth: false },
    });
  });
});

describe("comments", () => {
  const teams = (canWrite: boolean, shown = true) => ({
    canWrite,
    teams: [
      {
        ...{ groupId: TEAM, groupName: "F2012", shown },
        comments: [comment(), comment({ id: "k2", mine: true, author: null, text: "Tack" })],
      },
    ],
  });

  it("are answered, taken away and reported by the person", () => {
    mockComments = teams(true);
    show(<OwnWorkoutComments workoutId={WORKOUT} wardName={null} />);
    expect(screen.getByText("Ledarna i F2012 läser det du skriver.")).toBeTruthy();
    expect(screen.getAllByTestId("comment-remove")).toHaveLength(2);
    // Not one's own.
    expect(screen.getAllByTestId("comment-report")).toHaveLength(1);
    fireEvent.changeText(screen.getByTestId(`field-comment-${TEAM}`), " Det gick bra ");
    press("comment-send");
    expect(mockChange.mock.calls[0]![0]).toEqual({
      kind: "write",
      groupId: TEAM,
      text: "Det gick bra",
    });
    press("comment-report");
    expect(screen.getByTestId("comment-report-send")).toBeDisabled();
    press("report-reason-unsafe_contact");
    press("comment-report-send");
    expect(mockChange.mock.calls[1]![0]).toEqual({
      ...{ kind: "report", commentId: "k1", reason: "unsafe_contact", note: null },
    });
  });

  it("cannot be answered when the leaders do not see the workout, or by a guardian from 13", () => {
    mockComments = teams(true, false);
    const own = show(<OwnWorkoutComments workoutId={WORKOUT} wardName={null} />);
    expect(screen.queryByTestId("comment-send")).toBeNull();
    own.unmount();
    mockComments = teams(false);
    show(<OwnWorkoutComments workoutId={WORKOUT} wardName="Elin Ek" />);
    expect(screen.getByText("Här ser du det som vuxna har skrivit till Elin Ek.")).toBeTruthy();
    expect(screen.queryByTestId("comment-send")).toBeNull();
    expect(screen.queryByTestId("comment-remove")).toBeNull();
  });
});

describe("a team's leader", () => {
  beforeEach(() => {
    mockParams = { groupId: TEAM, workoutId: WORKOUT };
    mockList = { data: { pages: [{ open: true, items: [detail()], nextCursor: null }] } };
  });

  it("reads what is shared, newest first, one person at a time if wanted", () => {
    show(<SharedWorkoutsScreen />);
    expect(screen.getByText(/Uttagningar får inte bero på det/)).toBeTruthy();
    press("shared-only");
    expect(screen.getByText("Visar pass av Vera Ek")).toBeTruthy();
    press(`shared-workout-${WORKOUT}`);
    expect(mockPush).toHaveBeenCalledWith(`/shared-workouts/${TEAM}/${WORKOUT}`);
  });

  it("is told only that there is nothing when there is nothing", () => {
    mockList = { data: { pages: [{ open: true, items: [], nextCursor: null }] } };
    show(<SharedWorkoutsScreen />);
    expect(screen.getByText("Det finns inga delade pass.")).toBeTruthy();
    expect(words()).not.toMatch(/inte delar|har valt bort|saknas/);
  });

  it("gets no hint that something is held back", () => {
    show(<SharedWorkoutScreen />);
    expect(screen.getByTestId("shared-facts")).toHaveTextContent("Tid30:00");
    expect(screen.getByTestId("shared-exercises")).toHaveTextContent(/Egen övning/);
    expect(words()).not.toMatch(/Puls|Kändes|Höjdmeter/);
    expect(screen.getByText(/vårdnadshavarna det också/)).toBeTruthy();
  });

  it("sees nothing from before without coverage", () => {
    mockOnline = false;
    const list = show(<SharedWorkoutsScreen />);
    expect(screen.getByTestId("shared-workouts-offline")).toBeTruthy();
    expect(words()).not.toMatch(/Vera/);
    list.unmount();
    show(<SharedWorkoutScreen />);
    expect(screen.getByTestId("shared-workout-offline")).toBeTruthy();
    expect(words()).not.toMatch(/Vera/);
  });
});

describe("tips", () => {
  const tip = (more: object = {}) => ({
    ...{ id: TIP, form: "run", title: "Lugn löpning", text: null, durationS: 1800 },
    ...{ distanceM: 5000, trainingVersionId: null, fromDay: "2026-12-14", untilDay: "2027-01-10" },
    ...{ author: coach, groupId: TEAM, groupName: "F2012", clubId: "club-1", done: false },
    ...more,
  });

  it("are started or put aside, and never have a deadline", () => {
    mockTips = [tip()];
    show(<MyTips personId={null} name={null} query="" canManage />);
    expect(screen.getByTestId(`tip-${TIP}`)).toHaveTextContent(/Löpning · 5 km · 30 min · F2012/);
    expect(words()).not.toMatch(/2027|senast/);
    press("tip-start");
    expect(mockPush).toHaveBeenCalledWith(`/my-training/new?tipId=${TIP}`);
    press("tip-dismiss");
    expect(mockChange.mock.calls[0]![0]).toBe(TIP);
  });

  it("are only read by the guardian of a child from 13", () => {
    mockTips = [tip()];
    show(<MyTips personId={ME} name="Elin Ek" query={`?personId=${ME}`} canManage={false} />);
    expect(screen.queryByTestId("tip-start")).toBeNull();
    press("tip-open");
    expect(mockPush).toHaveBeenCalledWith(`/my-training/tips/${TIP}?personId=${ME}`);
  });

  it("show the leader a number from five people, and nothing below", () => {
    mockParams = { groupId: TEAM };
    const sent = { ...tip(), everyone: true, people: [], createdAt: "2026-12-14T10:00:00Z" };
    mockSent = [
      { ...sent, done: null },
      { ...sent, id: "t2", done: 6 },
    ];
    show(<GroupTipsScreen />);
    expect(screen.getAllByTestId("tip-count")).toHaveLength(1);
    expect(screen.getByTestId("tip-count")).toHaveTextContent("6 har gjort det");
  });

  it("are sent to those who take part, not to the leaders", () => {
    mockParams = { groupId: TEAM };
    show(<GroupTipsScreen />);
    press("tip-write");
    fireEvent.changeText(screen.getByTestId("field-tip-title"), "Lugn löpning");
    press("tip-to-some");
    press("tip-send");
    expect(screen.getByTestId("tip-people-error")).toBeTruthy();
    expect(mockChange).not.toHaveBeenCalled();
    expect(screen.queryByTestId("tip-person-c1")).toBeNull();
    fireEvent(screen.getByTestId("tip-person-p1"), "valueChange", true);
    press("tip-send");
    expect(mockChange.mock.calls[0]![0]).toMatchObject({
      send: { form: "run", title: "Lugn löpning", personIds: ["p1"] },
    });
  });

  it("are read as people type them", () => {
    const typed = {
      ...{ form: "run" as const, title: "", text: "", minutes: "", distance: "" },
      ...{ version: null, personIds: null, fromDay: "", untilDay: "" },
    };
    expect(readTip(typed)).toEqual({ errors: { title: "required" } });
    expect(readTip({ ...typed, title: "x", minutes: "2,5", distance: "x" })).toEqual({
      errors: { minutes: "invalid", distance: "invalid" },
    });
    expect(
      readTip({ ...typed, version: { id: "v", title: "Bas" }, minutes: "30", distance: "5,2" }),
    ).toEqual({
      tip: {
        ...{ form: "run", text: null, durationS: 1800, distanceM: 5200, trainingVersionId: "v" },
      },
    });
    expect(readTip({ ...typed, title: "x", form: "swim", distance: "400" })).toMatchObject({
      tip: { distanceM: 400 },
    });
  });
});
