// SPDX-License-Identifier: AGPL-3.0-only
// Whom the club asks a leader about (P3.40 B): one tap answers, the reason is
// never said, and without a connection nothing is sent.
import { withFallback } from "@laganda/i18n";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import MemberQuestionsScreen from "../app/(app)/member-questions/[groupId].tsx";

const messages = withFallback("sv") as unknown as {
  mobile: { needsConnection: string };
  fees: { memberQuestions: { none: string } };
};
const mockAnswer = jest.fn();
let mockItems: unknown[];
let mockOnline = true;
jest.mock("expo-router", () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => ({ groupId: "0199d2a0-0000-7000-8000-00000000000b" }),
}));
jest.mock("../app/+not-found.tsx", () => ({ __esModule: true, default: () => null }));
jest.mock("../api/queries.ts", () => ({ useGroup: () => ({ data: { clubId: "club" } }) }));
jest.mock("../api/member-questions.ts", () => ({
  useMemberQuestions: () => ({
    data: { items: mockItems },
    isRefetching: false,
    refetch: jest.fn(),
  }),
  useAnswerMemberQuestion: () => ({ mutate: mockAnswer, error: null }),
}));
jest.mock("./form.tsx", () => ({
  ...jest.requireActual<object>("./form.tsx"),
  useOnline: () => mockOnline,
}));

const show = () =>
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 360, height: 740 },
        insets: { top: 0, left: 0, right: 0, bottom: 0 },
      }}
    >
      <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
        <MemberQuestionsScreen />
      </IntlProvider>
    </SafeAreaProvider>,
  );

beforeEach(() => {
  jest.clearAllMocks();
  mockOnline = true;
  mockItems = [
    {
      id: "q1",
      person: {
        id: "p1",
        displayName: "Alva Berg",
        givenName: "Alva",
        familyName: "Berg",
        picture: null,
      },
      answer: null,
    },
  ];
});

describe("MemberQuestionsScreen", () => {
  it("answers with one tap and says nothing about fees or attendance", async () => {
    show();
    expect(await screen.findByText("Alva Berg")).toBeTruthy();
    expect(screen.queryByText(/avgift|närvaro|%/i)).toBeNull();
    fireEvent.press(await screen.findByText("Har slutat"));
    expect(mockAnswer).toHaveBeenCalledWith({ id: "q1", answer: "has_stopped" });
  });

  it("sends nothing without a connection, and says why", async () => {
    mockOnline = false;
    show();
    fireEvent.press(await screen.findByText("Är kvar"));
    expect(mockAnswer).not.toHaveBeenCalled();
    expect(await screen.findByText(messages.mobile.needsConnection)).toBeTruthy();
  });

  it("says when there is nobody to answer about", async () => {
    mockItems = [];
    show();
    expect(await screen.findByText(messages.fees.memberQuestions.none)).toBeTruthy();
  });
});
