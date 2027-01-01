// SPDX-License-Identifier: AGPL-3.0-only
// The chat for a forum's members in the app (P3.42 part C2, docs/dpia-forum.md
// section 10): joining after what one should know, writing with and without
// coverage under one ID, live messages, and that nothing is left on the phone
// when one no longer reads it. The server here is a list of messages.
import { type ApiClient, ApiError } from "@laganda/api-client";
import { withFallback } from "@laganda/i18n";
import type { ForumChatMessage, SubjectForum } from "@laganda/shared";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { type ReactNode, useEffect as mockUseEffect } from "react";
import { Alert, AppState, Linking } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import { registerOutbox } from "../api/outbox.ts";
import { keptOnPhone } from "../api/query-client.ts";
import ForumChatScreen from "../app/(app)/forums/[forumId]/chat.tsx";
import SubjectForumScreen from "../app/(app)/forums/[forumId]/index.tsx";
import {
  keptForumDraft,
  keptWrites,
  openAccountCache,
  wipeAccountCache,
} from "../cache/account-cache.ts";
import { ThemeProvider } from "../theme.ts";

let mockIds = 0;
jest.mock("expo-crypto", () => ({
  randomUUID: () => `made-here-${++mockIds}`,
  getRandomBytes: (n: number) => new Uint8Array(n),
}));

const id = (n: number) => `0199a000-0000-7000-8001-${String(n).padStart(12, "0")}`;
const FORUM = id(1);
const [mockGET, mockPOST, mockPUT, mockPATCH, mockDELETE] = [1, 2, 3, 4, 5].map(() =>
  jest.fn(),
) as [jest.Mock, jest.Mock, jest.Mock, jest.Mock, jest.Mock];
const mockApi = {
  ...{ GET: mockGET, POST: mockPOST, PUT: mockPUT, PATCH: mockPATCH, DELETE: mockDELETE },
} as unknown as ApiClient;
let mockViewingAs: string | null = null;
jest.mock("../state/session.tsx", () => ({
  useSession: () => ({ personId: "me", viewingAs: mockViewingAs, api: mockApi }),
}));
const mockPush = jest.fn();
const mockReplace = jest.fn();
jest.mock("expo-router", () => ({
  router: {
    push: (href: string) => mockPush(href) as void,
    replace: (href: string) => mockReplace(href) as void,
  },
  useLocalSearchParams: () => ({ forumId: "0199a000-0000-7000-8001-000000000001" }),
  useFocusEffect: (run: () => () => void) => mockUseEffect(run, [run]),
  Stack: {
    Screen: ({ options }: { options: { headerRight?: () => ReactNode } }) =>
      options.headerRight?.() ?? null,
  },
  Link: () => null,
}));

/** The phone's end of the connection. */
class Socket {
  static readonly OPEN = 1;
  static all: Socket[] = [];
  readyState = 0;
  sent: Record<string, unknown>[] = [];
  onopen?: () => void;
  onclose?: () => void;
  onmessage?: (event: { data: string }) => void;
  constructor() {
    Socket.all.push(this);
  }
  send(text: string) {
    this.sent.push(JSON.parse(text) as Record<string, unknown>);
  }
  close() {
    this.readyState = 3;
  }
}
const lastSocket = () => Socket.all.at(-1)!;
/** Until nothing is asked or sent any more, and it shows; a busy machine takes longer. */
const settle = () =>
  act(async () => {
    const turn = () => new Promise((resolve) => setTimeout(resolve, 10));
    await turn();
    for (let n = 0; n < 100 && client.isFetching() + client.isMutating() > 0; n += 1) await turn();
    await turn();
  });
const event = async (type: string, values: Record<string, string> = {}) => {
  act(() =>
    lastSocket().onmessage?.({ data: JSON.stringify({ type, forumId: FORUM, ...values }) }),
  );
  await settle();
};
const connect = async () => {
  await waitFor(() => expect(lastSocket()?.onopen).toBeDefined());
  act(() => {
    lastSocket().readyState = 1;
    lastSocket().onopen!();
  });
  await waitFor(() =>
    expect(lastSocket().sent).toContainEqual({ type: "forum_chat.open", forumId: FORUM }),
  );
  await event("forum_chat.opened");
};

const kept = new Map<string, string>();
const secure = {
  get: (key: string) => Promise.resolve(kept.get(key) ?? null),
  set: (key: string, value: string) => Promise.resolve(void kept.set(key, value)),
  delete: (key: string) => Promise.resolve(void kept.delete(key)),
};
const said = jest.spyOn(Alert, "alert");
const openedUrl = jest.spyOn(Linking, "openURL");

let client: QueryClient;
let forum: SubjectForum | null;
let server: ForumChatMessage[];
let byClientId: Map<string, string>;
/** The answer to the next message is lost on the way. */
let losesAnswer: boolean;

const message = (n: number, values: Partial<ForumChatMessage> = {}): ForumChatMessage => ({
  id: id(1000 + n),
  at: new Date(Date.UTC(2026, 11, 1, 10, n)).toISOString(),
  editedAt: null,
  state: "shown",
  hiddenGround: null,
  body: `Meddelande ${n}`,
  author: { name: "Astrid Frågare", club: "Ankan IF" },
  mine: false,
  ...values,
});
type Chat = NonNullable<SubjectForum["chat"]>;
const about = (chat: Partial<Chat> | null, values: Partial<SubjectForum> = {}): SubjectForum => ({
  id: FORUM,
  kind: "subject",
  name: "Volleyboll i väst",
  description: "För oss som tränar barn.",
  activity: null,
  district: null,
  entry: "approval",
  state: "open",
  reads: true,
  stop: null,
  shutOut: null,
  rulesVersion: 2,
  rulesAccepted: true,
  member: true,
  moderates: false,
  askedToModerate: false,
  request: null,
  members: 12,
  moderators: [],
  clubs: [{ id: id(4), name: "Ankan IF" }],
  joinFrom: [],
  invitations: [],
  closedReason: null,
  chat: chat && { on: true, joined: true, unread: false, notices: false, stop: null, ...chat },
  ...values,
});
const problem = (status: number, detail?: string) =>
  new ApiError(status, (detail ? { detail } : {}) as never, undefined);
const offline = () => {
  onlineManager.setOnline(false);
  mockGET.mockRejectedValue(new TypeError("Network request failed"));
};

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
/** The chat, live. */
const open = async () => {
  const view = await show(<ForumChatScreen />);
  await screen.findByTestId("forum-chat-messages");
  await connect();
  return view;
};
const sayYes = async () => {
  const buttons = said.mock.calls.at(-1)?.[2] ?? [];
  act(() => buttons.find((b) => b.style === "destructive")?.onPress?.());
  await settle();
};
const write = async (text: string) => {
  fireEvent.changeText(screen.getByTestId("forum-chat-input"), text);
  fireEvent.press(screen.getByTestId("forum-chat-send"));
  await settle();
};
const shownIds = () =>
  (screen.getByTestId("forum-chat-messages").props as { data: { id: string }[] }).data
    .map((item) => item.id)
    .reverse();
const sentBodies = () =>
  mockPOST.mock.calls
    .filter(([path]) => String(path).endsWith("/chat/messages"))
    .map(([, init]) => (init as { body: { clientId: string; body: string } }).body);
const chatAsked = () =>
  mockGET.mock.calls
    .filter(([path]) => String(path).endsWith("/chat/messages"))
    .map(([, init]) => (init as { params: { query: object } }).params.query);
/** What would be on the phone of the chat, and of what is written there. */
const onPhone = () =>
  client
    .getQueryCache()
    .getAll()
    .filter((q) => keptOnPhone(q) && ["chat", "chatRefused"].includes(q.queryKey[1] as string))
    .map((q) => q.queryKey[1]);
const nothingLeft = () => {
  expect(onPhone()).toEqual([]);
  expect(keptForumDraft(`chat:${FORUM}`)).toBeNull();
  expect(keptWrites()).toEqual([]);
};

beforeEach(async () => {
  await wipeAccountCache("me", secure);
  await openAccountCache("me", secure);
  jest.clearAllMocks();
  AppState.currentState = "active";
  Socket.all = [];
  (globalThis as { WebSocket: unknown }).WebSocket = Socket;
  said.mockImplementation(() => undefined);
  openedUrl.mockResolvedValue(true);
  mockViewingAs = null;
  onlineManager.setOnline(true);
  forum = about({});
  server = [message(1), message(2, { author: null })];
  byClientId = new Map();
  losesAnswer = false;
  // As in the app: what is a minute old is not asked for again.
  client = new QueryClient({
    defaultOptions: {
      queries: {
        ...{ retry: false, staleTime: 60_000, gcTime: Infinity },
        networkMode: "offlineFirst",
      },
      // No timer of what waits outlives the tests.
      mutations: { gcTime: Infinity },
    },
  });
  registerOutbox(client, mockApi);
  client.setMutationDefaults(["outbox"], {
    ...client.getMutationDefaults(["outbox"]),
    retry: false,
  });
  mockGET.mockImplementation(
    (
      path: string,
      init?: { params: { query: { cursor?: string; after?: string; limit: number } } },
    ) => {
      if (path === "/api/v1/forums/{forumId}")
        return forum ? Promise.resolve({ data: forum }) : Promise.reject(problem(404));
      if (path.endsWith("/chat/messages")) {
        if (!forum?.chat?.on || !forum.chat.joined) return Promise.reject(problem(403));
        const { cursor, after, limit } = init!.params.query;
        const all = server.filter((m) => (!cursor || m.id < cursor) && (!after || m.id > after));
        const items = after ? all.slice(0, limit) : all.slice(-limit);
        const nextCursor =
          items.length === all.length ? null : (after ? items.at(-1)! : items[0]!).id;
        return Promise.resolve({ data: { items, nextCursor } });
      }
      return Promise.resolve({ data: { items: [], nextCursor: null } });
    },
  );
  mockPOST.mockImplementation((path: string, init?: { body: Record<string, string> }) => {
    if (path.endsWith("/tickets")) return Promise.resolve({ data: { url: "wss://x" } });
    if (!path.endsWith("/chat/messages")) return Promise.resolve({ data: { ok: true } });
    const { clientId, body } = init!.body as { clientId: string; body: string };
    if (!byClientId.has(clientId)) {
      const sent = message(server.length + 1, {
        ...{ body, mine: true, author: { name: "Jag Själv", club: "Ankan IF" } },
        at: new Date(Date.now() + 1).toISOString(),
      });
      byClientId.set(clientId, sent.id);
      server = [...server, sent];
    }
    if (losesAnswer) {
      losesAnswer = false;
      return Promise.reject(new TypeError("Network request failed"));
    }
    return Promise.resolve({ data: server.find((m) => m.id === byClientId.get(clientId)) });
  });
  for (const mock of [mockPUT, mockPATCH, mockDELETE]) mock.mockResolvedValue({ data: {} });
});
afterEach(() => {
  onlineManager.setOnline(true);
  cleanup();
  client.clear();
});

describe("the way there", () => {
  it("is on the forum's screen, says that something is new, and has the messages ready", async () => {
    forum = about({ unread: true });
    await show(<SubjectForumScreen />);
    expect(screen.getByLabelText("Chatten för medlemmarna. Något nytt")).toBeTruthy();
    fireEvent.press(screen.getByTestId("forum-chat-row"));
    expect(mockPush).toHaveBeenLastCalledWith(`/forums/${FORUM}/chat`);
    expect(onPhone()).toEqual(["chat"]);
  });

  it("asks for no messages before one has joined, and is not there without a chat", async () => {
    forum = about({ joined: false, stop: "not_in_chat" });
    const { unmount } = await show(<SubjectForumScreen />);
    expect(await screen.findByLabelText(/Gå med för att läsa och skriva$/)).toBeTruthy();
    expect(chatAsked()).toEqual([]);
    unmount();
    client.clear();
    forum = about({ on: false, joined: false, stop: "chat_off" });
    await show(<SubjectForumScreen />);
    expect(screen.queryByTestId("forum-chat-row")).toBeNull();
    expect(screen.queryByTestId("forum-chat-turn")).toBeNull();
  });

  it("is turned on and off on the web, by those who moderate, and not in an open forum", async () => {
    const off = { on: false, joined: false, stop: "chat_off" } as const;
    forum = about(off, { moderates: true });
    const { unmount } = await show(<SubjectForumScreen />);
    fireEvent.press(screen.getByTestId("forum-chat-turn"));
    expect(openedUrl).toHaveBeenLastCalledWith(
      expect.stringContaining(`/forums/${FORUM}/moderate`),
    );
    unmount();
    client.clear();
    forum = about(off, { moderates: true, entry: "open" });
    await show(<SubjectForumScreen />);
    expect(screen.queryByTestId("forum-chat-turn")).toBeNull();
  });
});

describe("joining", () => {
  it("comes after what one should know, and opens the messages", async () => {
    forum = about({ joined: false, stop: "not_in_chat" });
    await show(<ForumChatScreen />);
    for (const text of [
      /som har gått med i chatten läser den/,
      /ditt namn och din förening/,
      /Ingen får veta att du går med/,
      /efter 12 månader/,
      /bara det som är rapporterat/,
    ])
      expect(screen.getByText(text)).toBeTruthy();
    // Not how many are in the forum either: it would be taken for the chat.
    expect(screen.queryByText(/\d+ medlem/)).toBeNull();
    fireEvent.press(screen.getByTestId("forum-chat-join"));
    forum = about({});
    await settle();
    expect(mockPUT).toHaveBeenCalledWith("/api/v1/forums/{forumId}/chat/membership", {
      params: { path: { forumId: FORUM } },
    });
    expect(await screen.findByText("Meddelande 1")).toBeTruthy();
    expect(screen.queryByTestId("forum-chat-closed")).toBeNull();
  });

  it("needs a connection", async () => {
    forum = about({ joined: false, stop: "not_in_chat" });
    await show(<ForumChatScreen />);
    act(() => onlineManager.setOnline(false));
    fireEvent.press(screen.getByTestId("forum-chat-join"));
    expect(mockPUT).not.toHaveBeenCalled();
  });

  it.each([
    ["protected", { joined: false, stop: "protected" } as const, /^Du har skyddad identitet/],
    ["chat_off", { on: false, joined: false, stop: "chat_off" } as const, /^Chatten är inte på/],
    ["not a member", null, /^Du behöver vara med i forumet/],
  ])("is not offered: %s", async (_why, chat, text) => {
    forum = about(chat);
    await show(<ForumChatScreen />);
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByTestId("forum-chat-join")).toBeNull();
    expect(chatAsked()).toEqual([]);
  });

  it("is not for a child", async () => {
    mockViewingAs = "child";
    await show(<ForumChatScreen />);
    expect(mockGET).not.toHaveBeenCalled();
  });
});

describe("reading", () => {
  it("has the newest last, names a name and a club, and none for whom there is none", async () => {
    server.push(
      message(3, { state: "deleted", body: null, author: null }),
      message(4, { state: "hidden", hiddenGround: "spam", body: null }),
      message(5, { state: "muted", body: null, author: null }),
    );
    await open();
    expect(shownIds()).toEqual(server.map((m) => m.id));
    expect(screen.getByText("Astrid Frågare, Ankan IF")).toBeTruthy();
    expect(screen.getByText("Någon i en förening här")).toBeTruthy();
    expect(screen.getByText("Ett borttaget meddelande")).toBeTruthy();
    expect(screen.getByText(/har dolt meddelandet. Skäl: Reklam/)).toBeTruthy();
    expect(screen.getByText(/^Du har dolt den som skrev/)).toBeTruthy();
  });

  it("marks as read, once, and the forum has nothing new", async () => {
    forum = about({ unread: true });
    await open();
    const reads = mockPUT.mock.calls.filter(([path]) => String(path).endsWith("/chat/read"));
    expect(reads).toEqual([
      [
        "/api/v1/forums/{forumId}/chat/read",
        { params: { path: { forumId: FORUM } }, body: { messageId: id(1002) } },
      ],
    ]);
    expect(client.getQueryData(["forum", "subject", "me", FORUM])).toMatchObject({
      chat: { unread: false },
    });
  });

  it("goes backwards a page at a time", async () => {
    server = Array.from({ length: 120 }, (_, n) => message(n + 1));
    await open();
    expect(shownIds()).toHaveLength(50);
    fireEvent(screen.getByTestId("forum-chat-messages"), "endReached");
    await settle();
    expect(shownIds()).toEqual(server.slice(20).map((m) => m.id));
    fireEvent(screen.getByTestId("forum-chat-messages"), "endReached");
    await settle();
    expect(shownIds()).toHaveLength(120);
    // There is nothing before the first.
    const asked = chatAsked().length;
    fireEvent(screen.getByTestId("forum-chat-messages"), "endReached");
    expect(chatAsked()).toHaveLength(asked);
  });
});

describe("live", () => {
  it("a new message shows, and one that is changed or taken back", async () => {
    await open();
    server = [...server, message(3)];
    await event("forum_chat.message.created", { messageId: id(1003) });
    expect(screen.getByText("Meddelande 3")).toBeTruthy();
    server = server.map((m) => (m.id === id(1002) ? { ...m, body: "Ändrat" } : m));
    await event("forum_chat.message.updated", { messageId: id(1002) });
    expect(chatAsked().at(-1)).toEqual({ after: id(1001), limit: 1 });
    expect(screen.getByText("Ändrat")).toBeTruthy();
    server = server.map((m) =>
      m.id === id(1001) ? { ...m, state: "deleted" as const, body: null, author: null } : m,
    );
    await event("forum_chat.message.updated", { messageId: id(1001) });
    expect(screen.queryByText("Meddelande 1")).toBeNull();
    expect(shownIds()).toEqual([1001, 1002, 1003].map((n) => id(n)));
  });

  it("one that was written before another but came after it is in its place", async () => {
    server = [message(1), message(3)];
    await open();
    server = [message(1), message(2), message(3)];
    await event("forum_chat.message.created", { messageId: id(1002) });
    expect(shownIds()).toEqual([1001, 1002, 1003].map((n) => id(n)));
  });

  it("asks for what came while the connection was away", async () => {
    server = Array.from({ length: 60 }, (_, n) => message(n + 1));
    await open();
    jest.useFakeTimers({ doNotFake: ["performance"] });
    act(() => lastSocket().onclose!());
    expect(screen.getByTestId("forum-chat-offline")).toBeTruthy();
    server = [...server.slice(0, -1), message(60, { body: "Ändrat" }), message(61)];
    const before = Socket.all.length;
    await act(() => jest.advanceTimersByTimeAsync(2100));
    jest.useRealTimers();
    expect(Socket.all.length).toBe(before + 1);
    await connect();
    expect(chatAsked().at(-1)).toMatchObject({ after: id(1011) });
    expect(screen.getByText("Meddelande 61")).toBeTruthy();
    expect(screen.getByText("Ändrat")).toBeTruthy();
    expect(shownIds()).toEqual(server.slice(10).map((m) => m.id));
  });

  it("has no gap when much was written meanwhile", async () => {
    await open();
    server = Array.from({ length: 300 }, (_, n) => message(n + 1));
    await event("forum_chat.message.created", { messageId: id(1300) });
    expect(shownIds()).toEqual(server.slice(-shownIds().length).map((m) => m.id));
    expect(shownIds().length).toBeLessThan(server.length);
  });

  it("listens only while the app is in front", async () => {
    // A mock already, in every test of the app.
    const listen = jest.spyOn(AppState, "addEventListener");
    await open();
    const socket = lastSocket();
    act(() => {
      for (const [, tell] of listen.mock.calls) tell("background");
    });
    expect(screen.getByTestId("forum-chat-offline")).toBeTruthy();
    expect(socket.readyState).toBe(3);
  });

  it("closes when the server says so: says it, and nothing is left", async () => {
    await open();
    fireEvent.changeText(screen.getByTestId("forum-chat-input"), "Halvt");
    expect(onPhone()).toEqual(["chat"]);
    forum = about({ on: false, joined: false, stop: "chat_off" });
    await event("forum_chat.closed");
    expect(screen.getByTestId("forum-chat-closed")).toBeTruthy();
    expect(screen.getByText(/^Chatten är inte på/)).toBeTruthy();
    expect(screen.queryByText("Meddelande 1")).toBeNull();
    nothingLeft();
  });

  it("the same when one is no longer in the forum", async () => {
    await open();
    forum = null;
    await event("forum_chat.closed");
    expect(screen.getByTestId("forum-chat-closed")).toBeTruthy();
    fireEvent.press(screen.getByTestId("forum-chat-to-forum"));
    expect(mockReplace).toHaveBeenLastCalledWith("/forums");
    nothingLeft();
  });
});

describe("writing", () => {
  it("sends once, and shows it", async () => {
    await open();
    await write("  Hej alla  ");
    expect(sentBodies()).toEqual([{ clientId: expect.any(String) as string, body: "Hej alla" }]);
    expect(screen.getAllByText("Hej alla")).toHaveLength(1);
    expect(screen.queryByTestId(/^forum-chat-waiting-/)).toBeNull();
    expect(screen.getByTestId("forum-chat-input").props).toMatchObject({ value: "" });
    expect(keptWrites()).toEqual([]);
  });

  it("without coverage: what was read is there, what is written waits and is sent in order", async () => {
    const { unmount } = await open();
    unmount();
    offline();
    await show(<ForumChatScreen />);
    expect(screen.getByText("Meddelande 1")).toBeTruthy();
    await write("Först");
    await write("Sedan");
    expect(sentBodies()).toEqual([]);
    expect(screen.getAllByText("Skickas när du är online igen.")).toHaveLength(2);
    expect(keptWrites()).toHaveLength(2);
    const waiting = shownIds().slice(-2);
    act(() => onlineManager.setOnline(true));
    await waitFor(() => expect(sentBodies()).toHaveLength(2));
    await settle();
    expect(sentBodies()).toEqual([
      { clientId: waiting[0], body: "Först" },
      { clientId: waiting[1], body: "Sedan" },
    ]);
    expect(shownIds()).toEqual(server.map((m) => m.id));
    expect(keptWrites()).toEqual([]);
  });

  it("keeps the words that did not arrive, and sends them again under the same ID", async () => {
    await open();
    losesAnswer = true;
    await write("Hej");
    fireEvent.press(await screen.findByTestId("forum-chat-resend"));
    await settle();
    const [first, second] = sentBodies();
    expect(second).toEqual(first);
    expect(server).toHaveLength(3);
    expect(screen.queryByTestId("forum-chat-resend")).toBeNull();
    expect(screen.getAllByText("Hej")).toHaveLength(1);
    expect(client.getQueryData(["outbox", "failures"])).toEqual([]);
  });

  it("says why, and lets one throw them away", async () => {
    await open();
    mockPOST.mockRejectedValueOnce(problem(409, "forum_daily_limit"));
    await write("Hej");
    expect(screen.getByText(/kom inte fram. Det blev mycket på en dag/)).toBeTruthy();
    fireEvent.press(screen.getByTestId("forum-chat-drop"));
    await settle();
    expect(screen.queryByText("Hej")).toBeNull();
  });

  it("asks for the rules first, and accepts them with the first message", async () => {
    forum = about({}, { rulesAccepted: false });
    await open();
    expect(screen.queryByTestId("forum-chat-input")).toBeNull();
    fireEvent.press(screen.getByTestId("forum-chat-rules-open"));
    fireEvent(screen.getByTestId("forum-accept-rules"), "valueChange", true);
    fireEvent.press(screen.getByTestId("forum-chat-write"));
    forum = about({});
    await write("Hej");
    expect(sentBodies()[0]).toMatchObject({ body: "Hej", acceptRules: 2 });
    await write("Igen");
    expect(sentBodies()[1]).not.toHaveProperty("acceptRules");
  });

  it.each([
    ["shut_out", /^Du kan läsa men inte skriva/],
    ["no_club", /^Du behöver vara med i en förening/],
    ["closed", /^Det går inte att skriva just nu/],
  ] as const)("is not offered: %s", async (stop, text) => {
    forum = about({ stop }, { stop });
    await open();
    expect(screen.getByText("Meddelande 1")).toBeTruthy();
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByTestId("forum-chat-input")).toBeNull();
  });
});

describe("a message", () => {
  const press = (n: number) => fireEvent.press(screen.getByTestId(`forum-chat-message-${id(n)}`));

  it("of one's own is changed and taken back", async () => {
    server.push(message(3, { mine: true }));
    await open();
    press(1003);
    expect(screen.queryByTestId("forum-chat-report")).toBeNull();
    fireEvent.press(screen.getByTestId("forum-chat-change"));
    server = server.map((m) => (m.mine ? { ...m, body: "Bättre" } : m));
    await write("Bättre");
    expect(mockPATCH).toHaveBeenCalledWith("/api/v1/forum-posts/{postId}", {
      params: { path: { postId: id(1003) } },
      body: { body: "Bättre", pictures: [] },
    });
    expect(screen.getByText("Bättre")).toBeTruthy();
    expect(sentBodies()).toEqual([]);
    press(1003);
    fireEvent.press(screen.getByTestId("forum-chat-remove"));
    expect(mockDELETE).not.toHaveBeenCalled();
    server = server.map((m) =>
      m.mine ? { ...m, state: "deleted" as const, body: null, author: null } : m,
    );
    await sayYes();
    expect(mockDELETE).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Bättre")).toBeNull();
  });

  it("of somebody else's is reported with one tap, and its author hidden", async () => {
    await open();
    press(1001);
    expect(screen.queryByTestId("forum-chat-change")).toBeNull();
    fireEvent.press(screen.getByTestId("forum-chat-report-person"));
    await settle();
    expect(mockPOST).toHaveBeenCalledWith("/api/v1/forum-posts/{postId}/reports", {
      params: { path: { postId: id(1001) } },
      body: { ground: "person", body: null },
    });
    press(1001);
    server = server.map((m) =>
      m.id === id(1001) ? { ...m, state: "muted" as const, body: null, author: null } : m,
    );
    fireEvent.press(screen.getByTestId("forum-chat-hide-author"));
    await settle();
    expect(screen.queryByText("Meddelande 1")).toBeNull();
  });
});

describe("one's place in it", () => {
  const openAbout = async () => {
    await open();
    fireEvent.press(screen.getByTestId("forum-chat-about"));
  };

  it("has notices off from the start", async () => {
    await openAbout();
    const notices = () => screen.getByTestId("forum-chat-notices");
    expect(notices().props).toMatchObject({ value: false });
    forum = about({ notices: true });
    fireEvent(notices(), "valueChange", true);
    await settle();
    expect(mockPUT).toHaveBeenLastCalledWith("/api/v1/forums/{forumId}/chat/notices", {
      params: { path: { forumId: FORUM } },
      body: { on: true },
    });
    expect(notices().props).toMatchObject({ value: true });
  });

  it("is left after a question: nothing is on the phone, and it is not called closed", async () => {
    await open();
    fireEvent.changeText(screen.getByTestId("forum-chat-input"), "Halvt");
    fireEvent.press(screen.getByTestId("forum-chat-about"));
    fireEvent.press(screen.getByTestId("forum-chat-leave"));
    expect(mockDELETE).not.toHaveBeenCalled();
    expect(onPhone()).toEqual(["chat"]);
    forum = about({ joined: false, stop: "not_in_chat" });
    await sayYes();
    expect(mockDELETE).toHaveBeenCalledWith("/api/v1/forums/{forumId}/chat/membership", {
      params: { path: { forumId: FORUM } },
    });
    expect(screen.getByTestId("forum-chat-join")).toBeTruthy();
    expect(screen.queryByTestId("forum-chat-closed")).toBeNull();
    nothingLeft();
  });

  it("goes with the forum, and with what waits to be sent", async () => {
    const { unmount } = await open();
    unmount();
    offline();
    const chat = await show(<ForumChatScreen />);
    await write("Väntar");
    expect(keptWrites()).toHaveLength(1);
    chat.unmount();
    // Taken away meanwhile: the forum is the first to know.
    mockGET.mockRejectedValue(problem(404));
    await show(<SubjectForumScreen />);
    await act(async () => {
      await client.refetchQueries({ queryKey: ["forum", "subject"], type: "all" });
    });
    nothingLeft();
    act(() => onlineManager.setOnline(true));
    await settle();
    expect(sentBodies()).toEqual([]);
  });

  it("goes when one signs out", async () => {
    await open();
    fireEvent.changeText(screen.getByTestId("forum-chat-input"), "Halvt");
    act(() => onlineManager.setOnline(false));
    await write("Väntar");
    expect(keptWrites()).toHaveLength(1);
    await wipeAccountCache("me", secure);
    await openAccountCache("me", secure);
    expect(keptWrites()).toEqual([]);
    expect(keptForumDraft(`chat:${FORUM}`)).toBeNull();
  });
});
