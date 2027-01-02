// SPDX-License-Identifier: AGPL-3.0-only
// "Min träning" in the app (P3.25): the consent first, own workouts, those
// waiting for the network and the clubs' sessions side by side; a new
// workout goes to the outbox once; what is typed is read as people write it.
import { withFallback } from "@laganda/i18n";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { type ReactNode, useState } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import ExerciseScreen from "../app/(app)/my-training/exercise/[exerciseId].tsx";
import MyTrainingScreen from "../app/(app)/my-training/index.tsx";
import NewWorkoutScreen from "../app/(app)/my-training/new.tsx";
import { knownExercises, readSet } from "./gym.tsx";
import { readWorkout, type TypedWorkout, typedWorkout, WorkoutFields } from "./my-training.tsx";
import { WorkoutSplits } from "./splits.tsx";
import { Button } from "./ui.tsx";

const ME = "0199a000-0000-7000-8000-000000000001";
const SESSION = "0199a000-0000-7000-8014-000000000001";
const mockOutbox = jest.fn<void, [unknown]>();
const mockPush = jest.fn<void, [string]>();
const mockChange = jest.fn<void, [unknown]>();
let mockParams: Record<string, string> = {};
let mockPending: unknown[] = [];
let mockViewing: string | null = null;
let mockTraining: Record<string, unknown> = {};
jest.mock("expo-router", () => ({
  router: { push: (to: string) => mockPush(to), back: jest.fn() },
  useLocalSearchParams: () => mockParams,
  useFocusEffect: () => undefined,
}));
let mockOffers: unknown[] = [];
jest.mock("../api/given-programmes.ts", () => ({
  useOffers: () => ({ data: { items: mockOffers } }),
}));
jest.mock("../state/session.tsx", () => ({ useSession: () => ({ viewingAs: mockViewing }) }));
jest.mock("../api/outbox.ts", () => ({
  useOutbox: () => mockOutbox,
  usePendingWrites: () => mockPending,
  useOutboxFailures: () => ({ data: [] }),
}));
jest.mock("@tanstack/react-query", () => ({
  ...jest.requireActual<object>("@tanstack/react-query"),
  useQueryClient: () => ({}),
}));
let mockExercises: unknown[] = [];
const mockProgress = { items: [] as unknown[] };
let mockDraft: unknown = null;
jest.mock("../cache/account-cache.ts", () => ({
  keptWorkoutDraft: () => mockDraft,
  keepWorkoutDraft: (_key: string, draft: unknown) => {
    mockDraft = JSON.parse(JSON.stringify(draft));
  },
  dropWorkoutDraft: () => {
    mockDraft = null;
  },
}));
let mockFriends = false;
jest.mock("../api/training-friends.ts", () => ({
  useFriendsOn: () => mockFriends,
  usePrefetchFriends: () => undefined,
}));
jest.mock("../api/queries.ts", () => ({
  useScope: () => ["me", mockViewing ?? "self"],
  useMyClubs: () => ({
    data: {
      clubs: [
        { club: { id: "club-1", name: "SVK" }, permissions: ["club.training_library.read"] },
        { club: { id: "club-2", name: "Bara medlem" }, permissions: [] },
      ],
    },
  }),
}));
jest.mock("../api/training.ts", () => ({
  useTrainingItems: (clubId: string) => ({
    data: { items: clubId === "club-1" ? [{ id: "item-1", title: "Utfall" }] : [] },
  }),
}));
jest.mock("../api/my-training.ts", () => ({
  useMyExercises: () => ({
    data: { personId: "0199a000-0000-7000-8000-000000000001", items: mockExercises },
  }),
  useExerciseProgress: () => ({ data: { pages: [mockProgress] } }),
  useMyTraining: () => ({
    data: mockTraining,
    period: { from: "2000-01-01", to: "2100-01-01" },
    dataUpdatedAt: Date.now(),
  }),
  useChangeTraining: () => ({ mutate: mockChange, isPending: false, error: null }),
}));

let mockExerciseDevelopment: unknown = null;
jest.mock("../api/training-development.ts", () => ({
  usePrefetchDevelopment: () => undefined,
  useExerciseDevelopment: (_id: string, own: boolean) => (own ? mockExerciseDevelopment : null),
}));

let mockTip: unknown;
jest.mock("../api/workout-sharing.ts", () => ({
  usePrefetchShares: () => undefined,
  useTrainingTips: () => ({ data: { items: [] } }),
  useDismissTip: () => ({ mutate: jest.fn(), isSuccess: false, error: null }),
  useTrainingTip: () => ({ data: mockTip, isPending: false }),
}));

let mockProgramme: { view: unknown } = { view: null };
jest.mock("../api/training-programmes.ts", () => ({
  usePrefetchProgrammes: () => undefined,
  useProgramme: () => mockProgramme,
}));

const wrap = (children: ReactNode) => (
  <SafeAreaProvider
    initialMetrics={{
      frame: { x: 0, y: 0, width: 390, height: 800 },
      insets: { top: 0, left: 0, right: 0, bottom: 0 },
    }}
  >
    <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
      {children}
    </IntlProvider>
  </SafeAreaProvider>
);

const person = (more: object = {}) => ({
  person: { id: ME, givenName: "Anna", familyName: "Lind", hidden: false },
  self: true,
  consentedAt: "2026-12-01T10:00:00Z",
  canConsent: true,
  birthDateMissing: false,
  canManage: true,
  audience: "self",
  ...more,
});
const training = (more: object = {}) => ({
  people: [person()],
  personId: ME,
  workouts: [],
  more: false,
  sessions: [],
  sums: { forms: [], sessions: { count: 0, durationS: 0 } },
  ...more,
});

beforeEach(() => {
  mockFriends = false;
  mockParams = {};
  mockOffers = [];
  mockPending = [];
  mockExercises = [];
  mockProgramme = { view: null };
  mockDraft = null;
  mockExerciseDevelopment = null;
  mockOutbox.mockClear();
  mockViewing = null;
  mockPush.mockClear();
  mockChange.mockClear();
});

describe("Min träning", () => {
  it("asks for the consent before anything else", () => {
    mockTraining = training({ people: [person({ consentedAt: null })] });
    render(wrap(<MyTrainingScreen />));
    expect(screen.getByText(/Bara du kan se dina pass/)).toBeTruthy();
    expect(screen.queryByTestId("training-add")).toBeNull();
    fireEvent.press(screen.getByTestId("training-consent-give"));
    expect(mockChange).toHaveBeenCalledWith({ consent: true, personId: ME, textVersion: 4 }, {});
    expect(screen.queryByTestId("offers-new")).toBeNull();
  });

  it("shows what a leader has given before the yes too, and goes back to it after", () => {
    mockTraining = training({ people: [person({ consentedAt: null })] });
    mockParams = { back: "1" };
    mockOffers = [
      {
        ...{ id: "g1", title: "Knäprogram", groupName: "Gymnastik", clubName: "IF Exempel" },
        ...{ author: null, state: "new" },
      },
    ];
    render(wrap(<MyTrainingScreen />));
    expect(screen.getByTestId("offer")).toHaveTextContent(/IF Exempel.*Knäprogram/);
    fireEvent.press(screen.getByTestId("training-consent-give"));
    expect(mockChange).toHaveBeenCalledWith(expect.anything(), {
      onSuccess: expect.any(Function) as unknown,
    });
  });

  it("tells a child under 13 that a guardian says yes", () => {
    mockTraining = training({
      people: [person({ consentedAt: null, canConsent: false, audience: "guardians" })],
    });
    render(wrap(<MyTrainingScreen />));
    expect(screen.queryByTestId("training-consent-give")).toBeNull();
    expect(screen.getByTestId("training-consent-other")).toHaveTextContent(/vårdnadshavare/);
  });

  it("asks for the birth date before a yes", () => {
    mockTraining = training({
      people: [person({ consentedAt: null, birthDateMissing: true })],
    });
    render(wrap(<MyTrainingScreen />));
    expect(screen.queryByTestId("training-consent-give")).toBeNull();
    expect(screen.getByTestId("training-birth-date")).toHaveTextContent(/födelsedatum/);
  });

  it("shows own workouts, those waiting and the clubs' sessions, counted apart", () => {
    const workout = {
      clientId: "c1",
      form: "run",
      startedAt: "2026-12-14T06:30:00Z",
      timeZone: "Europe/Stockholm",
      distanceM: 5200,
      durationS: 1690,
      activityId: null,
      title: null,
    };
    mockTraining = training({
      workouts: [{ ...workout, id: "w1" }],
      sessions: [
        {
          activityId: SESSION,
          clubName: "SVK",
          title: "Träning F2015",
          startsAt: "2026-12-15T17:00:00Z",
          endsAt: "2026-12-15T18:30:00Z",
          allDay: false,
          place: null,
          state: "attended",
        },
      ],
      sums: {
        forms: [{ form: "run", count: 1, durationS: 1690, distanceM: 5200, climbM: 0 }],
        sessions: { count: 1, durationS: 5400 },
      },
    });
    mockPending = [
      { kind: "workout", workout: { ...workout, clientId: "c2", form: "gym" } },
      // Saved already, its answer never came: not twice.
      { kind: "workout", workout },
    ];
    render(wrap(<MyTrainingScreen />));
    expect(screen.getByTestId("training-workout")).toHaveTextContent(/07:30 · 5,2 km · 28:10/);
    expect(screen.getAllByTestId("training-waiting")).toHaveLength(1);
    expect(screen.getByTestId("training-session")).toHaveTextContent(/18:00–19:30 · SVK · Var med/);
    expect(screen.getByTestId("training-sum-sessions")).toHaveTextContent(/1 gång · 1 h 30 min/);
    fireEvent.press(screen.getByTestId("training-add-result"));
    expect(mockPush.mock.calls[0]![0]).toContain(`activityId=${SESSION}`);
  });

  it("leads to friends only when they are turned on (part E)", () => {
    mockTraining = training();
    const { unmount } = render(wrap(<MyTrainingScreen />));
    expect(screen.queryByTestId("training-friends")).toBeNull();
    unmount();
    mockFriends = true;
    render(wrap(<MyTrainingScreen />));
    fireEvent.press(screen.getByTestId("training-friends"));
    expect(mockPush).toHaveBeenLastCalledWith("/my-training/friends");
  });
});

describe("a new workout", () => {
  it("says itself whose it is when a guardian is viewing as a child", () => {
    mockViewing = "0199a000-0000-7000-8000-000000000009";
    render(wrap(<NewWorkoutScreen />));
    fireEvent.press(screen.getByTestId("workout-form-run"));
    fireEvent.press(screen.getByTestId("workout-save"));
    expect(mockOutbox.mock.calls[0]?.[0]).toMatchObject({ workout: { personId: mockViewing } });
  });

  it("is one's own without saying whose, when nobody is viewed as", () => {
    render(wrap(<NewWorkoutScreen />));
    fireEvent.press(screen.getByTestId("workout-form-run"));
    fireEvent.press(screen.getByTestId("workout-save"));
    const { workout } = mockOutbox.mock.calls[0]![0] as { workout: object };
    expect(workout).not.toHaveProperty("personId");
  });

  it("from a leader's tip has its form and name, never its figures as done", () => {
    const tipId = "0199a000-0000-7000-8000-0000000000d1";
    mockParams = { tipId };
    mockTip = {
      ...{ id: tipId, form: "run", title: "Lugn löpning", text: "I skogen", groupName: "F2012" },
      ...{ distanceM: 5000, durationS: 1800, fromDay: "2026-12-14" },
    };
    render(wrap(<NewWorkoutScreen />));
    expect(screen.getByTestId("workout-tip")).toHaveTextContent(/F2012.*5 km · 30 min.*I skogen/);
    press("workout-save");
    expect(mockOutbox.mock.calls[0]![0]).toMatchObject({
      workout: { form: "run", title: "Lugn löpning", tipId, distanceM: null, durationS: null },
    });
  });

  it("goes to the outbox once, with what was typed", () => {
    mockParams = { day: "2026-12-14", time: "07:30", activityId: SESSION, title: "Träning" };
    render(wrap(<NewWorkoutScreen />));
    expect(screen.getByTestId("workout-session")).toHaveTextContent(
      /Ledarna ser det bara om du delar det/,
    );
    fireEvent.press(screen.getByTestId("workout-form-run"));
    fireEvent.changeText(screen.getByTestId("field-workout-distance"), "5,2");
    fireEvent.changeText(screen.getByTestId("field-workout-minutes"), "x");
    fireEvent.press(screen.getByTestId("workout-save"));
    expect(mockOutbox).not.toHaveBeenCalled();
    fireEvent.changeText(screen.getByTestId("field-workout-minutes"), "28");
    fireEvent.press(screen.getByTestId("workout-save"));
    fireEvent.press(screen.getByTestId("workout-save"));
    expect(mockOutbox).toHaveBeenCalledTimes(1);
    expect(mockOutbox.mock.calls[0]![0]).toMatchObject({
      kind: "workout",
      workout: {
        form: "run",
        startedAt: "2026-12-14T06:30:00.000Z",
        timeZone: "Europe/Stockholm",
        distanceM: 5200,
        durationS: 1680,
        activityId: SESSION,
      },
    });
  });

  it("sends only what the form of training has, and a saved one is read back the same", () => {
    const start = { day: "2026-12-14", time: "07:30" };
    const typed = {
      ...typedWorkout(start, "sv"),
      distance: "9",
      climb: "4",
      pool: "25",
      lengths: "40",
      stroke: "mixed",
    };
    const read = (form: string) => {
      const found = readWorkout(form, typed, "Europe/Stockholm");
      if ("errors" in found) throw new Error(JSON.stringify(found.errors));
      return found.workout;
    };
    expect(read("gym")).toMatchObject({ distanceM: null, climbM: null, measures: {} });
    expect(read("swim")).toMatchObject({
      distanceM: 9,
      climbM: null,
      measures: { poolLengthM: 25, lengths: 40, stroke: "mixed" },
    });
    const run = read("run");
    expect(run).toMatchObject({ distanceM: 9000, climbM: 4, measures: {} });
    const again = typedWorkout(start, "sv", { ...run, distanceM: 5250 } as never);
    expect(again).toMatchObject({ ...start, distance: "5,25", climb: "4" });
  });
});

const lift = (reps: number, kg: number) => ({ reps, weightG: kg * 1000, seconds: null });
const squats = (startedAt: string, ...sets: object[]) => ({
  id: "e1",
  name: "Knäböj",
  fromLibrary: false,
  last: { workoutId: "w1", startedAt, sets },
});
const press = (id: string) => fireEvent.press(screen.getByTestId(id));

describe("at the gym", () => {
  it("fills in the next set from last time, so that a set is one tap", () => {
    mockExercises = [squats("2026-12-07T06:30:00Z", lift(5, 60), lift(4, 60))];
    render(wrap(<NewWorkoutScreen />));
    press("workout-form-gym");
    press("exercise-known");
    expect(screen.getByTestId("exercise-last")).toHaveTextContent(/5 × 60 kg, 4 × 60 kg/);
    expect(screen.getByTestId("field-set-weight").props.value).toBe("60");
    press("set-weight-more");
    press("set-done");
    press("set-done");
    // Changed with the keys but not marked as done: not lost either.
    press("set-reps-less");
    press("workout-save");
    expect(mockOutbox.mock.calls[0]![0]).toMatchObject({
      workout: {
        form: "gym",
        exercises: [{ name: "Knäböj", sets: [lift(5, 62.5), lift(5, 62.5), lift(4, 62.5)] }],
      },
    });
    expect(mockDraft).toBeNull();
  });

  it("does not save a set that was only suggested, and changes a done one", () => {
    mockExercises = [squats("2026-12-07T06:30:00Z", lift(5, 60))];
    render(wrap(<NewWorkoutScreen />));
    press("workout-form-gym");
    press("exercise-known");
    press("set-done");
    press("exercise-set");
    fireEvent.changeText(screen.getByTestId("field-set-reps"), "x");
    expect(screen.getByTestId("set-done")).toBeDisabled();
    press("workout-save");
    expect(mockOutbox).not.toHaveBeenCalled();
    expect(screen.getByTestId("exercise-error")).toBeTruthy();
    fireEvent.changeText(screen.getByTestId("field-set-reps"), "7");
    press("workout-save");
    expect(mockOutbox.mock.calls[0]![0]).toMatchObject({
      workout: { exercises: [{ sets: [lift(7, 60)] }] },
    });
  });

  it("takes exercises from the library where one reads it, and names of one's own", () => {
    render(wrap(<NewWorkoutScreen />));
    press("workout-form-gym");
    expect(screen.getAllByTestId("exercise-library")).toHaveLength(1);
    press("exercise-library");
    press("exercise-add");
    fireEvent.changeText(screen.getByTestId("field-exercise-name"), " Rodd ");
    press("exercise-add-named");
    fireEvent.changeText(screen.getByTestId("field-set-reps"), "10");
    press("workout-save");
    expect(mockOutbox.mock.calls[0]![0]).toMatchObject({
      workout: {
        exercises: [
          { name: "Utfall", library: { clubId: "club-1", itemId: "item-1" }, sets: [] },
          { name: "Rodd", sets: [{ reps: 10, weightG: null, seconds: null }] },
        ],
      },
    });
  });

  it("is there again when the app was closed before it was saved", () => {
    const first = render(wrap(<NewWorkoutScreen />));
    press("workout-form-gym");
    press("exercise-library");
    fireEvent.changeText(screen.getByTestId("field-set-reps"), "8");
    press("set-done");
    first.unmount();
    render(wrap(<NewWorkoutScreen />));
    expect(screen.getByTestId("workout-restored")).toBeTruthy();
    expect(screen.getByTestId("exercise-set")).toHaveTextContent(/8 gånger/);
    press("workout-start-over");
    expect(screen.getByTestId("workout-forms")).toBeTruthy();
    expect(mockDraft).toBeNull();
  });

  it("counts what waits for the network as last time", () => {
    const old = squats("2026-12-07T06:30:00Z", lift(5, 60));
    const known = knownExercises([old] as never, [
      {
        startedAt: "2026-12-09T06:30:00Z",
        exercises: [{ name: "KNÄBÖJ", sets: [{ reps: 5, weightG: 62_500 }] }],
      } as never,
    ]);
    expect(known.map((k) => k.last.sets)).toEqual([[lift(5, 62.5)]]);
    expect(readSet({ reps: "12", weight: "0", seconds: "" })).toEqual({
      reps: 12,
      weightG: null,
      seconds: null,
    });
    expect(readSet({ reps: "", weight: "", seconds: "" })).toBeNull();
    expect(readSet({ reps: "5,5", weight: "", seconds: "" })).toBe("invalid");
  });

  it("shows an exercise over time, every time in words", () => {
    mockParams = { exerciseId: SESSION };
    Object.assign(mockProgress, {
      exercise: { id: SESSION, name: "Knäböj", fromLibrary: false },
      items: [
        { id: "t2", workoutId: "w2", startedAt: "2026-12-14T06:30:00Z", sets: [lift(5, 60)] },
        { id: "t1", workoutId: "w1", startedAt: "2026-12-07T06:30:00Z", sets: [lift(5, 55)] },
      ],
    });
    render(wrap(<ExerciseScreen />));
    expect(screen.getAllByTestId("exercise-time")[1]).toHaveTextContent(/5 × 55 kg/);
    fireEvent.press(screen.getAllByTestId("exercise-time")[0]!);
    expect(mockPush).toHaveBeenCalledWith("/my-training/w2");
  });
});

describe("a session of a training programme", () => {
  const PROGRAMME = "0199a000-0000-7000-8000-0000000000a1";
  const planned = (more: object) => ({
    reps: null,
    weightG: null,
    seconds: null,
    distanceM: null,
    ...more,
  });
  const exercise = (id: string, name: string, sets: object[], text = "") => ({
    ...{ id, name, library: null, text, sets, media: [], links: [] },
  });
  beforeEach(() => {
    mockParams = { programmeId: PROGRAMME, sessionId: SESSION };
    mockExercises = [squats("2026-12-07T06:30:00Z", lift(5, 60))];
    mockProgramme = {
      view: {
        server: { media: [] },
        content: {
          sessions: [
            {
              ...{ id: SESSION, title: "Ben", form: "gym", week: 1, weekday: 1 },
              text: "Värm upp först.",
              exercises: [
                exercise(
                  "x1",
                  "Knäböj",
                  [planned({ reps: 8 }), planned({ reps: 6, weightG: 70_000 })],
                  "Håll ryggen rak.",
                ),
                exercise("x2", "Planka", [planned({ seconds: 30 })]),
              ],
            },
          ],
        },
      },
    };
  });

  it("is filled in, with the plan, last time and how it is done, and says where it is from", () => {
    render(wrap(<NewWorkoutScreen />));
    expect(screen.getByTestId("workout-programme-text")).toHaveTextContent(/Värm upp/);
    expect(
      screen.getAllByTestId("exercise-planned").map((p) => p.props.children as string),
    ).toEqual(["Planerat: 1 × 8 · 1 × 6, 70 kg", "Planerat: 1 × 30 s"]);
    expect(screen.getByTestId("exercise-last")).toHaveTextContent(/5 × 60 kg/);
    // The plan says how many, last time how heavy.
    expect(screen.getByTestId("field-set-reps").props.value).toBe("8");
    expect(screen.getByTestId("field-set-weight").props.value).toBe("60");
    expect(screen.queryByText("Håll ryggen rak.")).toBeNull();
    press("exercise-guide-toggle");
    expect(screen.getByText("Håll ryggen rak.")).toBeTruthy();
    press("set-done");
    expect(screen.getByTestId("field-set-weight").props.value).toBe("70");
    press("set-done");
    press("workout-save");
    // Nothing was done of the second: it is not said to have been.
    expect(mockOutbox.mock.calls[0]![0]).toMatchObject({
      kind: "workout",
      workout: {
        form: "gym",
        title: "Ben",
        programme: { programmeId: PROGRAMME, sessionId: SESSION },
        exercises: [{ name: "Knäböj", sets: [lift(8, 60), lift(6, 70)] }],
      },
    });
    const { workout } = mockOutbox.mock.calls[0]![0] as { workout: { exercises: unknown[] } };
    expect(workout.exercises).toHaveLength(1);
  });

  it("goes on where it was when the app was closed", () => {
    const first = render(wrap(<NewWorkoutScreen />));
    press("set-done");
    press("set-done");
    first.unmount();
    render(wrap(<NewWorkoutScreen />));
    expect(screen.getByTestId("workout-restored")).toBeTruthy();
    // The second is open, with the time that is planned.
    expect(screen.getByTestId("field-set-seconds").props.value).toBe("30");
  });

  it("is an ordinary workout when the session is gone", () => {
    mockProgramme = { view: null };
    render(wrap(<NewWorkoutScreen />));
    expect(screen.getByTestId("workout-forms")).toBeTruthy();
  });
});

describe("splits and intervals (P3.38 part D)", () => {
  const start = { day: "2026-12-14", time: "07:30" };
  const read = (form: string, typed: TypedWorkout) => {
    const found = readWorkout(form, typed, "Europe/Stockholm");
    if ("errors" in found) throw new Error(JSON.stringify(found.errors));
    return found.workout;
  };

  it("lists cycling among the kinds of training, with splits like the others", () => {
    render(wrap(<NewWorkoutScreen />));
    expect(screen.getByTestId("workout-form-bike")).toHaveTextContent("Cykling");
    press("workout-form-bike");
    expect(screen.getByTestId("splits-toggle")).toBeTruthy();
    press("workout-save");
    expect(mockOutbox.mock.calls[0]![0]).toMatchObject({ workout: { form: "bike" } });
  });

  it("are written in a new workout and sent with it, also without coverage", () => {
    render(wrap(<NewWorkoutScreen />));
    press("workout-form-run");
    // Folded until there are some.
    expect(screen.queryByTestId("split-add")).toBeNull();
    press("splits-toggle");
    press("split-add");
    fireEvent.changeText(screen.getByTestId("field-split-0-distance"), "400");
    fireEvent.changeText(screen.getByTestId("field-split-0-minutes"), "1");
    fireEvent.changeText(screen.getByTestId("field-split-0-seconds"), "32");
    press("split-add");
    // The next one is as far as the one before: intervals are alike.
    expect(screen.getByTestId("field-split-1-distance").props.value).toBe("400");
    fireEvent.changeText(screen.getByTestId("field-split-1-distance"), "");
    fireEvent.changeText(screen.getByTestId("field-split-1-seconds"), "90");
    fireEvent(screen.getByTestId("split-1-rest"), "valueChange", true);
    // An empty row is not there.
    press("split-add");
    fireEvent.changeText(screen.getByTestId("field-split-2-distance"), "");
    press("workout-save");
    const { workout } = mockOutbox.mock.calls[0]![0] as { workout: { splits: unknown } };
    expect(workout.splits).toEqual([
      { distanceM: 400, durationS: 92, rest: false },
      { distanceM: null, durationS: 90, rest: true },
    ]);
  });

  it("are left out of what is sent when nobody touched them", () => {
    render(wrap(<NewWorkoutScreen />));
    press("workout-form-run");
    press("workout-save");
    const { workout } = mockOutbox.mock.calls[0]![0] as { workout: object };
    expect(workout).not.toHaveProperty("splits");
    // A draft from before there were splits has no word for them.
    const old: TypedWorkout = { ...typedWorkout(start, "sv") };
    delete old.splits;
    expect(read("run", old)).not.toHaveProperty("splits");
  });

  it("marks a row that cannot be read, and sends nothing", () => {
    render(wrap(<NewWorkoutScreen />));
    press("workout-form-swim");
    press("splits-toggle");
    press("split-add");
    fireEvent.changeText(screen.getByTestId("field-split-0-distance"), "50,5");
    press("workout-save");
    expect(mockOutbox).not.toHaveBeenCalled();
    fireEvent.changeText(screen.getByTestId("field-split-0-distance"), "50");
    fireEvent.changeText(screen.getByTestId("field-split-0-minutes"), "x");
    press("workout-save");
    expect(mockOutbox).not.toHaveBeenCalled();
    fireEvent.changeText(screen.getByTestId("field-split-0-minutes"), "");
    press("workout-save");
    expect(mockOutbox.mock.calls[0]![0]).toMatchObject({
      workout: { splits: [{ distanceM: 50, durationS: null, rest: false }] },
    });
  });

  it("never belong to the gym, and a hundred is the most", () => {
    const typed = { ...typedWorkout(start, "sv"), splits: [] };
    expect(read("gym", typed)).not.toHaveProperty("splits");
    expect(read("walk", typed)).toMatchObject({ splits: [] });
    render(wrap(<NewWorkoutScreen />));
    press("workout-form-gym");
    expect(screen.queryByTestId("splits-toggle")).toBeNull();
  });

  const saved = {
    id: "w1",
    form: "run",
    startedAt: "2026-12-14T06:30:00Z",
    timeZone: "Europe/Stockholm",
    distanceM: 5000,
    durationS: 1500,
    measures: {},
    splits: [
      { distanceM: 1000, durationS: 290, rest: false },
      { distanceM: null, durationS: 60, rest: true },
      { distanceM: 1000, durationS: 300, rest: false },
    ],
  };
  const mockRead = jest.fn<void, [unknown]>();
  function Edit({ workout }: { workout: typeof saved | Omit<typeof saved, "splits"> }) {
    const [typed, setTyped] = useState(() => typedWorkout(start, "sv", workout as never));
    return (
      <>
        <WorkoutFields
          form={workout.form}
          typed={typed}
          onChange={(change) => setTyped((now) => ({ ...now, ...change }))}
          errors={{}}
          personId={null}
          splits={"splits" in workout ? workout.splits : undefined}
        />
        <Button label="Spara" onPress={() => mockRead(read(workout.form, typed))} testID="read" />
      </>
    );
  }

  it("of a saved workout stay on the server unless they are changed on this phone", () => {
    mockRead.mockClear();
    render(wrap(<Edit workout={saved} />));
    // Open, as there are some.
    expect(screen.getAllByTestId("split")).toHaveLength(3);
    expect(screen.getByTestId("field-split-0-minutes").props.value).toBe("4");
    expect(screen.getByTestId("field-split-0-seconds").props.value).toBe("50");
    fireEvent.changeText(screen.getByTestId("field-workout-distance"), "5,2");
    press("read");
    expect(mockRead.mock.calls[0]![0]).not.toHaveProperty("splits");
    expect(mockRead.mock.calls[0]![0]).toMatchObject({ distanceM: 5200 });
  });

  it("are changed and removed, one row or all of them", () => {
    mockRead.mockClear();
    render(wrap(<Edit workout={saved} />));
    fireEvent.changeText(screen.getByTestId("field-split-2-seconds"), "10");
    fireEvent.press(screen.getAllByTestId("split-remove")[1]!);
    press("read");
    expect(mockRead.mock.calls[0]![0]).toMatchObject({
      splits: [
        { distanceM: 1000, durationS: 290, rest: false },
        { distanceM: 1000, durationS: 310, rest: false },
      ],
    });
    fireEvent.press(screen.getAllByTestId("split-remove")[0]!);
    fireEvent.press(screen.getAllByTestId("split-remove")[0]!);
    press("read");
    // An empty list takes them away on the server.
    expect((mockRead.mock.calls[1]![0] as { splits: unknown }).splits).toEqual([]);
  });

  it("have no fields while the workout is known from a list only, which leaves them out", () => {
    mockRead.mockClear();
    const { splits: _splits, ...listed } = saved;
    render(wrap(<Edit workout={listed} />));
    expect(screen.queryByTestId("splits-toggle")).toBeNull();
    press("read");
    expect(mockRead.mock.calls[0]![0]).not.toHaveProperty("splits");
  });

  it("are read on the workout with the pace of each, and a rest has none", () => {
    render(wrap(<WorkoutSplits form="run" splits={saved.splits} />));
    const rows = screen.getAllByTestId("workout-split");
    expect(rows[0]).toHaveTextContent(/^Rad 11\s000 m · 4:50 · 4:50 \/km$/);
    expect(rows[1]).toHaveTextContent("Vila1:00");
    expect(rows[2]).toHaveTextContent(/^Rad 2/);
  });

  it("say nothing at all when there are none, or when they are held back", () => {
    render(wrap(<WorkoutSplits form="run" splits={[]} />));
    render(wrap(<WorkoutSplits form="run" splits={undefined} />));
    expect(screen.queryByTestId("workout-splits")).toBeNull();
  });
});

describe("one's own figures over time, from My training (P3.38 part D)", () => {
  it("is one plain row under the settings while it is off, and a link once it is on", () => {
    mockTraining = training({ development: { on: false } });
    const off = render(wrap(<MyTrainingScreen />));
    expect(screen.getByTestId("training-development-settings")).toHaveTextContent(
      "InställningarMin utveckling över tid",
    );
    press("training-development");
    expect(mockPush).toHaveBeenLastCalledWith("/my-training/development");
    off.unmount();
    mockTraining = training({ development: { on: true } });
    render(wrap(<MyTrainingScreen />));
    expect(screen.queryByTestId("training-development-settings")).toBeNull();
    expect(screen.getByTestId("training-development")).toHaveTextContent("Min utveckling över tid");
  });

  it("is not there at all where the server says nothing: under 16, or the function is off", () => {
    for (const development of [null, undefined]) {
      mockTraining = training(development === null ? { development } : {});
      const { unmount } = render(wrap(<MyTrainingScreen />));
      expect(screen.queryByTestId("training-development")).toBeNull();
      expect(screen.queryByTestId("training-development-settings")).toBeNull();
      expect(screen.queryByText(/utveckling över tid/i)).toBeNull();
      unmount();
    }
  });

  it("is never shown about a child, nor while acting on behalf of one", () => {
    const child = "0199a000-0000-7000-8000-000000000009";
    const ward = person({
      person: { id: child, givenName: "Elsa", familyName: "Lind", hidden: false },
      self: false,
    });
    // Even if an answer were to say so.
    for (const on of [true, false]) {
      mockTraining = training({ people: [person(), ward], personId: child, development: { on } });
      const asGuardian = render(wrap(<MyTrainingScreen />));
      expect(screen.queryByTestId("training-development")).toBeNull();
      expect(screen.queryByText(/utveckling över tid/i)).toBeNull();
      asGuardian.unmount();
      mockViewing = child;
      mockTraining = training({ development: { on } });
      const acting = render(wrap(<MyTrainingScreen />));
      expect(screen.queryByTestId("training-development")).toBeNull();
      expect(screen.queryByText(/utveckling över tid/i)).toBeNull();
      acting.unmount();
      mockViewing = null;
    }
  });

  it("has the heaviest set on an exercise's page, for oneself only", () => {
    Object.assign(mockProgress, {
      exercise: { id: SESSION, name: "Knäböj", fromLibrary: false },
      items: [
        { id: "t2", workoutId: "w2", startedAt: "2026-12-14T06:30:00Z", sets: [lift(5, 60)] },
      ],
    });
    mockExerciseDevelopment = {
      exerciseId: SESSION,
      heaviest: { set: lift(3, 80), workoutId: "w9" },
      mostTimes: [
        { weightG: 80_000, reps: 3, workoutId: "w9" },
        { weightG: 60_000, reps: 8, workoutId: "w2" },
      ],
    };
    mockParams = { exerciseId: SESSION };
    const own = render(wrap(<ExerciseScreen />));
    expect(screen.getByTestId("training-development-exercise")).toHaveTextContent(
      "Tyngsta set3 × 80 kgVisa passetFlest gånger med varje vikt80 kg3 gånger60 kg8 gånger",
    );
    press("training-development-heaviest-open");
    expect(mockPush).toHaveBeenLastCalledWith("/my-training/w9");
    own.unmount();
    mockParams = { exerciseId: SESSION, personId: "0199a000-0000-7000-8000-000000000009" };
    render(wrap(<ExerciseScreen />));
    expect(screen.queryByTestId("training-development-exercise")).toBeNull();
  });
});
