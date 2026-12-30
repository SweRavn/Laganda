// SPDX-License-Identifier: AGPL-3.0-only
// Naming people with "@" in a chat (P3.44): the suggestions from what the
// phone has, what is then sent, and the names in the messages.
import { withFallback } from "@laganda/i18n";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import type { ChatMessage } from "../api/queries.ts";
import ChatScreen from "../app/(app)/chats/[clubId]/[chatId].tsx";

const at = (n: string) => `0199d2a0-0000-7000-8000-0000000000${n}`;
const [ME, CLUB, CHAT, ALVA, BO, HIDDEN, MSG, TOKEN] = [
  "0b",
  "0c",
  "0d",
  "21",
  "22",
  "23",
  "31",
  "41",
].map(at) as [string, string, string, string, string, string, string, string];
const mockParams = { clubId: CLUB, chatId: CHAT };
const mockPush = jest.fn();
const mockWrite = jest.fn();
const mockPatch = jest.fn().mockResolvedValue({ data: {} });
jest.mock("expo-crypto", () => ({
  randomUUID: () => "0199d2a0-0000-4000-8000-0000000000dd",
  getRandomBytes: (n: number) => Uint8Array.from({ length: n }, () => 7),
}));
jest.mock("expo-router", () => ({
  Stack: { Screen: () => null },
  Link: () => null,
  router: { push: (href: string) => mockPush(href) as void },
  useLocalSearchParams: () => mockParams,
}));
jest.mock("../state/session.tsx", () => ({
  useSession: () => ({
    status: "signedIn",
    personId: "0199d2a0-0000-7000-8000-00000000000b",
    api: { PATCH: mockPatch, POST: jest.fn().mockResolvedValue({ data: {} }) },
  }),
}));
jest.mock("../api/outbox.ts", () => ({
  useOutbox: () => mockWrite,
  usePendingWrites: () => [],
  isNotInChat: () => false,
}));
jest.mock("../api/realtime.ts", () => ({
  useRealtime: () => ({ connected: false, typing: () => undefined }),
}));
jest.mock("./outbox-banner.tsx", () => ({ OutboxBanner: () => null }));
jest.mock("./protect-screen.ts", () => ({ useProtectScreen: () => undefined }));
jest.mock("./help.tsx", () => ({ HelpButton: () => null }));
jest.mock("../app/+not-found.tsx", () => ({ __esModule: true, default: () => null }));

const person = (id: string, givenName: string, hidden = false) => ({
  id,
  displayName: `${givenName} Berg`,
  givenName,
  familyName: "Berg",
  protected: hidden,
});
const member = (id: string, name: string, hidden = false) => ({
  personId: id,
  person: { kind: "person", person: person(id, name, hidden) },
  status: "active",
  reason: "group",
  role: "member",
  child: false,
  leader: false,
  guardianOf: [],
  joinedAt: "2026-10-01T10:00:00Z",
  lastReadMessageId: MSG,
});
const BODY = "Hej @Alva Berg, @Jag Berg och någon";
const message = {
  id: MSG,
  chatId: CHAT,
  kind: "text",
  sender: { kind: "person", person: person(ME, "Jag") },
  senderId: ME,
  body: BODY,
  mentions: [
    { id: at("42"), personId: ALVA, start: 4, length: 10 },
    { id: at("43"), personId: ME, start: 16, length: 9 },
    { id: TOKEN, personId: null, start: 30, length: 5 },
  ],
  event: null,
  replyTo: null,
  createdAt: "2026-10-20T16:00:00Z",
  editedAt: null,
  hidden: null,
  reactions: [],
} as unknown as ChatMessage;

let client: QueryClient;
beforeEach(() => {
  jest.clearAllMocks();
  mockPatch.mockResolvedValue({ data: {} });
  onlineManager.setOnline(false);
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(["chat", ME, CHAT], {
    chat: {
      id: CHAT,
      clubId: CLUB,
      clubName: "SVK",
      kind: "channel",
      name: "F2017",
      groups: [],
      membership: { status: "active", push: "all", lastReadMessageId: MSG },
    },
    members: [
      member(ME, "Jag"),
      member(ALVA, "Alva"),
      member(BO, "Bo"),
      member(HIDDEN, "Hemlig", true),
    ],
    hiddenMembers: 0,
    can: { post: true, join: false, leave: false, manage: false },
  });
  client.setQueryData(["chat", ME, CHAT, "messages"], {
    pages: [{ items: [message], nextCursor: null }],
    pageParams: [null],
  });
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 0, right: 0, bottom: 0, left: 0 },
      }}
    >
      <QueryClientProvider client={client}>
        <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
          <ChatScreen />
        </IntlProvider>
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
});
afterEach(() => {
  onlineManager.setOnline(true);
  client.clear();
});

it("suggests the members one sees, without coverage, and sends who is named where", () => {
  const input = screen.getByTestId("chat-input");
  fireEvent.changeText(input, "Kom @");
  expect(screen.getAllByTestId(/^name-suggestion-/)).toHaveLength(2);
  expect(screen.queryByTestId(`name-suggestion-${HIDDEN}`)).toBeNull();
  fireEvent.changeText(input, "Kom @bo");
  fireEvent.press(screen.getByTestId(`name-suggestion-${BO}`));
  expect(screen.getByTestId("chat-input").props.value).toBe("Kom @Bo Berg ");
  expect(screen.queryByTestId("name-suggestions")).toBeNull();
  fireEvent.press(screen.getByTestId("chat-send"));
  expect(mockWrite).toHaveBeenCalledWith(
    expect.objectContaining({
      body: "Kom @Bo Berg",
      mentions: [{ personId: BO, start: 4, length: 8 }],
    }),
  );
});

it("a name opens the person, also for a screen reader; one's own is marked in words", () => {
  fireEvent.press(screen.getByTestId(`chat-name-${ALVA}`));
  expect(mockPush).toHaveBeenLastCalledWith(`/people/${ALVA}?clubId=${CLUB}`);
  expect(screen.getByTestId("chat-me")).toHaveTextContent("@Jag Berg (du)");
  const bubble = screen.getByTestId(`chat-message-${MSG}`);
  expect(bubble.props.accessibilityActions).toEqual([{ name: ALVA, label: "Öppna Alva Berg" }]);
  mockPush.mockClear();
  fireEvent(bubble, "accessibilityAction", { nativeEvent: { actionName: ALVA } });
  expect(mockPush).toHaveBeenCalledWith(`/people/${ALVA}?clubId=${CLUB}`);
});

it("an edit keeps the names, also somebody the writer may not see", async () => {
  act(() => onlineManager.setOnline(true));
  fireEvent(screen.getByTestId(`chat-message-${MSG}`), "longPress");
  fireEvent.press(screen.getByTestId("chat-edit"));
  expect(screen.getByTestId("chat-input").props.value).toBe("Hej @Alva Berg, @Jag Berg och @någon");
  fireEvent.changeText(screen.getByTestId("chat-input"), "@Alva Berg och @någon");
  fireEvent.press(screen.getByTestId("chat-send"));
  await act(() => Promise.resolve());
  expect(mockPatch).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({
      body: {
        body: "@Alva Berg och @någon",
        mentions: [
          { personId: ALVA, start: 0, length: 10 },
          { id: TOKEN, start: 15, length: 6 },
        ],
      },
    }),
  );
});
