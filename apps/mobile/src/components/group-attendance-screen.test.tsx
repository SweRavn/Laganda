// SPDX-License-Identifier: AGPL-3.0-only
// The attendance grid (P3.40): each person's row in words for a screen
// reader, their sessions one tap away, and the last one read shown whatever
// the network says.
import { withFallback } from "@laganda/i18n";
import { fireEvent, render, screen, within } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import GroupAttendanceScreen from "../app/(app)/group-attendance/[groupId].tsx";
import { gridRows } from "./attendance-logic.ts";

const mockPush = jest.fn();
const mockProtect = jest.fn();
let mockGrid: Record<string, unknown>;
jest.mock("expo-router", () => ({
  Stack: { Screen: () => null },
  router: { push: (to: string): unknown => mockPush(to) },
  useLocalSearchParams: () => ({ groupId: "0199d2a0-0000-7000-8000-00000000000b" }),
}));
jest.mock("./protect-screen.ts", () => ({
  useProtectScreen: (on: boolean): unknown => mockProtect(on),
}));
jest.mock("../app/+not-found.tsx", () => ({ __esModule: true, default: () => null }));
jest.mock("../api/queries.ts", () => ({ useGroup: () => ({ data: { name: "F2017" } }) }));
jest.mock("../api/attendance-grid.ts", () => ({
  ATTENDANCE_GRID_DAYS: 90,
  useAttendanceGrid: () => mockGrid,
}));

const person = (id: string, marks: (string | null)[], more: Record<string, unknown> = {}) => ({
  person: { id, displayName: id, givenName: id, familyName: "Berg", picture: null },
  guest: false,
  present: marks.filter((m) => m === "present").length,
  absent: marks.filter((m) => m === "absent").length,
  excused: marks.filter((m) => m === "excused").length,
  rate: 0.5,
  marks,
  ...more,
});
const page = (more: Record<string, unknown> = {}) => ({
  timeZone: "Europe/Stockholm",
  sessions: [
    { activityId: "s2", title: "Match", kind: "match", startsAt: "2026-12-08T17:00:00Z" },
    { activityId: "s1", title: "Träning", kind: "training", startsAt: "2026-12-03T17:00:00Z" },
  ],
  sessionCount: 2,
  olderCursor: null,
  people: [
    person("Alva", ["present", "absent"]),
    person("Bo", [null, "unmarked"], { guest: true, rate: null }),
  ],
  nextCursor: null,
  hasProtected: false,
  ...more,
});
const show = (more: Record<string, unknown> = {}, pages: unknown[] = [page()]) => {
  mockGrid = {
    data: { pages },
    dataUpdatedAt: Date.now(),
    isError: false,
    isRefetching: false,
    hasNextPage: false,
    refetch: jest.fn(),
    fetchNextPage: jest.fn(),
    ...more,
  };
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 0, left: 0, right: 0, bottom: 0 },
      }}
    >
      <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
        <GroupAttendanceScreen />
      </IntlProvider>
    </SafeAreaProvider>,
  );
};

beforeEach(() => jest.clearAllMocks());

describe("GroupAttendanceScreen", () => {
  it("says each row in words and explains the signs", async () => {
    show();
    expect(
      await screen.findByLabelText(/Alva.*Andel 50 %\. Närvarande 1 av 2 gånger\./),
    ).toBeTruthy();
    expect(screen.getByLabelText(/Bo.*, gäst\. Andel Inga markeringar\./)).toBeTruthy();
    expect(
      screen.getByLabelText(
        "Så läser du rutnätet: Närvarande, Frånvarande, Anmält frånvaro, Ej markerad",
      ),
    ).toBeTruthy();
  });

  it("opens a session from its date", async () => {
    show();
    fireEvent.press(await screen.findByLabelText("8 dec. 2026 18:00, Match"));
    expect(mockPush).toHaveBeenCalledWith("/attendance/s2");
  });

  it("lists a person's sessions with the mark in words", async () => {
    show();
    fireEvent.press(await screen.findByTestId("grid-person-Bo"));
    const sheet = within(await screen.findByTestId("attendance-grid-person"));
    expect(sheet.getByText("Inte på listan")).toBeTruthy();
    expect(sheet.getByText("? Ej markerad")).toBeTruthy();
    fireEvent.press(sheet.getAllByText("Stäng")[0]!);
    expect(screen.queryByTestId("attendance-grid-person")).toBeNull();
  });

  it("shows the last one read when the network fails, and hides it from pictures of the screen", async () => {
    show({ isError: true, error: new Error("offline") }, [page({ hasProtected: true })]);
    expect(await screen.findByTestId("grid-person-Alva")).toBeTruthy();
    expect(mockProtect).toHaveBeenCalledWith(true);
  });

  it("says so when there is nothing to show", async () => {
    show({}, [page({ sessions: [], people: [] })]);
    expect(await screen.findByText("Inga genomförda tillfällen under perioden.")).toBeTruthy();
  });
});

describe("gridRows", () => {
  it("keeps a later page's marks under the first page's sessions", () => {
    const pages = [
      { sessions: [{ activityId: "b" }, { activityId: "a" }], people: [{ marks: ["1", "2"] }] },
      // A session began between the two pages, and the oldest fell off.
      { sessions: [{ activityId: "c" }, { activityId: "b" }], people: [{ marks: ["3", "4"] }] },
    ];
    expect(gridRows(pages).map((p) => p.marks)).toEqual([
      ["1", "2"],
      ["4", null],
    ]);
  });
});
