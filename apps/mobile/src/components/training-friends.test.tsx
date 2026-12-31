// SPDX-License-Identifier: AGPL-3.0-only
// Friends in "Min träning" (P3.25 part E): the consent first, nothing shown by
// it, one yes more before much is shown or taken away, a code asked about
// before it is used, who reads said before one writes, a guardian only reads,
// and nothing on the screens says that something is held back.
import { withFallback } from "@laganda/i18n";
import { TRAINING_FRIENDS_TEXT_VERSION } from "@laganda/shared";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type * as React from "react";
import type { ReactNode } from "react";
import type * as RN from "react-native";
import { Alert, Share } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import AskFriendScreen from "../app/(app)/my-training/friends/ask.tsx";
import UseFriendCodeScreen from "../app/(app)/my-training/friends/code.tsx";
import MyFriendCommentsScreen from "../app/(app)/my-training/friends/comments.tsx";
import FriendFeedScreen from "../app/(app)/my-training/friends/feed.tsx";
import FriendsScreen from "../app/(app)/my-training/friends/index.tsx";
import MyFriendCodeScreen from "../app/(app)/my-training/friends/my-code.tsx";
import FriendWorkoutScreen from "../app/(app)/my-training/friends/workouts/[workoutId].tsx";
import { waitingFriendCode } from "../state/friend-code.ts";
import { OwnWorkoutFriends, useFriendsOfWorkout } from "./friend-comments.tsx";
import { WorkoutAudience } from "./workout-sharing.tsx";

const ME = "0199a000-0000-7000-8000-000000000001";
const CHILD = "0199a000-0000-7000-8000-000000000002";
const VERA = "0199a000-0000-7000-8000-000000000003";
const WORKOUT = "0199a000-0000-7000-8000-0000000000c1";
const CODE = "abcDEF_0123456789-abcdefghijklmnopqrstuvwxy";

const mockRouter = { push: jest.fn(), replace: jest.fn() };
let mockParams: Record<string, string> = {};
let mockOnline = true;
jest.mock("expo-router", () => ({
  router: {
    push: (to: string) => mockRouter.push(to) as unknown,
    replace: (to: string) => mockRouter.replace(to) as unknown,
  },
  useLocalSearchParams: () => mockParams,
}));
jest.mock("../state/session.tsx", () => ({ useSession: () => ({ viewingAs: null }) }));
jest.mock("./protect-screen.ts", () => ({ useProtectScreen: () => undefined }));
jest.mock("../app/+not-found.tsx", () => ({
  __esModule: true,
  default: () =>
    jest
      .requireActual<typeof React>("react")
      .createElement(jest.requireActual<typeof RN>("react-native").Text, { testID: "not-found" }),
}));
jest.mock("./form.tsx", () => ({
  ...jest.requireActual<object>("./form.tsx"),
  useOnline: () => mockOnline,
}));

const person = (id: string, givenName: string) => ({
  ...{ id, givenName, familyName: "Ek", displayName: `${givenName} Ek`, protected: false },
  picture: null,
});
const mockChild = person(CHILD, "Moa");
let mockPeople: unknown[] = [];
jest.mock("../api/my-training.ts", () => ({
  useMyTraining: () => ({ data: { people: mockPeople }, isError: false }),
}));
jest.mock("../api/workout-sharing.ts", () => ({
  useAskAgain: () => undefined,
  useWorkoutSharing: () => ({ data: { items: [] }, isError: false }),
}));
let mockGroups: unknown[] = [];
let mockOn: boolean | undefined = true;
jest.mock("../api/queries.ts", () => ({
  useMyGroups: () => ({ data: { groups: mockGroups }, isError: false }),
  useMyWards: () => ({ data: { wards: [{ person: mockChild }] } }),
  useMe: () => ({ data: { personId: ME }, isError: false }),
}));

// Programmes between friends are in friend-programmes.test.tsx.
jest.mock("../api/friend-programmes.ts", () => ({
  useFriendOffers: () => ({ data: undefined }),
}));

const mockChange = jest.fn<void, [unknown, { onSuccess?: () => void } | undefined]>();
const mockMake = jest.fn();
const mockUse = jest.fn();
let mockMine: Record<string, unknown> | undefined;
let mockFeed: Record<string, unknown> = {};
let mockOne: Record<string, unknown> = {};
let mockOwn: Record<string, unknown> = {};
let mockCandidates: unknown[] = [];
let mockWritten: unknown[] = [];
let mockCode: unknown;
let mockUsed: unknown;
const mockChanging = () => ({
  mutate: (change: unknown, options?: { onSuccess?: () => void }) => mockChange(change, options),
  isPending: false,
  error: null,
});
jest.mock("../api/training-friends.ts", () => ({
  useFriendsOn: () => mockOn,
  useTrainingFriends: () => ({ data: mockMine, isError: false, dataUpdatedAt: Date.now() }),
  useChangeFriends: () => mockChanging(),
  useFriendCandidates: () => ({ data: { pages: [{ items: mockCandidates }] }, isError: false }),
  useMakeFriendCode: () => ({ mutate: mockMake, data: mockCode, isPending: false, error: null }),
  useUseFriendCode: () => ({
    ...{ mutate: mockUse, reset: () => undefined, data: mockUsed, isPending: false, error: null },
  }),
  useFriendFeed: (personId: unknown, friendId: unknown) => ({
    ...mockFeed,
    asked: [personId, friendId],
  }),
  useFriendWorkout: () => mockOne,
  useChangeFriendWorkout: () => mockChanging(),
  useWorkoutFriends: () => mockOwn,
  useChangeWorkoutFriends: () => mockChanging(),
  useMyFriendComments: () => ({ data: { pages: [{ items: mockWritten }] }, isError: false }),
  useDeleteMyFriendComment: () => mockChanging(),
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
const words = () =>
  screen
    .queryAllByText(/./)
    .map((text) => [text.props.children].flat(9).join(""))
    .join("\n");
/** What the alert says, and its yes. */
let alert: jest.SpyInstance;
const sayYes = () => {
  const [title, text, buttons] = alert.mock.calls.at(-1) as [
    string,
    string,
    { onPress?: () => void }[],
  ];
  act(() => buttons.at(-1)!.onPress!());
  return `${title} ${text}`;
};

const vera = { personId: VERA, name: "Vera Ek" };
const mine = (more: object = {}) => ({
  ...{ personId: ME, canChange: true, guardiansRead: false, allowed: "yes" },
  sharing: {
    scope: "none",
    since: null,
    textVersion: TRAINING_FRIENDS_TEXT_VERSION,
    agreedAt: "2026-12-01T10:00:00Z",
  },
  ...{ friends: [], received: [], sent: [], codeUntil: null },
  ...more,
});
const comment = (more: object = {}) => ({
  ...{ id: "k1", author: vera, mine: false, text: "Starkt!", createdAt: "2026-12-14T10:00:00Z" },
  ...more,
});
const workout = (more: object = {}) => ({
  ...{ id: WORKOUT, person: vera, form: "gym", day: "2026-12-14", durationS: 1800 },
  ...{ distanceM: null, climbM: null, cheered: false, canWrite: true, guardiansRead: false },
  exercises: [{ name: null, sets: [{ reps: 5, weightG: 60_000, seconds: null }] }],
  comments: [],
  ...more,
});
const own = (more: object = {}) => ({
  ...{ workoutId: WORKOUT, canChange: true, shown: true, clubSession: false, choice: "default" },
  ...{ cheers: [], threads: [] },
  ...more,
});

beforeEach(() => {
  mockParams = {};
  mockOnline = true;
  mockOn = true;
  mockMine = mine();
  mockCode = mockUsed = undefined;
  mockCandidates = mockWritten = mockGroups = [];
  mockOne = { data: workout(), isError: false };
  mockPeople = [
    { person: person(ME, "Anna"), self: true, audience: "self", consentedAt: "2026-12-01" },
  ];
  waitingFriendCode.set(null);
  jest.clearAllMocks();
  alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
});

describe("one's friends", () => {
  it("does not exist while friends are turned off", () => {
    mockOn = false;
    show(<FriendsScreen />);
    expect(screen.getByTestId("not-found")).toBeTruthy();
  });

  it("asks for the consent first, and the yes shows nothing", () => {
    mockMine = mine({ sharing: null });
    show(<FriendsScreen />);
    expect(screen.getByTestId("friends-consent")).toHaveTextContent(/De ser aldrig puls/);
    expect(screen.getByTestId("friends-consent")).toHaveTextContent(/har fyllt 18 år/);
    for (const id of ["friends-sharing", "friends-ask", "friends-feed", "friends-withdraw"])
      expect(screen.queryByTestId(id)).toBeNull();
    press("friends-consent-give");
    expect(mockChange.mock.calls[0]![0]).toEqual({
      kind: "sharing",
      sharing: {
        scope: "none",
        textVersion: TRAINING_FRIENDS_TEXT_VERSION,
        timeZone: "Europe/Stockholm",
      },
    });
  });

  it("says that guardians read before a young person agrees", () => {
    mockMine = mine({ sharing: null, guardiansRead: true });
    show(<FriendsScreen />);
    expect(screen.getByTestId("friends-consent")).toHaveTextContent(/Bådas vårdnadshavare ser/);
  });

  it("needs the consent to Min träning, and an age", () => {
    mockPeople = [{ person: person(ME, "Anna"), self: true, audience: "self", consentedAt: null }];
    mockMine = mine({ sharing: null });
    show(<FriendsScreen />);
    expect(screen.getByTestId("friends-need-training")).toBeTruthy();
    expect(screen.queryByTestId("friends-consent-give")).toBeNull();
    screen.unmount();
    mockPeople = [{ person: person(ME, "Anna"), self: true, audience: "self", consentedAt: "x" }];
    mockMine = mine({ sharing: null, allowed: "no_birth_date" });
    show(<FriendsScreen />);
    expect(screen.getByTestId("friends-not-allowed")).toHaveTextContent(/födelsedatum/);
    expect(screen.queryByTestId("friends-consent-give")).toBeNull();
  });

  it("one at a time with one tap; all, and none again, after one more yes", () => {
    show(<FriendsScreen />);
    press("friends-scope-chosen");
    expect(mockChange.mock.calls[0]![0]).toMatchObject({ sharing: { scope: "chosen" } });
    press("friends-scope-all");
    expect(mockChange).toHaveBeenCalledTimes(1);
    expect(sayYes()).toMatch(/också de vänner du får senare/);
    expect(mockChange.mock.calls[1]![0]).toMatchObject({ sharing: { scope: "all" } });
    screen.unmount();
    mockMine = mine({
      sharing: {
        scope: "all",
        since: "2026-12-10T10:00:00Z",
        textVersion: TRAINING_FRIENDS_TEXT_VERSION,
      },
    });
    show(<FriendsScreen />);
    expect(screen.getByTestId("friends-scope-now")).toHaveTextContent(/från och med 10 dec. 2026/);
    press("friends-scope-none");
    sayYes();
    expect(mockChange.mock.calls[2]![0]).toMatchObject({ sharing: { scope: "none" } });
  });

  it("answers, takes back a question, and ends", () => {
    mockMine = mine({
      received: [{ id: "q1", person: vera, askedAt: "2026-12-14T10:00:00Z" }],
      sent: [{ id: "q2", person: { personId: "p9", name: "Nils Ek" }, askedAt: "2026-12-14" }],
      friends: [{ personId: "p8", name: "Siv Ek", since: "2026-12-13T10:00:00Z" }],
    });
    show(<FriendsScreen />);
    fireEvent.press(screen.getByLabelText("Ja, bli vän med Vera Ek"));
    expect(mockChange).toHaveBeenLastCalledWith(
      { kind: "answer", questionId: "q1", accept: true },
      undefined,
    );
    fireEvent.press(screen.getByLabelText("Nej, bli inte vän med Vera Ek"));
    expect(mockChange).toHaveBeenLastCalledWith(
      { kind: "answer", questionId: "q1", accept: false },
      undefined,
    );
    press("friend-take-back");
    sayYes();
    expect(mockChange).toHaveBeenLastCalledWith({ kind: "end", personId: "p9" }, undefined);
    press("friend-end");
    expect(mockChange).toHaveBeenCalledTimes(3);
    expect(sayYes()).toMatch(/Siv Ek får ingen notis/);
    expect(mockChange).toHaveBeenLastCalledWith({ kind: "end", personId: "p8" }, undefined);
    press("friends-withdraw");
    expect(sayYes()).toMatch(/tas bort direkt/);
    expect(mockChange).toHaveBeenLastCalledWith({ kind: "withdraw" }, undefined);
  });

  it("is only read by a guardian", () => {
    mockParams = { personId: CHILD };
    mockPeople = [
      ...mockPeople,
      { person: person(CHILD, "Moa"), self: false, audience: "guardiansLimited" },
    ];
    mockMine = mine({
      ...{ personId: CHILD, canChange: false, guardiansRead: true },
      sharing: { scope: "chosen", since: null, textVersion: TRAINING_FRIENDS_TEXT_VERSION },
      received: [{ id: "q1", person: vera, askedAt: "2026-12-14T10:00:00Z" }],
      friends: [{ ...vera, since: "2026-12-13T10:00:00Z" }],
    });
    show(<FriendsScreen />);
    expect(screen.getByTestId("friends-read-only")).toHaveTextContent(/Moa Ek bestämmer själv/);
    expect(screen.getByTestId("friends-scope-now")).toHaveTextContent(/som Moa Ek väljer/);
    for (const id of [
      ...["friend-yes", "friend-no", "friend-end", "friends-withdraw", "friends-ask"],
      ...["friends-my-code", "friends-comments", "friends-scope-none"],
    ])
      expect(screen.queryByTestId(id)).toBeNull();
    press("friend-workouts");
    expect(mockRouter.push).toHaveBeenCalledWith(
      `/my-training/friends/feed?friendId=${VERA}&personId=${CHILD}`,
    );
  });
});

describe("a code", () => {
  it("says that the name is seen before it is made, and is shown and sent as a link", () => {
    show(<MyFriendCodeScreen />);
    expect(words()).toContain("Den som använder koden ser ditt namn");
    expect(screen.queryByTestId("friend-code")).toBeNull();
    press("friend-code-make");
    expect(mockMake).toHaveBeenCalled();
    screen.unmount();
    mockCode = { code: CODE, expiresAt: "2026-12-16T10:00:00Z" };
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction" });
    show(<MyFriendCodeScreen />);
    expect(screen.getByLabelText("QR-kod med din länk")).toBeTruthy();
    press("friend-code-share");
    expect(share.mock.calls[0]![0].message).toMatch(
      new RegExp(`https?://[^ ]+/me/training/friends/code#${CODE}$`),
    );
  });

  it("from a link is asked about before it is used", () => {
    waitingFriendCode.set(CODE);
    show(<UseFriendCodeScreen />);
    expect(screen.getByTestId("friend-code-sure")).toHaveTextContent(/ser varandras namn/);
    expect(waitingFriendCode.get()).toBeNull();
    expect(mockUse).not.toHaveBeenCalled();
    press("friend-code-yes");
    expect(mockUse).toHaveBeenCalledWith(CODE);
  });

  it("waits while the consent is read", () => {
    waitingFriendCode.set(CODE);
    mockMine = mine({ sharing: null });
    const { rerender } = show(<UseFriendCodeScreen />);
    expect(screen.getByTestId("friends-consent")).toBeTruthy();
    mockMine = mine();
    rerender(
      <SafeAreaProvider>
        <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
          <UseFriendCodeScreen />
        </IntlProvider>
      </SafeAreaProvider>,
    );
    expect(screen.getByTestId("friend-code-sure")).toBeTruthy();
    expect(mockUse).not.toHaveBeenCalled();
  });

  it("is pasted, and says who it was afterwards", () => {
    show(<UseFriendCodeScreen />);
    fireEvent.changeText(screen.getByLabelText("Länk eller kod"), "hej");
    press("friend-code-next");
    expect(screen.getByTestId("friend-code-wrong")).toBeTruthy();
    fireEvent.changeText(
      screen.getByLabelText("Länk eller kod"),
      `Hej https://club.example/me/training/friends/code#${CODE}`,
    );
    press("friend-code-next");
    press("friend-code-yes");
    expect(mockUse).toHaveBeenCalledWith(CODE);
    screen.unmount();
    mockUsed = vera;
    show(<UseFriendCodeScreen />);
    expect(screen.getByTestId("friend-code-done")).toHaveTextContent(/Du och Vera Ek är vänner nu/);
  });
});

describe("asking in a team", () => {
  const team = (id: string, more: object = {}) => ({
    group: { id, name: `Lag ${id}`, kind: "team", archived: false },
    ...{ club: { id: "c", name: "SVK" }, functions: ["member"] },
    ...more,
  });

  it("offers teams one plays in, and shows who may be asked", () => {
    mockGroups = [
      team("A"),
      team("B"),
      team("C", { functions: ["coach"] }),
      team("D", { group: { id: "D", name: "Lag D", kind: "board", archived: false } }),
    ];
    mockCandidates = [
      { person: person("p1", "Vera"), state: "none" },
      { person: person("p2", "Nils"), state: "asked" },
    ];
    show(<AskFriendScreen />);
    expect(screen.getByTestId("friend-team-B")).toBeTruthy();
    expect(screen.queryByTestId("friend-team-C")).toBeNull();
    expect(screen.queryByTestId("friend-team-D")).toBeNull();
    fireEvent.press(screen.getByLabelText("Fråga Vera Ek om ni ska bli vänner"));
    expect(mockChange).toHaveBeenCalledWith({ kind: "ask", personId: "p1" }, undefined);
    expect(screen.getByTestId("candidate-p2")).toHaveTextContent(/Du har frågat/);
    expect(screen.getAllByTestId("candidate-ask")).toHaveLength(1);
  });

  it("says so when one is in no team", () => {
    show(<AskFriendScreen />);
    expect(screen.getByTestId("friend-no-teams")).toBeTruthy();
  });
});

describe("what friends show", () => {
  it("is a list that opens a workout, and says nothing about what is not there", () => {
    mockFeed = { data: { pages: [{ items: [workout({ cheered: true })] }] }, isError: false };
    show(<FriendFeedScreen />);
    expect(screen.getByTestId(`friend-workout-${WORKOUT}`)).toHaveTextContent(/Vera Ek/);
    press(`friend-workout-${WORKOUT}`);
    expect(mockRouter.push).toHaveBeenCalledWith(`/my-training/friends/workouts/${WORKOUT}`);
    screen.unmount();
    mockFeed = { data: { pages: [{ items: [] }] }, isError: false };
    show(<FriendFeedScreen />);
    expect(screen.getByText("Inga pass att visa.")).toBeTruthy();
    expect(words()).not.toMatch(/delar|visar inte|undan|slutat/i);
  });

  it.each([
    ["the feed", () => <FriendFeedScreen />, "friend-feed-offline"],
    ["a workout", () => <FriendWorkoutScreen />, "friend-workout-offline"],
    ["one's comments", () => <MyFriendCommentsScreen />, "friend-comments-offline"],
  ])("%s is gone without coverage", (_, Shown, id) => {
    mockOnline = false;
    mockParams = { workoutId: WORKOUT };
    mockFeed = { data: { pages: [{ items: [workout()] }] }, isError: false };
    show(Shown());
    expect(screen.getByTestId(id)).toBeTruthy();
    expect(words()).not.toContain("Vera");
  });

  it("a workout: Heja!, and who reads is said before one writes", () => {
    mockParams = { workoutId: WORKOUT };
    mockOne = { data: workout({ guardiansRead: true, comments: [comment()] }), isError: false };
    show(<FriendWorkoutScreen />);
    expect(words()).toContain("Egen övning");
    press("friend-cheer");
    expect(mockChange).toHaveBeenLastCalledWith({ kind: "cheer", on: true }, undefined);
    expect(screen.getByTestId("friend-comment-readers")).toHaveTextContent(
      "Vera Ek läser det du skriver. Det gör också bådas vårdnadshavare.",
    );
    fireEvent.changeText(screen.getByLabelText("Skriv till Vera Ek"), " Bra! ");
    press("friend-comment-send");
    expect(mockChange.mock.lastCall![0]).toMatchObject({ kind: "write", text: "Bra!" });
    // Another's comment is reported, not removed.
    expect(screen.queryByTestId("comment-remove")).toBeNull();
    press("comment-report");
    expect(words()).toContain("tar hand om trygghet i föreningen");
  });

  it("adults' reports go to those who run the server", () => {
    mockParams = { workoutId: WORKOUT };
    mockOne = { data: workout({ comments: [comment()] }), isError: false };
    show(<FriendWorkoutScreen />);
    press("comment-report");
    expect(words()).toContain("dem som driver servern");
  });

  it("a guardian reads and may report, and sees who wrote", () => {
    mockParams = { workoutId: WORKOUT, personId: CHILD };
    const moa = { personId: CHILD, name: "Moa Ek" };
    mockOne = {
      data: workout({
        ...{ canWrite: false, guardiansRead: true, cheered: true },
        comments: [comment(), comment({ id: "k2", author: moa, mine: true })],
      }),
      isError: false,
    };
    show(<FriendWorkoutScreen />);
    expect(screen.getByTestId("friend-cheered")).toHaveTextContent("Moa Ek har sagt ”Heja!”");
    expect(screen.getByTestId("friend-comment-k2")).toHaveTextContent(/Moa Ek/);
    for (const id of ["friend-cheer", "friend-uncheer", "friend-comment-send", "comment-remove"])
      expect(screen.queryByTestId(id)).toBeNull();
    expect(screen.getAllByTestId("comment-report")).toHaveLength(1);
  });

  it("what one has written is taken away after one more yes", () => {
    mockWritten = [{ id: "k9", onOwnWorkout: false, text: "Heja dig", createdAt: "2026-12-14" }];
    show(<MyFriendCommentsScreen />);
    press("my-comment-remove");
    expect(mockChange).not.toHaveBeenCalled();
    sayYes();
    expect(mockChange).toHaveBeenCalledWith("k9", undefined);
  });
});

describe("one's own workout", () => {
  const row = { id: WORKOUT, personId: ME, audience: "self" as const };
  function Own({ ward = false }: { ward?: boolean }) {
    const friends = useFriendsOfWorkout(WORKOUT, ward);
    return (
      <>
        <WorkoutAudience
          workout={row}
          wardName={ward ? "Moa Ek" : null}
          friends={friends?.sees ?? false}
        />
        {friends ? <OwnWorkoutFriends {...{ workoutId: WORKOUT, friends, ward }} /> : null}
      </>
    );
  }
  const audience = () => screen.getByTestId("workout-audience");

  it("says that friends see it, and lets one hold it back", () => {
    mockMine = mine({
      sharing: {
        scope: "all",
        since: "2026-12-10T10:00:00Z",
        textVersion: TRAINING_FRIENDS_TEXT_VERSION,
      },
    });
    mockOwn = {
      data: own({
        cheers: [vera],
        threads: [{ friend: vera, guardiansRead: false, comments: [comment()] }],
      }),
      isError: false,
    };
    show(<Own />);
    expect(audience()).toHaveTextContent(/Du och dina vänner kan se/);
    expect(screen.getByTestId("workout-cheers")).toHaveTextContent(/Vera Ek/);
    press("workout-friends-left_out");
    expect(mockChange.mock.lastCall![0]).toEqual({ kind: "choose", choice: "left_out" });
    fireEvent.changeText(screen.getByLabelText("Skriv till Vera Ek"), "Tack");
    press("friend-comment-send");
    expect(mockChange.mock.lastCall![0]).toEqual({ kind: "write", friendId: VERA, text: "Tack" });
    press("comment-remove");
    sayYes();
    expect(mockChange.mock.lastCall![0]).toEqual({ kind: "remove", commentId: "k1" });
  });

  it("never says that only you can see it when that is not known", () => {
    mockMine = mine({
      sharing: { scope: "chosen", since: null, textVersion: TRAINING_FRIENDS_TEXT_VERSION },
    });
    mockOwn = { data: own(), isError: false };
    mockOnline = false;
    show(<Own />);
    expect(words()).not.toContain("Bara du kan se");
    expect(words()).not.toContain("Dina vänner kan se");
    expect(screen.getByTestId("workout-friends-offline")).toBeTruthy();
  });

  it("offers the choice first when one shows nothing at all", () => {
    mockOwn = { data: own({ shown: false }), isError: false };
    show(<Own />);
    expect(audience()).toHaveTextContent(/Bara du kan se/);
    expect(screen.queryByTestId("workout-friends-shared")).toBeNull();
    press("workout-friends-all");
    expect(mockRouter.push).toHaveBeenCalledWith("/my-training/friends");
  });

  it("training with a club is never shown", () => {
    mockMine = mine({
      sharing: {
        scope: "all",
        since: "2026-12-10T10:00:00Z",
        textVersion: TRAINING_FRIENDS_TEXT_VERSION,
      },
    });
    mockOwn = { data: own({ shown: false, clubSession: true }), isError: false };
    show(<Own />);
    for (const id of ["shared", "left_out", "default"])
      expect(screen.queryByTestId(`workout-friends-${id}`)).toBeNull();
  });

  it("has nothing about friends without the consent, or for a child without friends", () => {
    mockMine = mine({ sharing: null });
    mockOwn = { data: undefined, isError: false };
    show(<Own />);
    expect(screen.queryByTestId("workout-friends")).toBeNull();
    expect(audience()).toHaveTextContent(/Bara du kan se/);
    screen.unmount();
    mockOwn = { data: own({ canChange: false, shown: false }), isError: false };
    show(<Own ward />);
    expect(screen.queryByTestId("workout-friends")).toBeNull();
  });
});
