// SPDX-License-Identifier: AGPL-3.0-only
// Temporary groups in the app (P3.39 part C): the question from the notice
// says what a yes means and takes one tap; its page offers a change only to
// those who manage it; nothing is sent without a connection.
import { withFallback } from "@laganda/i18n";
import { fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { Alert } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import TeamScreen from "../app/(app)/group-occasions/[groupId].tsx";
import OccasionScreen from "../app/(app)/occasion/[groupId].tsx";
import NewScreen from "../app/(app)/occasion-new/[clubId].tsx";

const TEAM = "0199d2a0-0000-7000-8000-00000000000b";
const OTHER = "0199d2a0-0000-7000-8000-00000000000c";
const CUP = "0199d2a0-0000-7000-8000-00000000000d";
const SECTION = "0199d2a0-0000-7000-8000-00000000000e";

const mockAnswer = jest.fn();
const mockChange = jest.fn();
const mockCreate = jest.fn();
let mockParams: Record<string, string>;
let mockItems: unknown[];
let mockOccasion: Record<string, unknown>;
let mockOnline = true;
jest.mock("expo-router", () => ({
  Stack: { Screen: () => null },
  router: { push: jest.fn(), replace: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));
jest.mock("../app/+not-found.tsx", () => ({ __esModule: true, default: () => null }));
jest.mock("./data-age.tsx", () => ({ DataAge: () => null }));
jest.mock("./step-up.tsx", () => ({
  ActionError: ({ children }: { children: ReactNode }) => children,
}));
jest.mock("../api/queries.ts", () => ({
  useGroup: () => ({ data: { name: "Herr senior", clubId: "club", archived: false } }),
  useClubGroups: () => ({
    data: [
      { id: "0199d2a0-0000-7000-8000-00000000000c", name: "Minivolley", kind: "training_group" },
      { id: "0199d2a0-0000-7000-8000-00000000000b", name: "Herr senior", kind: "team" },
      { id: "0199d2a0-0000-7000-8000-00000000000e", name: "Sektionen", kind: "section" },
    ],
  }),
  useMyPermissions: () => ({
    data: {
      groups: [
        {
          groupId: "0199d2a0-0000-7000-8000-00000000000b",
          permissions: ["group.activities.manage"],
        },
      ],
    },
  }),
}));
jest.mock("../api/occasions.ts", () => ({
  useGroupOccasions: () => ({ data: { items: mockItems }, refetch: jest.fn() }),
  useAnswerOccasion: () => ({ mutate: mockAnswer, error: null }),
  useOccasion: () => ({ data: mockOccasion, refetch: jest.fn() }),
  useChangeOccasion: () => ({ mutate: mockChange, error: null }),
  useCreateOccasion: () => ({ mutate: mockCreate, error: null }),
}));
jest.mock("./form.tsx", () => ({
  ...jest.requireActual<object>("./form.tsx"),
  useOnline: () => mockOnline,
}));

const show = (node: ReactNode) =>
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 360, height: 740 },
        insets: { top: 0, left: 0, right: 0, bottom: 0 },
      }}
    >
      <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
        {node}
      </IntlProvider>
    </SafeAreaProvider>,
  );

const item = (over: object = {}) => ({
  occasion: { id: CUP, name: "Strandcupen", kind: "occasion" },
  lastDay: "2027-02-11",
  status: "asked",
  askedAt: "2026-12-29T12:00:00Z",
  answerBefore: "2027-01-28",
  askedBy: {
    id: "p1",
    displayName: "Erik Johansson",
    givenName: "Erik",
    familyName: "Johansson",
    protected: false,
  },
  groups: ["F2017"],
  ...over,
});
const entry = (id: string, name: string, status: string, canLeave = false) => ({
  group: { id, name, kind: "team" },
  status,
  askedAt: "2026-12-29T12:00:00Z",
  answeredAt: null,
  canLeave,
});

beforeEach(() => {
  jest.clearAllMocks();
  mockOnline = true;
  mockParams = { groupId: TEAM };
  mockItems = [item()];
  mockOccasion = {
    groupId: CUP,
    name: "Strandcupen",
    lastDay: "2027-02-11",
    archivesOn: "2027-02-25",
    ended: false,
    archived: false,
    withoutLeader: false,
    canManage: true,
    groups: [entry(TEAM, "Herr senior", "in", true), entry(OTHER, "Minivolley", "asked")],
  };
});

describe("the question to a team", () => {
  it("says who asks and what a yes means, and answers with one tap", async () => {
    show(<TeamScreen />);
    expect(await screen.findByText(/^Erik Johansson frågar om Herr senior/)).toBeTruthy();
    expect(screen.getByTestId("occasion-means")).toBeTruthy();
    fireEvent.press(screen.getByTestId(`occasion-yes-${CUP}`));
    expect(mockAnswer).toHaveBeenCalledWith({ occasionId: CUP, answer: "yes" });
  });

  it("names nobody when the server does not", async () => {
    mockItems = [item({ askedBy: null })];
    show(<TeamScreen />);
    expect(await screen.findByText(/^Herr senior får frågan/)).toBeTruthy();
  });

  it("asks before the team leaves", async () => {
    mockItems = [item({ status: "in", answerBefore: null })];
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    show(<TeamScreen />);
    fireEvent.press(await screen.findByTestId(`occasion-leave-${CUP}`));
    expect(mockAnswer).not.toHaveBeenCalled();
    alert.mock.calls[0]![2]![1]!.onPress!();
    expect(mockAnswer).toHaveBeenCalledWith({ occasionId: CUP, answer: "leave" });
  });

  it("sends nothing without a connection", async () => {
    mockOnline = false;
    show(<TeamScreen />);
    fireEvent.press(await screen.findByTestId(`occasion-no-${CUP}`));
    expect(mockAnswer).not.toHaveBeenCalled();
  });
});

describe("the temporary group", () => {
  it("takes a question back with one tap, for whoever manages it", async () => {
    mockParams = { groupId: CUP };
    show(<OccasionScreen />);
    fireEvent.press(await screen.findByTestId(`occasion-remove-${OTHER}`));
    expect(mockChange).toHaveBeenCalledWith({ kind: "remove", memberGroupId: OTHER });
    // Both are in it or asked, and a section cannot be: nobody is left to ask.
    expect(screen.queryByTestId(`occasion-choose-${SECTION}`)).toBeNull();
    expect(screen.queryByTestId("occasion-add")).toBeNull();
  });

  it("offers others only to let their own team leave", async () => {
    mockParams = { groupId: CUP };
    mockOccasion = { ...mockOccasion, canManage: false };
    show(<OccasionScreen />);
    expect(await screen.findByTestId(`occasion-leave-${TEAM}`)).toBeTruthy();
    expect(screen.queryByTestId("occasion-save-day")).toBeNull();
    expect(screen.queryByTestId(`occasion-remove-${TEAM}`)).toBeNull();
  });

  it("says that the last day has passed, and offers no more teams", async () => {
    mockParams = { groupId: CUP };
    mockOccasion = { ...mockOccasion, ended: true };
    show(<OccasionScreen />);
    expect(await screen.findByTestId("occasion-ended")).toBeTruthy();
    expect(screen.getByTestId("occasion-save-day")).toBeTruthy();
    expect(screen.queryByTestId("occasion-add-teams")).toBeNull();
  });
});

describe("a new one", () => {
  it("has the team it was opened from chosen, and says what is missing", async () => {
    mockParams = { clubId: SECTION, groupId: TEAM };
    show(<NewScreen />);
    const chosen = await screen.findByTestId(`occasion-choose-${TEAM}`);
    expect((chosen.props as { value: boolean }).value).toBe(true);
    fireEvent.press(screen.getByTestId("occasion-create"));
    expect(mockCreate).not.toHaveBeenCalled();
    expect(screen.getByTestId("field-error-occasion-name")).toBeTruthy();
    expect(screen.getByTestId("field-error-occasion-last-day")).toBeTruthy();
  });
});
