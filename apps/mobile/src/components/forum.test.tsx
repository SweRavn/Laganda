// SPDX-License-Identifier: AGPL-3.0-only
// The forum in the app (P3.42 part B): who finds it, reading and voting,
// asking after looking at what is there already, and a draft that stays on the
// phone and arrives once however many times it is sent.
import { type ApiClient, ApiError } from "@laganda/api-client";
import { type Catalogue, withFallback } from "@laganda/i18n";
import { type Forum, FORUM_RULES_VERSION, type ForumPost, type ForumThread } from "@laganda/shared";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { Alert, Linking } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import type { ForumDraft } from "../api/forum.ts";
import ForumThreadScreen from "../app/(app)/forum/[threadId].tsx";
import ForumScreen from "../app/(app)/forum/index.tsx";
import NewForumThreadScreen from "../app/(app)/forum/new.tsx";
import HelpAndSupportScreen from "../app/(app)/support.tsx";
import { keptForumDraft, openAccountCache, wipeAccountCache } from "../cache/account-cache.ts";
import { appRoute } from "../state/push.ts";
import { ThemeProvider } from "../theme.ts";

const THREAD = "0199a000-0000-7000-8001-000000000001";
const ANSWER = "0199a000-0000-7000-8001-000000000002";
const FORUM = "0199a000-0000-7000-8001-000000000003";
const CLUB = "0199a000-0000-7000-8001-000000000004";
const [mockGET, mockPOST, mockPUT, mockPATCH, mockDELETE] = [1, 2, 3, 4, 5].map(() => jest.fn());
const mockApi = {
  GET: mockGET,
  POST: mockPOST,
  PUT: mockPUT,
  PATCH: mockPATCH,
  DELETE: mockDELETE,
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
    back: jest.fn(),
  },
  useLocalSearchParams: () => ({ threadId: "0199a000-0000-7000-8001-000000000001" }),
  Stack: { Screen: () => null },
  Link: () => null,
}));

let mockIds = 0;
jest.mock("expo-crypto", () => ({
  randomUUID: () => `id-${(mockIds += 1)}`,
  getRandomBytes: (size: number) => new Uint8Array(size),
}));

const post = (values: Partial<ForumPost>): ForumPost => ({
  id: ANSWER,
  at: "2026-12-01T10:00:00.000Z",
  editedAt: null,
  state: "shown",
  hiddenGround: null,
  body: "Välj ”den här och alla senare”.",
  pictures: [],
  author: { name: "Bo Hjälpare", club: "Bävern IF" },
  official: false,
  mine: false,
  ...values,
});
const kept = new Map<string, string>();
const secure = {
  get: (key: string) => Promise.resolve(kept.get(key) ?? null),
  set: (key: string, value: string) => Promise.resolve(void kept.set(key, value)),
  delete: (key: string) => Promise.resolve(void kept.delete(key)),
};

let client: QueryClient;
let forum: Forum;
let thread: ForumThread;
let me: { forum?: boolean };
const said = jest.spyOn(Alert, "alert");
const opened = jest.spyOn(Linking, "openURL");

/** The rule about children comes with version 2 of the rules. */
const all = withFallback("sv");
const forumTexts = all["forum"] as Catalogue;
const messages = {
  ...all,
  forum: {
    ...forumTexts,
    rules: { children: "Om barn.", ...(forumTexts["rules"] as Catalogue) },
  },
};

const show = async (page: ReactNode) => {
  const view = render(
    <QueryClientProvider client={client}>
      <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={messages as never}>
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
  await act(async () => {
    await Promise.resolve();
  });
  return view;
};
const writeIn = async (field: string, text: string) =>
  fireEvent.changeText(await screen.findByTestId(`field-${field}`), text);

beforeEach(async () => {
  await wipeAccountCache("me", secure);
  await openAccountCache("me", secure);
  jest.clearAllMocks();
  said.mockImplementation(() => undefined);
  opened.mockResolvedValue(true);
  mockViewingAs = null;
  onlineManager.setOnline(true);
  me = { forum: true };
  forum = {
    id: FORUM,
    kind: "product",
    stop: null,
    shutOut: null,
    rulesVersion: 1,
    rulesAccepted: true,
    clubs: [{ id: CLUB, name: "Ankan IF" }],
  };
  thread = {
    id: THREAD,
    kind: "question",
    title: "Hur byter man säsong?",
    author: { name: "Astrid Frågare", club: "Ankan IF" },
    official: false,
    mine: true,
    replies: 1,
    votes: 0,
    helped: false,
    createdAt: "2026-12-01T09:00:00.000Z",
    lastPostAt: "2026-12-01T10:00:00.000Z",
    forumId: FORUM,
    voted: false,
    opening: post({ id: THREAD, body: "Vi börjar i augusti.", mine: true, author: null }),
    helpedPost: null,
    posts: [post({})],
    nextCursor: null,
  };
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  mockGET!.mockImplementation((path: string) =>
    Promise.resolve({
      data: path.endsWith("/me/forums")
        ? { items: me.forum ? [forum] : [] }
        : path.endsWith("/{threadId}")
          ? thread
          : path.endsWith("/threads") || path.endsWith("/search")
            ? { items: [thread], nextCursor: null }
            : path.endsWith("/me")
              ? me
              : { clubs: [], wards: [], features: [], items: [] },
    }),
  );
  mockPOST!.mockResolvedValue({ data: { id: THREAD, threadId: THREAD } });
  for (const mock of [mockPUT, mockPATCH, mockDELETE]) mock!.mockResolvedValue({ data: {} });
});
afterEach(() => {
  onlineManager.setOnline(true);
  client.clear();
});

describe("the way to the forum", () => {
  it("is under help and support, for whom there is one", async () => {
    await show(<HelpAndSupportScreen />);
    fireEvent.press(await screen.findByTestId("support-forum"));
    expect(mockPush).toHaveBeenLastCalledWith("/forum");
  });

  it("is not there without one, nor while looking as a child", async () => {
    me = {};
    const { unmount } = await show(<HelpAndSupportScreen />);
    expect(await screen.findByTestId("support-help")).toBeTruthy();
    expect(screen.queryByTestId("support-forum")).toBeNull();
    unmount();
    me = { forum: true };
    mockViewingAs = "child";
    client.clear();
    await show(<HelpAndSupportScreen />);
    expect(await screen.findByTestId("support-help")).toBeTruthy();
    expect(screen.queryByTestId("support-forum")).toBeNull();
  });

  it("goes from a notice to the question, and to the web for a decision", () => {
    expect(appRoute(`/forum/${THREAD}`)).toBe(`/forum/${THREAD}`);
    expect(appRoute("/forum/mine")).toBe("/notifications");
  });
});

describe("reading", () => {
  it("lists threads, and searches when asked to", async () => {
    await show(<ForumScreen />);
    fireEvent.press(await screen.findByTestId(`forum-thread-${THREAD}`));
    expect(mockPush).toHaveBeenLastCalledWith(`/forum/${THREAD}`);
    const searches = () =>
      mockGET!.mock.calls.filter(([path]) => String(path).endsWith("/search")).length;
    await writeIn("search", "säsong");
    expect(searches()).toBe(0);
    fireEvent.press(screen.getByTestId("forum-search"));
    expect(await screen.findByText("1 träff på ”säsong”")).toBeTruthy();
    expect(searches()).toBe(1);
  });

  it("shows a name and a club, marks what helped, and reports with one tap", async () => {
    await show(<ForumThreadScreen />);
    expect(await screen.findByText(/^Bo Hjälpare, Bävern IF · /)).toBeTruthy();
    fireEvent.press(await screen.findByTestId(`forum-helped-${ANSWER}`));
    await waitFor(() =>
      expect(mockPUT).toHaveBeenCalledWith("/api/v1/forum-threads/{threadId}/helped", {
        params: { path: { threadId: THREAD } },
        body: { postId: ANSWER },
      }),
    );
    fireEvent.press(await screen.findByTestId(`forum-more-${ANSWER}`));
    fireEvent.press(await screen.findByTestId("forum-report-child"));
    await waitFor(() =>
      expect(mockPOST).toHaveBeenCalledWith("/api/v1/forum-posts/{postId}/reports", {
        params: { path: { postId: ANSWER } },
        body: { ground: "child", body: null },
      }),
    );
    await waitFor(() => expect(said).toHaveBeenCalled());
  });

  it("votes for a wish: the number changes at the tap", async () => {
    thread = { ...thread, kind: "wish", mine: false, votes: 4 };
    mockPUT!.mockReturnValue(new Promise(() => undefined));
    await show(<ForumThreadScreen />);
    expect(await screen.findByText("4 röster")).toBeTruthy();
    fireEvent.press(await screen.findByTestId("forum-vote"));
    expect(await screen.findByText("5 röster")).toBeTruthy();
    expect(await screen.findByText("Ta tillbaka din röst")).toBeTruthy();
  });

  it("is read only with a protected identity", async () => {
    forum = { ...forum, stop: "protected" };
    thread = { ...thread, kind: "wish", mine: false, votes: 4 };
    await show(<ForumThreadScreen />);
    expect(await screen.findByTestId("forum-stopped")).toBeTruthy();
    expect(screen.queryByTestId("forum-vote")).toBeNull();
    expect(screen.queryByTestId("field-body")).toBeNull();
  });
});

describe("writing", () => {
  it("shows what is there already, then the rules, before a question is sent", async () => {
    forum = { ...forum, rulesAccepted: false };
    await show(<NewForumThreadScreen />);
    await writeIn("title", "Hur byter man säsong?");
    fireEvent.press(await screen.findByTestId("forum-next"));
    expect(await screen.findByTestId("forum-alike-threads")).toBeTruthy();
    await writeIn("body", "Vi börjar i augusti.");
    fireEvent.press(await screen.findByTestId("forum-send"));
    expect(mockPOST).not.toHaveBeenCalled();
    fireEvent(await screen.findByTestId("forum-accept-rules"), "valueChange", true);
    fireEvent.press(await screen.findByTestId("forum-send"));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(`/forum/${THREAD}`));
    expect(mockPOST).toHaveBeenCalledWith("/api/v1/forums/{forumId}/threads", {
      params: { path: { forumId: FORUM } },
      body: {
        clientId: expect.any(String) as string,
        clubId: CLUB,
        kind: "question",
        title: "Hur byter man säsong?",
        body: "Vi börjar i augusti.",
        pictures: [],
        acceptRules: FORUM_RULES_VERSION,
      },
    });
    expect(keptForumDraft("new")).toBeNull();
  });

  it("keeps the draft when the app is closed, and sends the same post again", async () => {
    mockPOST!.mockRejectedValueOnce(new TypeError("Network request failed"));
    const { unmount } = await show(<ForumThreadScreen />);
    await writeIn("body", "Under Inställningar.");
    fireEvent.press(await screen.findByTestId("forum-send"));
    expect(await screen.findByTestId("form-error")).toBeTruthy();
    const draft = keptForumDraft(THREAD) as ForumDraft;
    expect(draft.body).toBe("Under Inställningar.");
    unmount();

    // The first may have arrived: what has been changed since is changed there.
    await show(<ForumThreadScreen />);
    await writeIn("body", "Under Inställningar, längst ned.");
    fireEvent.press(await screen.findByTestId("forum-send"));
    await waitFor(() => expect(keptForumDraft(THREAD)).toBeNull());
    const ids = mockPOST!.mock.calls.map(
      ([, options]) => (options as { body: { clientId: string } }).body.clientId,
    );
    expect(ids).toEqual([draft.clientId, draft.clientId]);
    expect(mockPATCH).toHaveBeenCalledWith("/api/v1/forum-posts/{postId}", {
      params: { path: { postId: THREAD } },
      body: { body: "Under Inställningar, längst ned.", pictures: [] },
    });
  });

  it("says why a post was refused, and has the text left", async () => {
    mockPOST!.mockRejectedValue(
      new ApiError(429, { detail: "forum_daily_limit" } as never, undefined),
    );
    await show(<ForumThreadScreen />);
    await writeIn("body", "Under Inställningar.");
    fireEvent.press(await screen.findByTestId("forum-send"));
    expect(await screen.findByTestId("form-error")).toBeTruthy();
    expect(keptForumDraft(THREAD)).toMatchObject({ body: "Under Inställningar.", tried: null });
  });

  it("sends nothing without a connection, and says so", async () => {
    onlineManager.setOnline(false);
    await show(<ForumThreadScreen />);
    // Nothing is known yet without coverage: what was read before is shown.
    client.setQueryData(["forum", "own", "me"], { items: [forum] });
    client.setQueryData(["forum", "thread", "me", THREAD], {
      pages: [thread],
      pageParams: [null],
    });
    await writeIn("body", "Under Inställningar.");
    fireEvent.press(await screen.findByTestId("forum-send"));
    expect(mockPOST).not.toHaveBeenCalled();
    expect(keptForumDraft(THREAD)).toMatchObject({ body: "Under Inställningar." });
  });
});
