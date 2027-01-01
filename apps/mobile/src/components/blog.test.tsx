// SPDX-License-Identifier: AGPL-3.0-only
// The blog in the app (P3.29 part D, ADR 0094): read from the phone at once
// and never after the server has said it is not theirs, written with the
// readers chosen, and changed with coverage and a clear question first.
import { ApiError } from "@laganda/api-client";
import { withFallback } from "@laganda/i18n";
import type { Post, PostReach, ReadPost, ReadPostSummary } from "@laganda/shared";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { ComponentType } from "react";
import { Alert } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import type { LocalPosts } from "../api/public-posts-outbox.ts";
import GroupBlogScreen from "../app/(app)/group-blog/[groupId].tsx";
import PostEditScreen from "../app/(app)/post-edit/[postId].tsx";
import ReadPostScreen from "../app/(app)/posts/[postId].tsx";
import PostScreen from "../app/(app)/public-posts/[postId].tsx";
import { GroupBlogEntry } from "./blog.tsx";

const mockParams: Record<string, string> = {};
const mockPush = jest.fn();
const mockApi: Record<string, jest.Mock> = {};
const mockSession: { viewingAs: string | null } = { viewingAs: null };
jest.mock("expo-crypto", () => ({
  randomUUID: () => "0199d2a0-0000-4000-8000-0000000000dd",
  getRandomBytes: (n: number) => Uint8Array.from({ length: n }, () => Math.random() * 256),
}));
jest.mock("expo-file-system", () => ({}));
jest.mock("expo-image-manipulator", () => ({}));
jest.mock("expo-image-picker", () => ({}));
jest.mock("expo-router", () => ({
  Stack: { Screen: () => null },
  Link: () => null,
  Redirect: () => null,
  router: { push: (href: string) => mockPush(href) as void, back: () => undefined },
  useLocalSearchParams: () => mockParams,
}));
jest.mock("../state/session.tsx", () => ({
  useSession: () => ({
    status: "signedIn",
    personId: "0199d2a0-0000-7000-8000-00000000000b",
    viewingAs: mockSession.viewingAs,
    api: mockApi,
  }),
}));
jest.mock("./protect-screen.ts", () => ({ useProtectScreen: () => undefined }));
jest.mock("./help.tsx", () => ({ HelpButton: () => null }));
jest.mock("../cache/account-cache.ts", () => ({
  keptPicture: () => null,
  dropPicture: () => undefined,
  keepUnsent: () => undefined,
}));
jest.mock("../app/+not-found.tsx", () => ({ __esModule: true, default: () => null }));

const at = (n: string) => `0199d2a0-0000-7000-8000-0000000000${n}`;
const [ME, CLUB, GROUP, SECTION, POST, ALVA, HIDDEN, KID] = [
  "0b",
  "0c",
  "09",
  "0a",
  "10",
  "21",
  "22",
  "23",
].map(at) as [string, string, string, string, string, string, string, string];
const alva = {
  id: ALVA,
  displayName: "Alva Berg",
  givenName: "Alva",
  familyName: "Berg",
  protected: false,
};
const section = { id: SECTION, name: "Fotboll" };
const group = { id: GROUP, name: "F2017" };
const row = (over: Partial<ReadPostSummary> = {}): ReadPostSummary => ({
  id: POST,
  clubId: CLUB,
  group,
  kind: "blog",
  reach: "group",
  section,
  title: "Lägret",
  author: alva,
  publishedAt: "2026-05-03T10:00:00.000Z",
  picture: null,
  ...over,
});
const { picture: _picture, ...summary } = row();
const read: ReadPost = {
  ...summary,
  body: `@{${ALVA}} och @{${HIDDEN}} lagade maten`,
  mentions: [alva],
  pictures: [],
  can: { manage: false },
};
const reaches = (["group", "section", "club", "public"] as const).map((reach) => ({
  reach,
  submit: reach === "public" ? ("approval" as const) : ("publish" as const),
}));

let client: QueryClient;
const set = (key: unknown[], data: unknown) => client.setQueryData(key, data);
const blog = (over: object = {}) =>
  set(["blog", "group", GROUP, ME, "self"], {
    pages: [
      {
        items: [row()],
        nextCursor: null,
        lastSeenAt: null,
        notify: false,
        canWrite: true,
        memberPosts: null,
        ...over,
      },
    ],
    pageParams: [null],
  });
const mine = (over: object = {}) =>
  set(["publicPosts", GROUP, ME], {
    pages: [
      { items: [], nextCursor: null, kinds: [], submit: "approval", reaches, section, ...over },
    ],
    pageParams: [null],
  });
function show(Shown: ComponentType) {
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 800 },
        insets: { top: 0, left: 0, right: 0, bottom: 0 },
      }}
    >
      <QueryClientProvider client={client}>
        <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
          <Shown />
        </IntlProvider>
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
}
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));
const press = async (testID: string) => {
  fireEvent.press(screen.getByTestId(testID));
  await settle();
};
const local = () => client.getQueryData<LocalPosts>(["publicPostsLocal", GROUP, ME])!;

beforeEach(() => {
  onlineManager.setOnline(false);
  mockSession.viewingAs = null;
  for (const key of Object.keys(mockParams)) delete mockParams[key];
  for (const method of ["GET", "PUT", "POST", "PATCH", "DELETE"]) {
    mockApi[method] = jest.fn(() => Promise.reject(new TypeError("Network request failed")));
  }
  mockPush.mockClear();
  client = new QueryClient({
    defaultOptions: {
      queries: { staleTime: Infinity, gcTime: Infinity, retry: false },
      mutations: { gcTime: Infinity },
    },
  });
  set(["meta", "client"], { features: ["posts.reach"] });
  set(["group", GROUP, ME, "self"], { id: GROUP, clubId: CLUB, name: "F2017" });
  set(["group", GROUP, "members", "all", ME, "self"], [{ person: alva }]);
});
afterEach(() => {
  client.clear();
  onlineManager.setOnline(true);
});

describe("reading", () => {
  it("shows the group's posts without coverage, and leaves what is new marked", async () => {
    mockParams.groupId = GROUP;
    blog();
    show(GroupBlogScreen);
    expect(screen.getByText("Lägret")).toBeTruthy();
    expect(screen.getByText(/^Nytt · Skrivet av Alva Berg · 3 maj 2026 · För F2017$/)).toBeTruthy();
    // Not looked at as far as the server knows until there is coverage.
    expect(mockApi.POST).not.toHaveBeenCalled();
    mockApi.POST!.mockResolvedValue({ response: { status: 204 } });
    act(() => onlineManager.setOnline(true));
    await settle();
    expect(mockApi.POST).toHaveBeenCalledWith("/api/v1/groups/{groupId}/posts/seen", {
      params: { path: { groupId: GROUP } },
    });
    expect(screen.getByText(/^Nytt · /)).toBeTruthy();
  });

  it("writes and marks nothing in a child's name", async () => {
    onlineManager.setOnline(true);
    mockSession.viewingAs = KID;
    mockParams.groupId = GROUP;
    blog();
    set(
      ["blog", "group", GROUP, ME, KID],
      client.getQueryData(["blog", "group", GROUP, ME, "self"]),
    );
    show(GroupBlogScreen);
    await settle();
    expect(screen.getByText("Lägret")).toBeTruthy();
    expect(screen.queryByTestId("blog-write")).toBeNull();
    expect(screen.queryByTestId("post-notices")).toBeNull();
    expect(mockApi.POST).not.toHaveBeenCalled();
  });

  it("is offered on the group only where there is something to read or write", async () => {
    const Entry = () => <GroupBlogEntry groupId={GROUP} />;
    blog({ items: [], canWrite: false });
    show(Entry);
    expect(screen.queryByTestId("blog")).toBeNull();
    blog();
    await settle();
    expect(screen.getByTestId("blog-new")).toBeTruthy();
    blog({ lastSeenAt: "2026-05-04T10:00:00.000Z" });
    await settle();
    expect(screen.queryByTestId("blog-new")).toBeNull();
  });

  it("asks an older server for nothing", async () => {
    onlineManager.setOnline(true);
    set(["meta", "client"], { features: ["public.posts"] });
    show(() => <GroupBlogEntry groupId={GROUP} />);
    await settle();
    expect(mockApi.GET).not.toHaveBeenCalled();
  });

  it("shows a post from the phone, with 'någon' for whom the reader may not see", () => {
    mockParams.postId = POST;
    set(["blogPost", POST, ME, "self"], read);
    show(ReadPostScreen);
    expect(screen.getByTestId("post-body")).toHaveTextContent("@Alva Berg och @någon lagade maten");
    expect(screen.queryByTestId("post-manage")).toBeNull();
  });

  it("shows nothing of a post that is not theirs any more, and forgets it", async () => {
    onlineManager.setOnline(true);
    mockParams.postId = POST;
    set(["blogPost", POST, ME, "self"], read);
    mockApi.GET!.mockRejectedValue(
      Object.assign(Object.create(ApiError.prototype) as ApiError, {
        status: 404,
        message: "problem",
        problem: { type: "/problems#not-found" },
      }),
    );
    show(ReadPostScreen);
    expect(screen.getByText("Lägret")).toBeTruthy();
    await act(() => client.invalidateQueries({ queryKey: ["blogPost"] }));
    await settle();
    expect(screen.queryByTestId("post-body")).toBeNull();
    expect(screen.queryByText("Lägret")).toBeNull();
    screen.unmount();
    expect(client.getQueryData(["blogPost", POST, ME, "self"])).toBeUndefined();
  });

  it("reports the post, and needs a reason", async () => {
    onlineManager.setOnline(true);
    mockParams.postId = POST;
    set(["blogPost", POST, ME, "self"], read);
    mockApi.POST!.mockResolvedValue({ data: {} });
    show(ReadPostScreen);
    await press("post-report-open");
    expect(screen.getByTestId("post-report-send")).toBeDisabled();
    await press("report-reason-wrong");
    await press("post-report-send");
    expect(mockApi.POST).toHaveBeenCalledWith("/api/v1/posts/{postId}/reports", {
      params: { path: { postId: POST } },
      body: { reason: "wrong", pictureId: null, message: null },
    });
    await waitFor(() => expect(screen.getByTestId("post-reported")).toBeTruthy());
  });
});

describe("writing", () => {
  const write = () => {
    Object.assign(mockParams, { postId: POST, groupId: GROUP, kind: "blog" });
    show(PostEditScreen);
    fireEvent.changeText(screen.getByTestId("field-post-title"), "Lägret");
    fireEvent.changeText(screen.getByTestId("field-post-text"), "Vi lagade mat");
  };

  it("is for the group until somebody chooses, and says what sending means", async () => {
    mine();
    write();
    expect(screen.getByTestId("reach-group")).toBeSelected();
    expect(screen.getByText("Publicera")).toBeTruthy();
    await press("reach-public");
    expect(screen.getByText("Skicka för godkännande")).toBeTruthy();
    await press("reach-section");
    expect(screen.getByText("Alla i Fotboll")).toBeTruthy();
    await press("post-send");
    expect(local().unsent).toMatchObject([{ ready: true, reach: "section" }]);
  });

  it("never offers the website where the server does not", () => {
    mine({ reaches: reaches.slice(0, 3) });
    write();
    expect(screen.queryByTestId("reach-public")).toBeNull();
  });

  it("has no choice with an older server", async () => {
    set(["meta", "client"], { features: ["public.posts"] });
    mine({ reaches: undefined, kinds: ["blog"], submit: "publish" });
    write();
    expect(screen.queryByTestId("reach-group")).toBeNull();
    await press("post-send");
    expect(local().unsent[0]).not.toHaveProperty("reach");
  });
});

describe("changing who reads", () => {
  const post = (over: Partial<Post> = {}): Post => ({
    ...{ id: POST, clubId: CLUB, group, kind: "blog", reach: "group", wantedReach: null, section },
    ...{ activityId: null, revision: 3, title: "Lägret", body: "Vi lagade mat", pending: null },
    ...{ mentions: [], author: alva, status: "published", waitingReason: null },
    ...{ returnedMessage: null, submittedAt: null, publishAfter: null, publishedAt: null },
    ...{ path: `/posts/${POST}`, pictures: [], reports: [] },
    can: {
      edit: true,
      submit: "publish",
      approve: false,
      withdraw: true,
      reaches: ["section", "public"] satisfies PostReach[],
    },
    ...over,
  });
  const answer = (index: number) =>
    act(() => {
      const [, , buttons = []] = jest.mocked(Alert.alert).mock.lastCall!;
      buttons[index]?.onPress?.();
      return new Promise((resolve) => setTimeout(resolve, 0));
    });

  it("asks first, and sends what the screen showed", async () => {
    jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    onlineManager.setOnline(true);
    mockParams.postId = POST;
    set(["publicPost", POST, ME], post());
    mockApi.PUT!.mockResolvedValue({ data: post({ wantedReach: "public", revision: 4 }) });
    show(PostScreen);
    await press("reach-open");
    expect(screen.getByTestId("reach-site")).toHaveTextContent(/vem som helst/);
    await press("reach-public");
    await press("reach-save");
    expect(Alert.alert).toHaveBeenCalledWith(
      "Alla, på webbplatsen",
      expect.any(String),
      expect.any(Array),
    );
    expect(mockApi.PUT).not.toHaveBeenCalled();
    await answer(1);
    expect(mockApi.PUT).toHaveBeenCalledWith("/api/v1/posts/{postId}/reach", {
      params: { path: { postId: POST } },
      body: { reach: "public", revision: 3, pictures: [] },
    });
    await waitFor(() =>
      expect(screen.getByTestId("post-wanted")).toHaveTextContent(/För alla, på webbplatsen/),
    );
  });

  it("needs coverage", async () => {
    mockParams.postId = POST;
    set(["publicPost", POST, ME], post());
    show(PostScreen);
    await press("reach-open");
    await press("reach-section");
    expect(screen.getByTestId("reach-save")).toBeDisabled();
  });

  it("lets an adult say yes to the website for a post that is out in the group", () => {
    onlineManager.setOnline(true);
    mockParams.postId = POST;
    set(
      ["publicPost", POST, ME],
      post({
        wantedReach: "public",
        waitingReason: "needs_approval",
        can: { edit: false, submit: null, approve: true, withdraw: true, reaches: [] },
      }),
    );
    show(PostScreen);
    expect(screen.getByTestId("post-approve")).toBeEnabled();
  });

  it("works with a post kept by an older version of the app", () => {
    mockParams.postId = POST;
    const { reach: _reach, wantedReach: _wanted, ...old } = post();
    set(["publicPost", POST, ME], { ...old, can: { ...old.can, reaches: undefined } });
    show(PostScreen);
    expect(screen.queryByTestId("reach-open")).toBeNull();
    expect(screen.queryByTestId("post-review")).toBeNull();
  });
});

describe("pictures in the text (P3.28 part B)", () => {
  it("stand where the text has them, once, and the others after it", () => {
    const picture = (id: string, alt: string) => ({
      id,
      alt,
      url: `https://files.example/${id}?signed`,
      width: 800,
      height: 400,
    });
    mockParams.postId = POST;
    set(["blogPost", POST, ME, "self"], {
      ...read,
      body: `Före\n\n![](picture:${KID})\n\nEfter`,
      pictures: [picture(SECTION, "Tältet"), picture(KID, "Maten")],
    });
    show(ReadPostScreen);
    expect(
      screen
        .getAllByTestId("post-picture")
        .map((p) => (p.props as { accessibilityLabel: string }).accessibilityLabel),
    ).toEqual(["Maten", "Tältet"]);
    expect(screen.queryByText(/picture:/)).toBeNull();
  });
});
