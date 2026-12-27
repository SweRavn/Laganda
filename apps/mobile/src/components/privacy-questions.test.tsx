// SPDX-License-Identifier: AGPL-3.0-only
// Questions about personal data in the app (P3.31): the list, when the answer
// comes and that the club has taken more time, and the conversation.
import { withFallback } from "@laganda/i18n";
import { fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { IntlProvider } from "use-intl";

import type { MyQuestion, QuestionMessage } from "../api/privacy-questions.ts";
import { Conversation, QuestionRow, QuestionStatus } from "./privacy-questions.tsx";

jest.mock("expo-router", () => ({ router: { push: jest.fn() } }));

const show = (node: ReactNode) =>
  render(
    <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
      {node}
    </IntlProvider>,
  );

const question = {
  id: "0192f7a0-0000-7000-8000-000000000001",
  reference: "ABCD-1234",
  club: { id: "0192f7a0-0000-7000-8000-000000000002", name: "Strandvikens VK" },
  kind: "access",
  state: "waiting",
  outcome: null,
  handledBy: "contact",
  subject: null,
  askedAt: "2027-01-05T08:00:00.000Z",
  dueAt: "2027-02-05T22:59:59.000Z",
  extended: false,
  openedAt: null,
  closedAt: null,
} as unknown as MyQuestion;

it("shows what it is about, how far it has come and the last day", () => {
  const onPress = jest.fn();
  show(<QuestionRow question={question} last onPress={onPress} />);
  expect(screen.getByText("Få veta vilka uppgifter som finns")).toBeTruthy();
  expect(screen.getByText("Väntar på svar · Strandvikens VK")).toBeTruthy();
  expect(screen.getByText("Svar senast 5 feb. 2027")).toBeTruthy();
  fireEvent.press(screen.getByTestId(`question-${question.id}`));
  expect(onPress).toHaveBeenCalled();
});

it("says that the club has taken more time, only while it waits", () => {
  const { rerender } = show(<QuestionStatus question={{ ...question, extended: true }} />);
  expect(screen.getByText("Tiden är förlängd en gång.")).toBeTruthy();
  rerender(
    <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
      <QuestionStatus
        question={{ ...question, extended: true, state: "answered", outcome: "done" }}
      />
    </IntlProvider>,
  );
  expect(screen.queryByText("Tiden är förlängd en gång.")).toBeNull();
  expect(screen.getByText("Klart")).toBeTruthy();
});

it("reads from the first message to the last, as plain text", () => {
  const messages = [
    { id: "2", from: "club", author: null, text: "**Klart**", createdAt: "2027-01-06T08:00:00Z" },
    {
      id: "1",
      from: "asker",
      author: null,
      text: "Vad har ni?",
      createdAt: "2027-01-05T08:00:00Z",
    },
  ] as unknown as QuestionMessage[];
  show(<Conversation messages={messages} />);
  const texts = screen.getAllByText(/Vad har ni|Klart/).map((n) => n.props.children as string);
  expect(texts).toEqual(["Vad har ni?", "**Klart**"]);
  expect(screen.getByText(/Föreningens dataskydd/)).toBeTruthy();
});
