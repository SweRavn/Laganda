// SPDX-License-Identifier: AGPL-3.0-only
// The public pages in the app (P3.11 part C): writing at the match without
// coverage, the queue that can be read and not decided offline, the team's
// switches, and the two yeses with "Här syns du".
import { withFallback } from "@laganda/i18n";
import type { Post } from "@laganda/shared";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { ComponentType } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import type { LocalPosts } from "../api/public-posts-outbox.ts";
import TeamPageScreen from "../app/(app)/group-public-page/[groupId].tsx";
import PostEditScreen from "../app/(app)/post-edit/[postId].tsx";
import PostScreen from "../app/(app)/public-posts/[postId].tsx";
import { MatchReportButton } from "./match-report.tsx";
import { PublicPresence } from "./public-presence.tsx";

const mockParams: Record<string, string> = {};
const mockPush = jest.fn();
const mockBack = jest.fn();
const mockApi: Record<string, jest.Mock> = {};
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
  Redirect: ({ href }: { href: string }) => {
    mockPush(href);
    return null;
  },
  router: { push: (href: string) => mockPush(href) as void, back: () => mockBack() as void },
  useLocalSearchParams: () => mockParams,
}));
jest.mock("../state/session.tsx", () => ({
  useSession: () => ({
    status: "signedIn",
    personId: "0199d2a0-0000-7000-8000-00000000000b",
    viewingAs: null,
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
const [ME, CLUB, GROUP, MATCH, POST, ALVA, BO, KID] = [
  "0b",
  "0c",
  "09",
  "0a",
  "10",
  "21",
  "22",
  "23",
].map(at) as [string, string, string, string, string, string, string, string];
const person = (id: string, givenName: string) => ({
  id,
  displayName: `${givenName} Berg`,
  givenName,
  familyName: "Berg",
  protected: false,
});
const NOW = Date.now();
const activity = {
  id: MATCH,
  clubId: CLUB,
  kind: "match",
  status: "scheduled",
  title: "Hemmamatch",
  opponent: "Ängby",
  startsAt: new Date(NOW - 3_600_000).toISOString(),
  endsAt: new Date(NOW + 600_000).toISOString(),
  groups: [{ id: GROUP, name: "F2017" }],
  tools: ["playing_time", "score"],
};
const post = (over: Partial<Post> = {}): Post =>
  ({
    id: POST,
    clubId: CLUB,
    group: { id: GROUP, name: "F2017" },
    kind: "match_report",
    activityId: MATCH,
    revision: 3,
    title: "Match mot Ängby",
    body: `@{${ALVA}} gjorde två mål`,
    pending: null,
    mentions: [person(ALVA, "Alva")],
    author: person(BO, "Bo"),
    status: "waiting",
    waitingReason: "needs_approval",
    returnedMessage: null,
    path: null,
    pictures: [],
    reports: [],
    can: { edit: false, submit: null, approve: true, withdraw: true },
    ...over,
  }) as Post;

let client: QueryClient;
const set = (key: unknown[], data: unknown) => client.setQueryData(key, data);
const posts = (items: Post[] = [], submit = "approval") =>
  set(["publicPosts", GROUP, ME], {
    pages: [{ items, nextCursor: null, kinds: ["match_report", "blog"], submit }],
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
const press = async (testID: string) => {
  fireEvent.press(screen.getByTestId(testID));
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
};
const local = () => client.getQueryData<LocalPosts>(["publicPostsLocal", GROUP, ME])!;
const permissions = (...held: string[]) =>
  set(["me", ME, "permissions", CLUB], {
    clubId: CLUB,
    permissions: [],
    groups: [{ groupId: GROUP, permissions: held }],
  });

beforeEach(() => {
  onlineManager.setOnline(false);
  for (const key of Object.keys(mockParams)) delete mockParams[key];
  for (const method of ["GET", "PUT", "POST", "PATCH", "DELETE"]) {
    mockApi[method] = jest.fn(() => Promise.reject(new TypeError("Network request failed")));
  }
  mockPush.mockClear();
  mockBack.mockClear();
  client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity, retry: false } },
  });
  set(["activity", MATCH, ME, "self"], activity);
  set(["entitlements", CLUB, ME, "self"], { features: { public_pages: true } });
  set(["group", GROUP, "members", "all", ME, "self"], [{ person: person(ALVA, "Alva") }]);
  posts();
});
afterEach(() => {
  client.clear();
  onlineManager.setOnline(true);
});

describe("Matchreferat", () => {
  it("is offered at the match, and opens the one that is there", async () => {
    show(() => <MatchReportButton activityId={MATCH} />);
    await press("match-report");
    expect((mockPush.mock.lastCall as [string])[0]).toMatch(
      new RegExp(
        `^/post-edit/[0-9a-f-]{36}\\?groupId=${GROUP}&kind=match_report&activityId=${MATCH}$`,
      ),
    );
    act(() => {
      posts([post({ status: "published" })]);
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    await press("match-report");
    expect(mockPush).toHaveBeenLastCalledWith(`/public-posts/${POST}`);
  });

  it("is not offered where the club has no public pages, or the team does not show them", () => {
    set(["entitlements", CLUB, ME, "self"], { features: { public_pages: false } });
    show(() => <MatchReportButton activityId={MATCH} />);
    expect(screen.queryByTestId("match-report")).toBeNull();
  });

  const write = () => {
    Object.assign(mockParams, {
      postId: POST,
      groupId: GROUP,
      kind: "match_report",
      activityId: MATCH,
    });
    show(PostEditScreen);
  };

  it("is on the phone as it is written, and is sent when there is coverage", async () => {
    write();
    expect(screen.getByTestId("field-post-title").props.value).toBe("Match mot Ängby");
    fireEvent.changeText(screen.getByTestId("field-post-text"), "@Alva Berg gjorde två mål");
    expect(local().unsent).toMatchObject([
      { id: POST, ready: false, title: "Match mot Ängby", text: "@Alva Berg gjorde två mål" },
    ]);
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(screen.getByText("Skicka för godkännande")).toBeTruthy();
    await press("post-send");
    // The name is kept as whom it is about, never as text.
    expect(local().unsent).toMatchObject([{ ready: true, body: `@{${ALVA}} gjorde två mål` }]);
    expect(mockBack).toHaveBeenCalled();
    expect(screen.getByTestId("post-local-status")).toHaveTextContent("Skickas när du har nät");
  });

  it("needs only the text", async () => {
    write();
    await press("post-send");
    expect(screen.getByTestId("field-error-post-text")).toBeTruthy();
    expect(screen.queryByTestId("field-error-post-title")).toBeNull();
    expect(mockBack).not.toHaveBeenCalled();
  });

  it("goes on to the post when it has been sent, never to an empty form", () => {
    set(["publicPost", POST, ME], post({ status: "submitted" }));
    write();
    expect(screen.queryByTestId("post-edit")).toBeNull();
    expect(mockPush).toHaveBeenCalledWith(`/public-posts/${POST}`);
  });

  const withPicture = () =>
    set(["publicPostsLocal", GROUP, ME], {
      deleted: [],
      unsent: [
        {
          id: POST,
          kind: "match_report",
          activityId: MATCH,
          title: "Match",
          text: "Vi vann",
          body: "",
          base: null,
          ready: false,
          tried: false,
          refused: null,
          startedAt: 0,
          pictures: [
            {
              id: at("30"),
              width: 4,
              height: 3,
              size: 3,
              recognisable: "picked",
              personIds: [],
              alt: "",
              masks: [],
              position: 0,
            },
          ],
        },
      ],
    });
  const documented = (tools: string[]) =>
    set(["match", MATCH, ME, "self"], {
      activityId: MATCH,
      groupId: GROUP,
      tools,
      record: null,
      events: [],
      // More than a score keeper should get: the screen must not use it either.
      players: [
        { personId: ALVA, person: person(ALVA, "Alva"), jerseyNumber: 1, expected: true },
        { personId: BO, person: person(BO, "Bo"), jerseyNumber: 2, expected: true },
      ],
      previous: null,
      clockOffsetMs: 0,
    });

  it("shows a score keeper no line-up", () => {
    permissions("group.match_score.record");
    documented(["clock", "score"]);
    set(["group", GROUP, "members", "all", ME, "self"], []);
    withPicture();
    write();
    expect(screen.queryByTestId("picture-1-everyone")).toBeNull();
    expect(screen.queryByText("Alva Berg")).toBeNull();
    expect(screen.queryByText("Bo Berg")).toBeNull();
    expect(screen.queryByTestId("post-mention")).toBeNull();
  });

  it("lets a coach choose everyone who was there, and shows who has not said yes", async () => {
    permissions("group.playing_time.manage", "group.consents.read");
    documented(["playing_time", "score"]);
    set(["group", GROUP, "withoutPhotoConsent", ME, "self"], [ALVA]);
    withPicture();
    write();
    expect(screen.getByTestId(`picture-1-without-${ALVA}`)).toBeTruthy();
    await press("picture-1-everyone");
    // Only those in the team's list: a guest is added by hand.
    expect(local().unsent[0]!.pictures[0]!.personIds).toEqual([ALVA]);
    await press("post-send");
    expect(screen.getByTestId("field-error-picture-1-alt")).toBeTruthy();
    expect(local().unsent[0]!.ready).toBe(false);
  });
});

describe("the queue", () => {
  it("can be read without coverage, and not decided", () => {
    mockParams.postId = POST;
    set(["publicPosts", "waiting", GROUP, ME], {
      pages: [{ items: [post()], nextCursor: null, kinds: [], submit: "publish" }],
      pageParams: [null],
    });
    show(PostScreen);
    expect(screen.getByText("Match mot Ängby")).toBeTruthy();
    expect(screen.getByTestId("post-body")).toHaveTextContent("@Alva Berg gjorde två mål");
    expect(screen.getByTestId("post-approve")).toBeDisabled();
    expect(screen.getByTestId("post-return")).toBeDisabled();
  });

  it("publishes what the screen shows, with the pictures looked at", async () => {
    onlineManager.setOnline(true);
    mockParams.postId = POST;
    const others = {
      id: at("30"),
      status: "ready",
      visibility: "held",
      heldReason: "others_recognisable",
      recognisable: "others",
      people: [],
      alt: "Motståndarna",
      masks: [],
      revision: 2,
      position: 0,
      width: 4,
      height: 3,
      url: "https://files.example/p.webp",
    } as Post["pictures"][number];
    set(["publicPost", POST, ME], post({ pictures: [others] }));
    mockApi.POST!.mockResolvedValue({ data: post({ status: "published", waitingReason: null }) });
    show(PostScreen);
    fireEvent(screen.getByTestId(`confirm-${others.id}`), "valueChange", true);
    await press("post-approve");
    expect(mockApi.POST).toHaveBeenCalledWith("/api/v1/public-posts/{postId}/approve", {
      params: { path: { postId: POST } },
      body: {
        revision: 3,
        pictures: [{ id: others.id, revision: 2 }],
        confirmedPictureIds: [others.id],
      },
    });
    await waitFor(() => expect(screen.getByTestId("post-status")).toHaveTextContent("Publicerat"));
  });

  it("sends back with what needs to change", async () => {
    onlineManager.setOnline(true);
    mockParams.postId = POST;
    set(["publicPost", POST, ME], post());
    mockApi.POST!.mockResolvedValue({ data: post({ status: "returned" }) });
    show(PostScreen);
    await press("post-return");
    expect(mockApi.POST).not.toHaveBeenCalled();
    fireEvent.changeText(screen.getByTestId("field-return-message"), "Rätta resultatet");
    await press("post-return");
    expect(mockApi.POST).toHaveBeenCalledWith("/api/v1/public-posts/{postId}/return", {
      params: { path: { postId: POST } },
      body: { message: "Rätta resultatet" },
    });
  });
});

it("Lagets sida: one tap each, and what the club does not allow says so", async () => {
  onlineManager.setOnline(true);
  mockParams.groupId = GROUP;
  const page = {
    groupId: GROUP,
    clubSlug: "ikn",
    slug: "f2017",
    siteOn: true,
    shown: true,
    childrens: true,
    shows: "names",
    introduction: null,
    memberPosts: false,
    resultsHint: true,
    items: [
      { key: "results", on: false, blockedBy: null },
      { key: "match_reports", on: true, blockedBy: null },
      { key: "squad", on: false, blockedBy: "squads" },
    ],
    squad: null,
  };
  set(["publicPage", GROUP, ME], page);
  mockApi.PATCH!.mockResolvedValue({ data: page });
  show(TeamPageScreen);
  expect(screen.getByTestId("item-squad-blocked")).toBeTruthy();
  expect(screen.queryByTestId("item-squad")).toBeNull();
  fireEvent(screen.getByTestId("item-results"), "valueChange", true);
  await waitFor(() =>
    expect(mockApi.PATCH).toHaveBeenCalledWith("/api/v1/groups/{groupId}/public-page", {
      params: { path: { groupId: GROUP } },
      body: { items: ["match_reports", "results"] },
    }),
  );
});

describe("the privacy page", () => {
  const consents = (over: object) =>
    set(["me", ME, "consents"], {
      clubs: [
        {
          clubId: CLUB,
          clubName: "IK Norrsken",
          texts: [{ purpose: "name_publication", textVersion: "1", body: "Namnet syns för alla." }],
          people: [
            {
              person: person(KID, "Alva"),
              purposes: [
                {
                  purpose: "name_publication",
                  applicable: true,
                  consent: { source: "self", current: true, textVersion: "1" },
                  mayGive: false,
                  mayWithdraw: true,
                  waitingFor: null,
                  mayConfirm: false,
                  ...over,
                },
              ],
            },
          ],
        },
      ],
    });
  const testID = `consent-${KID}-name_publication`;
  const appearances = () => {
    set(["meta", "client"], { features: ["public.posts"] });
    set(["me", ME, "publicAppearances"], {
      pages: [
        {
          items: [
            [at("41"), ME],
            [at("42"), KID],
          ].map(([id, who]) => ({
            id,
            kind: "mention",
            person: person(who!, "Alva"),
            club: { id: CLUB, name: "IK Norrsken" },
            group: "F2017",
            title: "Match",
            publishedAt: null,
            path: null,
          })),
          nextCursor: null,
          squads: [],
        },
      ],
      pageParams: [null],
    });
  };
  const View = () => <PublicPresence meId={ME} />;

  it("shows the child's and the guardian's yes apart, and lets the guardian add theirs", async () => {
    onlineManager.setOnline(true);
    consents({ waitingFor: "guardian", mayConfirm: true, guardianConfirmed: false });
    mockApi.POST!.mockResolvedValue({});
    show(View);
    expect(screen.getByTestId(`${testID}-person`)).toHaveTextContent("Alva Berg: Har sagt ja");
    expect(screen.getByTestId(`${testID}-guardian`)).toHaveTextContent(
      "Vårdnadshavare: Har inte sagt ja",
    );
    expect(screen.getByText("Namnet syns för alla.")).toBeTruthy();
    await press(`${testID}-confirm`);
    expect(mockApi.POST).toHaveBeenCalledWith(
      "/api/v1/people/{personId}/consents/{purpose}/confirm",
      {
        params: {
          path: { personId: KID, purpose: "name_publication" },
          query: { clubId: CLUB },
        },
      },
    );
  });

  it("Här syns du: removes at once, for oneself and for a ward", async () => {
    onlineManager.setOnline(true);
    consents({});
    appearances();
    // The server has not answered yet.
    mockApi.DELETE!.mockReturnValue(new Promise(() => undefined));
    show(View);
    for (const id of [at("41"), at("42")]) {
      await press(`appearance-${id}-remove`);
      expect(screen.queryByTestId(`appearance-${id}`)).toBeNull();
    }
    expect(mockApi.DELETE).toHaveBeenCalledTimes(2);
  });

  it("needs coverage to remove", () => {
    consents({});
    appearances();
    show(View);
    expect(screen.getByTestId(`appearance-${at("41")}-remove`)).toBeDisabled();
  });
});
