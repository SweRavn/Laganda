// SPDX-License-Identifier: AGPL-3.0-only
// Forums on any subject in the app (P3.42 part C1): the list, the three ways
// in, writing after rules of their own, what is read without coverage, and
// that nothing is left on the phone of a forum one is no longer in.
import { type ApiClient, ApiError } from "@laganda/api-client";
import { type Catalogue, withFallback } from "@laganda/i18n";
import type { ForumList, ForumSummary, ForumThread, SubjectForum } from "@laganda/shared";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { Alert, Linking } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import { keptOnPhone } from "../api/query-client.ts";
import ForumThreadScreen from "../app/(app)/forum/[threadId].tsx";
import SubjectForumScreen from "../app/(app)/forums/[forumId]/index.tsx";
import NewSubjectThreadScreen from "../app/(app)/forums/[forumId]/new.tsx";
import ForumsScreen from "../app/(app)/forums/index.tsx";
import HelpAndSupportScreen from "../app/(app)/support.tsx";
import {
  keepForumDraft,
  keptForumDraft,
  openAccountCache,
  wipeAccountCache,
} from "../cache/account-cache.ts";
import { ThemeProvider } from "../theme.ts";

const id = (n: number) => `0199a000-0000-7000-8001-${String(n).padStart(12, "0")}`;
const [FORUM, THREAD, PRODUCT, CLUB, OTHER_CLUB, INVITATION] = [1, 2, 3, 4, 5, 6].map(id) as [
  string,
  string,
  string,
  string,
  string,
  string,
];
const [mockGET, mockPOST, mockPUT, mockDELETE] = [1, 2, 3, 4].map(() => jest.fn());
const mockApi = {
  GET: mockGET,
  POST: mockPOST,
  PUT: mockPUT,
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
  useLocalSearchParams: () => ({
    forumId: "0199a000-0000-7000-8001-000000000001",
    threadId: "0199a000-0000-7000-8001-000000000002",
  }),
  Stack: { Screen: () => null },
  Link: () => null,
}));

const kept = new Map<string, string>();
const secure = {
  get: (key: string) => Promise.resolve(kept.get(key) ?? null),
  set: (key: string, value: string) => Promise.resolve(void kept.set(key, value)),
  delete: (key: string) => Promise.resolve(void kept.delete(key)),
};
const said = jest.spyOn(Alert, "alert");
const opened = jest.spyOn(Linking, "openURL");

let client: QueryClient;
/** Null: 404. */
let list: ForumList | null;
let forum: SubjectForum | null;
let thread: ForumThread | null;
let messages: Catalogue;

const summary = (values: Partial<ForumSummary>): ForumSummary => ({
  id: FORUM,
  name: "Volleyboll i väst",
  description: "För oss som tränar barn.",
  activity: null,
  district: "Västsverige",
  entry: "open",
  place: "own",
  member: true,
  moderates: false,
  askedToModerate: false,
  requested: false,
  waiting: false,
  closed: false,
  ...values,
});
const about = (values: Partial<SubjectForum>): SubjectForum => ({
  id: FORUM,
  kind: "subject",
  name: "Volleyboll i väst",
  description: "För oss som tränar barn.",
  activity: null,
  district: "Västsverige",
  entry: "open",
  state: "open",
  reads: true,
  stop: null,
  shutOut: null,
  rulesVersion: 1,
  rulesAccepted: true,
  member: true,
  moderates: false,
  askedToModerate: false,
  request: null,
  members: 12,
  moderators: [{ name: "Bo Ledare", club: "Bävern IF" }],
  clubs: [{ id: CLUB, name: "Ankan IF" }],
  joinFrom: [],
  invitations: [],
  closedReason: null,
  ...values,
});
/** As somebody outside sees it. */
const outside = (values: Partial<SubjectForum>) =>
  about({
    member: false,
    members: null,
    clubs: [],
    stop: "not_member",
    joinFrom: [{ id: CLUB, name: "Ankan IF" }],
    ...values,
  });
const none = () => Promise.reject(new ApiError(404, { detail: "not_found" } as never, undefined));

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
/** Presses the last alert's destructive button: yes. */
const sayYes = async () => {
  const buttons = said.mock.calls.at(-1)?.[2] ?? [];
  await act(async () => {
    buttons.find((b) => b.style === "destructive")?.onPress?.();
    await Promise.resolve();
  });
};
const asks = (path: string) => mockGET!.mock.calls.filter(([p]) => p === path).length;
/** What would be written to the phone of the forums on other subjects. */
const onPhone = () =>
  client
    .getQueryCache()
    .findAll({ queryKey: ["forum"] })
    .filter((q) => keptOnPhone(q) && JSON.stringify([q.queryKey, q.state.data]).includes(FORUM))
    .map((q) => q.queryKey[1]);

beforeEach(async () => {
  await wipeAccountCache("me", secure);
  await openAccountCache("me", secure);
  jest.clearAllMocks();
  said.mockImplementation(() => undefined);
  opened.mockResolvedValue(true);
  mockViewingAs = null;
  onlineManager.setOnline(true);
  messages = withFallback("sv");
  list = { items: [summary({})], nextCursor: null, startFrom: [] };
  forum = about({});
  const at = "2026-12-01T10:00:00.000Z";
  thread = {
    id: THREAD,
    kind: "conversation",
    title: "Cup i mars",
    author: { name: "Astrid Frågare", club: "Ankan IF" },
    official: false,
    mine: false,
    replies: 0,
    votes: 0,
    helped: false,
    createdAt: at,
    lastPostAt: at,
    forumId: FORUM,
    voted: false,
    opening: {
      id: THREAD,
      at,
      editedAt: null,
      state: "shown",
      hiddenGround: null,
      body: "Vilka vill vara med?",
      pictures: [],
      author: { name: "Astrid Frågare", club: "Ankan IF" },
      official: false,
      mine: false,
    },
    helpedPost: null,
    posts: [],
    nextCursor: null,
  };
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 60_000, gcTime: Infinity } },
  });
  mockGET!.mockImplementation((path: string) => {
    const answer = (value: unknown) => (value ? Promise.resolve({ data: value }) : none());
    if (path === "/api/v1/forums") return answer(list);
    if (path === "/api/v1/forums/{forumId}") return answer(forum);
    if (path === "/api/v1/forum-threads/{threadId}") return answer(thread);
    if (path === "/api/v1/forums/{forumId}/threads" || path.endsWith("/search"))
      return answer(thread && forum?.reads ? { items: [thread], nextCursor: null } : null);
    if (path === "/api/v1/me/forums")
      return answer({
        items: [
          {
            id: PRODUCT,
            kind: "product",
            stop: null,
            shutOut: null,
            rulesVersion: 1,
            rulesAccepted: true,
            clubs: [{ id: CLUB, name: "Ankan IF" }],
          },
        ],
      });
    return answer({ clubs: [], wards: [], features: [], items: [] });
  });
  mockPUT!.mockResolvedValue({ data: { result: "member" } });
  mockPOST!.mockResolvedValue({ data: { id: THREAD, threadId: THREAD } });
  mockDELETE!.mockResolvedValue({ data: { ok: true } });
});
afterEach(() => {
  onlineManager.setOnline(true);
  client.clear();
});

describe("the way to the forums", () => {
  it("is beside the forum about the product, for whom there are any", async () => {
    await show(<HelpAndSupportScreen />);
    fireEvent.press(await screen.findByTestId("support-forums"));
    expect(mockPush).toHaveBeenLastCalledWith("/forums");
    expect(screen.getByTestId("support-forum")).toBeTruthy();
  });

  it("is not there when the server knows of none, nor while looking as a child", async () => {
    list = null;
    const { unmount } = await show(<HelpAndSupportScreen />);
    expect(await screen.findByTestId("support-forum")).toBeTruthy();
    expect(screen.queryByTestId("support-forums")).toBeNull();
    unmount();
    list = { items: [], nextCursor: null, startFrom: [] };
    client.clear();
    mockViewingAs = "child";
    await show(<HelpAndSupportScreen />);
    expect(await screen.findByTestId("support-help")).toBeTruthy();
    expect(screen.queryByTestId("support-forums")).toBeNull();
  });
});

describe("the list", () => {
  it("has one's own first, then the others by why they are there, and what they want", async () => {
    list!.items.push(
      summary({ id: id(11), name: "Inbjudet", place: "invited", member: false }),
      summary({ id: id(12), name: "Samma idrott", place: "activity", member: false }),
      summary({ id: id(13), name: "Annat", place: "other", member: false, requested: true }),
    );
    list!.startFrom.push({ id: CLUB, name: "Ankan IF" });
    await show(<ForumsScreen />);
    for (const place of ["own", "invited", "activity", "other"])
      expect(await screen.findByTestId(`forums-${place}`)).toBeTruthy();
    expect(screen.getByLabelText("Annat. Västsverige · Öppet. Du har bett att få vara med")).toBe(
      screen.getByTestId(`forums-${id(13)}`),
    );
    fireEvent.press(screen.getByTestId(`forums-${FORUM}`));
    expect(mockPush).toHaveBeenLastCalledWith(`/forums/${FORUM}`);
    fireEvent.press(screen.getByTestId("forums-start"));
    expect(opened).toHaveBeenLastCalledWith(expect.stringMatching(/^https?:\/\/.*\/forums\/new$/));
  });

  it("is searched by name when asked to, and the search is not kept", async () => {
    await show(<ForumsScreen />);
    const before = asks("/api/v1/forums");
    fireEvent.changeText(await screen.findByTestId("field-forums-name"), "volley");
    expect(asks("/api/v1/forums")).toBe(before);
    fireEvent.press(screen.getByTestId("forums-search"));
    await waitFor(() =>
      expect(mockGET).toHaveBeenLastCalledWith("/api/v1/forums", {
        params: { query: { q: "volley" } },
      }),
    );
    expect(await screen.findByTestId(`forums-${FORUM}`)).toBeTruthy();
    expect(onPhone()).toEqual(["subjects"]);
  });

  it("is not there with a 404", async () => {
    list = null;
    await show(<ForumsScreen />);
    await waitFor(() => expect(screen.queryByTestId("forums-screen")).toBeNull());
    expect(client.getQueryData(["forum", "subjects", "me"])).toMatchObject({ pages: [null] });
    expect(onPhone()).toEqual([]);
  });
});

describe("joining", () => {
  const joined = (clubId = CLUB) =>
    expect(mockPUT).toHaveBeenCalledWith("/api/v1/forums/{forumId}/membership", {
      params: { path: { forumId: FORUM } },
      body: { clubId },
    });

  it("an open forum: read before, a member at once", async () => {
    forum = outside({});
    await show(<SubjectForumScreen />);
    expect(await screen.findByTestId(`forum-thread-${THREAD}`)).toBeTruthy();
    expect(screen.queryByTestId("forum-new")).toBeNull();
    expect(screen.getByText("Bo Ledare, Bävern IF")).toBeTruthy();
    // Who will see it is said before the tap.
    expect(screen.getByText(/^De som modererar ser att du är med/)).toBeTruthy();
    fireEvent.press(screen.getByText("Gå med"));
    forum = about({});
    await waitFor(() => joined());
    expect(await screen.findByTestId("forum-new")).toBeTruthy();
    expect(screen.getByText(/12 medlemmar/)).toBeTruthy();
  });

  it("one by approval: asks, sees nothing of what is written, and takes it back", async () => {
    mockPUT!.mockResolvedValue({ data: { result: "asked" } });
    const closed: Partial<SubjectForum> = {
      entry: "approval",
      reads: false,
      stop: null,
      moderators: [],
    };
    forum = outside(closed);
    await show(<SubjectForumScreen />);
    fireEvent.press(await screen.findByText("Be att få vara med"));
    forum = outside({ ...closed, request: "waiting" });
    await waitFor(() => joined());
    expect(await screen.findByTestId("forum-requested")).toBeTruthy();
    expect(asks("/api/v1/forums/{forumId}/threads")).toBe(0);
    forum = outside(closed);
    fireEvent.press(screen.getByTestId("forum-take-back"));
    await waitFor(() => expect(mockDELETE).toHaveBeenCalledTimes(1));
    expect(await screen.findByTestId("forum-join")).toBeTruthy();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("says that the answer was no, and asks no more", async () => {
    forum = outside({ entry: "approval", reads: false, stop: null, request: "refused" });
    await show(<SubjectForumScreen />);
    expect(await screen.findByTestId("forum-refused")).toBeTruthy();
    expect(screen.queryByTestId("forum-join")).toBeNull();
  });

  const invited = () =>
    outside({
      entry: "invitation",
      reads: false,
      stop: null,
      joinFrom: [{ id: OTHER_CLUB, name: "Bävern IF" }],
      invitations: [{ id: INVITATION, club: { id: OTHER_CLUB, name: "Bävern IF" } }],
    });

  it("one by invitation: from the club that is invited", async () => {
    forum = invited();
    await show(<SubjectForumScreen />);
    fireEvent.press(await screen.findByText("Gå med"));
    forum = about({ entry: "invitation" });
    await waitFor(() => joined(OTHER_CLUB));
    expect(await screen.findByTestId("forum-new")).toBeTruthy();
  });

  it("declines for the club after a question, and the forum is no longer there", async () => {
    forum = invited();
    await show(<SubjectForumScreen />);
    fireEvent.press(await screen.findByTestId(`forum-decline-${OTHER_CLUB}`));
    expect(mockPOST).not.toHaveBeenCalled();
    forum = null;
    await sayYes();
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/forums"));
    expect(mockPOST).toHaveBeenCalledWith(
      "/api/v1/clubs/{clubId}/forum-invitations/{invitationId}/decline",
      { params: { path: { clubId: OTHER_CLUB, invitationId: INVITATION } } },
    );
    expect(client.getQueryData(["forum", "subject", "me", FORUM])).toBeNull();
  });

  it("says why when it did not go", async () => {
    forum = outside({});
    mockPUT!.mockRejectedValue(
      new ApiError(409, { detail: "forum_taken_away" } as never, undefined),
    );
    await show(<SubjectForumScreen />);
    fireEvent.press(await screen.findByTestId("forum-join"));
    expect(await screen.findByText(/^Du är inte längre med i forumet/)).toBeTruthy();
  });

  it("is not offered with a protected identity", async () => {
    forum = outside({ stop: "protected" });
    await show(<SubjectForumScreen />);
    expect(await screen.findByTestId("forum-stopped")).toBeTruthy();
    expect(screen.queryByTestId("forum-join")).toBeNull();
  });
});

describe("moderating", () => {
  it("is answered in the app, and a no to a forum that waits leads away", async () => {
    forum = outside({
      state: "waiting",
      reads: false,
      stop: null,
      askedToModerate: true,
      joinFrom: [{ id: CLUB, name: "Ankan IF" }],
    });
    await show(<SubjectForumScreen />);
    expect(await screen.findByTestId("subject-forum-state")).toBeTruthy();
    expect(screen.queryByTestId("forum-join")).toBeNull();
    forum = null;
    fireEvent.press(screen.getByTestId("forum-moderate-no"));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/forums"));
    expect(mockPOST).toHaveBeenCalledWith("/api/v1/forums/{forumId}/moderators/answer", {
      params: { path: { forumId: FORUM } },
      body: { accept: false },
    });
  });

  it("is done on the web", async () => {
    forum = about({ moderates: true, state: "closed", stop: "closed", closedReason: null });
    await show(<SubjectForumScreen />);
    fireEvent.press(await screen.findByTestId("forum-moderate-web"));
    expect(opened).toHaveBeenLastCalledWith(expect.stringContaining(`/forums/${FORUM}/moderate`));
    expect(screen.getByText("De som modererar har stängt forumet. Ingen kan skriva i det.")).toBe(
      screen.getByText(/har stängt forumet/),
    );
    // Nothing the app asks for says what waits.
    expect(asks("/api/v1/forums/{forumId}/moderation")).toBe(0);
  });
});

describe("writing", () => {
  const start = async () => {
    await show(<NewSubjectThreadScreen />);
    fireEvent.press(await screen.findByText("Börja ett samtal"));
    fireEvent.changeText(await screen.findByTestId("field-title"), "Cup i mars");
    fireEvent.press(await screen.findByTestId("forum-next"));
    fireEvent.changeText(await screen.findByTestId("field-body"), "Vilka vill vara med?");
  };

  it("starts a conversation, after threads like it and without the product's help", async () => {
    await start();
    expect(await screen.findByTestId("forum-alike-threads")).toBeTruthy();
    expect(screen.queryByTestId("forum-alike-help")).toBeNull();
    expect(keptForumDraft(`new:${FORUM}`)).toMatchObject({ forumId: FORUM });
    fireEvent.press(screen.getByTestId("forum-send"));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(`/forum/${THREAD}`));
    expect(mockPOST).toHaveBeenCalledWith("/api/v1/forums/{forumId}/threads", {
      params: { path: { forumId: FORUM } },
      body: expect.objectContaining({ kind: "conversation", clubId: CLUB }) as object,
    });
    expect(keptForumDraft(`new:${FORUM}`)).toBeNull();
  });

  it("has rules of its own, which cannot be accepted unread", async () => {
    forum = about({ rulesAccepted: false });
    const { forums: _, ...without } = messages;
    messages = without;
    const { unmount } = await (async () => {
      const view = await show(<NewSubjectThreadScreen />);
      fireEvent.changeText(await screen.findByTestId("field-title"), "Cup i mars");
      fireEvent.press(await screen.findByTestId("forum-next"));
      return view;
    })();
    expect(await screen.findByText(/^Reglerna finns inte i den här versionen/)).toBeTruthy();
    expect(screen.queryByTestId("forum-accept-rules")).toBeNull();
    unmount();

    const own = messages["forum"] as Catalogue;
    messages = {
      ...messages,
      forum: { ...own, rules: { ...(own["rules"] as Catalogue), children: "Om barn." } },
      forums: { rules: { about: "Om ämnet.", moderators: "Om dem.", members: "Om medlemmar." } },
    };
    await start();
    for (const text of ["Om ämnet.", "Om barn.", "Om dem.", "Om medlemmar."])
      expect(screen.getByText(text)).toBeTruthy();
    fireEvent(screen.getByTestId("forum-accept-rules"), "valueChange", true);
    fireEvent.press(screen.getByTestId("forum-send"));
    await waitFor(() => expect(mockPOST).toHaveBeenCalledTimes(1));
  });

  it("answers in a thread, which leads to its forum", async () => {
    await show(<ForumThreadScreen />);
    fireEvent.press(await screen.findByTestId("forum-of-thread"));
    expect(mockPush).toHaveBeenLastCalledWith(`/forums/${FORUM}`);
    fireEvent.changeText(await screen.findByTestId("field-body"), "Vi kommer.");
    fireEvent.press(screen.getByTestId("forum-send"));
    await waitFor(() => expect(keptForumDraft(THREAD)).toBeNull());
    expect(mockPOST).toHaveBeenCalledWith(
      "/api/v1/forum-threads/{threadId}/posts",
      expect.objectContaining({ params: { path: { threadId: THREAD } } }),
    );
  });
});

/** As when the app comes back to the front; the screens have drawn the answer after it. */
const askAgain = (part: string) =>
  act(async () => {
    await client.refetchQueries({ queryKey: ["forum", part], type: "all" });
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

/** The forum, its threads and one of them, read; and an answer that is not sent. */
const haveRead = async () => {
  const list = await show(<ForumsScreen />);
  expect(await screen.findByTestId(`forums-${FORUM}`)).toBeTruthy();
  list.unmount();
  const view = await show(<SubjectForumScreen />);
  expect(await screen.findByTestId(`forum-thread-${THREAD}`)).toBeTruthy();
  await waitFor(() =>
    expect(onPhone().sort()).toEqual(["subject", "subjects", "thread", "threads"]),
  );
  keepForumDraft(THREAD, { body: "Halvt svar", forumId: FORUM });
  keepForumDraft("new", { body: "Fråga om appen", forumId: null });
  return view;
};

describe("without a connection", () => {
  it("shows what has been read, and says that joining needs one", async () => {
    forum = outside({});
    const { unmount } = await haveRead();
    unmount();
    onlineManager.setOnline(false);
    mockGET!.mockRejectedValue(new TypeError("Network request failed"));
    const view = await show(<SubjectForumScreen />);
    expect(screen.getByText("Volleyboll i väst")).toBeTruthy();
    expect(screen.getByTestId(`forum-thread-${THREAD}`)).toBeTruthy();
    expect(screen.getByTestId("forum-offline")).toBeTruthy();
    fireEvent.press(screen.getByTestId("forum-join"));
    expect(mockPUT).not.toHaveBeenCalled();
    view.unmount();
    await show(<ForumThreadScreen />);
    expect(screen.getByText("Vilka vill vara med?")).toBeTruthy();
  });
});

describe("nothing is left on the phone", () => {
  const nothing = () => {
    expect(onPhone()).toEqual([]);
    expect(keptForumDraft(THREAD)).toBeNull();
    // Another forum's draft is.
    expect(keptForumDraft("new")).toMatchObject({ body: "Fråga om appen" });
  };

  it("after leaving, which is asked about first", async () => {
    await haveRead();
    fireEvent.press(await screen.findByTestId("forum-leave"));
    expect(mockDELETE).not.toHaveBeenCalled();
    const before = asks("/api/v1/forums/{forumId}");
    list = { items: [], nextCursor: null, startFrom: [] };
    await sayYes();
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/forums"));
    // Not read again, though anybody may read an open one.
    expect(asks("/api/v1/forums/{forumId}")).toBe(before);
    nothing();
  });

  it("after being taken away while looking at it", async () => {
    await haveRead();
    forum = null;
    await askAgain("subject");
    await waitFor(() => expect(screen.queryByTestId("subject-forum-screen")).toBeNull());
    list = { items: [], nextCursor: null, startFrom: [] };
    await askAgain("subjects");
    nothing();
  });

  it("after being taken away from one by approval: its name, and nothing written", async () => {
    await haveRead();
    forum = outside({ entry: "approval", reads: false, stop: null });
    await askAgain("threads");
    expect(await screen.findByTestId("forum-join")).toBeTruthy();
    expect(screen.queryByTestId(`forum-thread-${THREAD}`)).toBeNull();
    expect(onPhone().sort()).toEqual(["subject", "subjects"]);
    expect(keptForumDraft(THREAD)).toBeNull();
  });

  it("after being taken away while the phone was off: the list tells", async () => {
    const { unmount } = await haveRead();
    unmount();
    list = { items: [], nextCursor: null, startFrom: [] };
    await askAgain("subjects");
    nothing();
  });

  it("not even when the first page of the list has only some of one's own", async () => {
    const { unmount } = await haveRead();
    unmount();
    list = { items: [summary({ id: id(20) })], nextCursor: id(20), startFrom: [] };
    await askAgain("subjects");
    // It may be on the next: nothing goes on a guess.
    expect(onPhone()).toContain("thread");
  });

  it("when the forums are turned off", async () => {
    const { unmount } = await haveRead();
    unmount();
    list = null;
    await askAgain("subjects");
    nothing();
  });

  it("after logging out", async () => {
    await haveRead();
    await wipeAccountCache("me", secure);
    await openAccountCache("me", secure);
    expect(keptForumDraft(THREAD)).toBeNull();
    expect(keptForumDraft("new")).toBeNull();
  });
});
