// SPDX-License-Identifier: AGPL-3.0-only
// Plans for one person's development (P3.41): the plan read last is there
// without coverage, a 404 empties it, a draft is never on the phone, a
// follow-up written without coverage is sent later and once, and what the
// server refuses to take keeps its words.
import { type ApiClient, ApiError } from "@laganda/api-client";
import { onlineManager, type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";

import { type RefusedFollowup, refusedKey, refusedMessageKey } from "./development-outbox.ts";
import {
  useAnswerOffer,
  useChangePlan,
  useConversation,
  useDevelopmentPlan,
  useDownloadPlan,
  useDraft,
  useFollowups,
  useFollowupTemplates,
  useMyDevelopment,
  useReadConversation,
} from "./development-plans.ts";
import { registerOutbox, useOutbox } from "./outbox.ts";
import { createQueryClient, keptOnPhone } from "./query-client.ts";

const PLAN = "0199a000-0000-7000-8000-0000000000a1";
const OTHER = "0199a000-0000-7000-8000-0000000000a2";
const CHILD = "0199a000-0000-7000-8000-000000000002";
const CLIENT_ID = "0199a000-0000-7000-8000-0000000000f1";

const mockCall = jest.fn<Promise<unknown>, [string, string, Record<string, unknown>]>();
const mockVerb = (verb: string) => (path: string, options: Record<string, unknown>) =>
  mockCall(verb, path, options);
const mockApi = {
  ...{ GET: mockVerb("GET"), PUT: mockVerb("PUT") },
  ...{ POST: mockVerb("POST"), DELETE: mockVerb("DELETE") },
};
let mockViewingAs: string | null = null;
let mockPlansOn = true;
jest.mock("../state/session.tsx", () => ({
  useSession: () => ({ api: mockApi, personId: "me", viewingAs: mockViewingAs }),
}));
const mockWard = (id: string, kind: string) => ({ person: { id }, kind, rights: [] });
jest.mock("./queries.ts", () => ({
  ...jest.requireActual<object>("./queries.ts"),
  useMe: () => ({ data: { person: { id: "me" }, developmentPlans: mockPlansOn } }),
  useMyWards: () => ({
    data: {
      wards: [mockWard("0199a000-0000-7000-8000-000000000002", "parent"), mockWard("aunt", "x")],
    },
  }),
}));
const mockShare = jest.fn<Promise<void>, [string]>(() => Promise.resolve());
jest.mock("../cache/plan-copies.ts", () => ({
  sharePlanCopy: (text: string) => mockShare(text),
  clearPlanCopies: jest.fn(),
}));
jest.mock("@react-native-community/netinfo", () => ({
  __esModule: true,
  default: { addEventListener: () => () => undefined },
  NetInfoStateType: { none: "none" },
}));

const problem = (status: number, type: string, detail?: string) =>
  new ApiError(
    status,
    {
      ...{ type: `/problems#${type}`, title: type, status, requestId: "r1" },
      ...(detail ? { detail } : {}),
    },
    undefined,
  );
const plan = (id: string) => ({ id, goals: [], teams: [], readers: [] });

function setup() {
  const client = createQueryClient();
  // Node's timers do not take the 30 days: they would fire at once.
  const options = client.getDefaultOptions();
  client.setDefaultOptions({ ...options, queries: { ...options.queries, gcTime: 60_000 } });
  clients.push(client);
  registerOutbox(client, mockApi as unknown as ApiClient);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  /** What would be on the phone's disk now. */
  const kept = () =>
    client
      .getQueryCache()
      .getAll()
      .filter((q) => keptOnPhone(q) && q.state.data !== null && q.queryKey[0] === "development")
      .map((q) => q.queryKey.slice(1, 3).join(" "));
  return { client, wrapper, kept };
}

const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
});

beforeEach(() => {
  mockCall.mockReset();
  mockShare.mockClear();
  mockViewingAs = null;
  mockPlansOn = true;
  onlineManager.setOnline(true);
});

describe("the plan read last", () => {
  it("is kept with its follow-ups, and the one before it is not", async () => {
    mockCall.mockImplementation((_verb, path, { params }) => {
      const { planId } = (params as { path: { planId: string } }).path;
      return Promise.resolve({
        data: path.endsWith("/followups") ? { items: [], nextCursor: null } : plan(planId),
      });
    });
    const { wrapper, kept } = setup();
    const read = async (id: string) => {
      const view = renderHook(() => [useDevelopmentPlan(id), useFollowups(id)] as const, {
        wrapper,
      });
      await waitFor(() => expect(view.result.current.every((q) => q.isSuccess)).toBe(true));
      return view;
    };
    (await read(PLAN)).unmount();
    expect(kept().sort()).toEqual([`followups ${PLAN}`, `plan ${PLAN}`]);
    await read(OTHER);
    expect(kept().sort()).toEqual([`followups ${OTHER}`, `plan ${OTHER}`]);
  });

  it("has the club's templates with it, so that a follow-up can be begun without coverage", async () => {
    const items = [{ id: "m1", name: "Samtal", questions: ["Vad har gått bra?"] }];
    mockCall.mockResolvedValue({ data: { items } });
    const { wrapper, kept } = setup();
    const { result } = renderHook(() => useFollowupTemplates(PLAN, true), { wrapper });
    await waitFor(() => expect(result.current).toEqual(items));
    expect(kept()).toEqual([`templates ${PLAN}`]);
    // An older server has none.
    mockCall.mockRejectedValue(problem(404, "not-found"));
    const old = renderHook(() => useFollowupTemplates(OTHER, true), { wrapper });
    await waitFor(() => expect(mockCall).toHaveBeenCalledTimes(2));
    expect(old.result.current).toEqual([]);
  });

  it("is emptied when it is not there for the reader any more", async () => {
    mockCall.mockImplementation((_verb, path) =>
      Promise.resolve({
        data: path.endsWith("/followups")
          ? { items: [{ id: "f1", text: "Skjuter oftare" }], nextCursor: null }
          : plan(PLAN),
      }),
    );
    const { client, wrapper, kept } = setup();
    const { result } = renderHook(() => useDevelopmentPlan(PLAN), { wrapper });
    const list = renderHook(() => useFollowups(PLAN), { wrapper });
    await waitFor(() => expect(list.result.current.data?.pages[0]?.items).toHaveLength(1));
    list.unmount();
    // Read here, so that the hook answers when it changes.
    expect(result.current.data).toMatchObject({ id: PLAN });
    client.setQueryData(refusedKey(PLAN), { text: "Mina ord", goalId: null });
    mockCall.mockRejectedValue(problem(404, "not-found"));
    await act(() => result.current.refetch());
    await waitFor(() => expect(result.current.data).toBeNull());
    expect(result.current.isError).toBe(false);
    expect(kept()).toEqual([]);
    expect(
      JSON.stringify(
        client
          .getQueryCache()
          .getAll()
          .map((q) => q.state.data),
      ),
    ).not.toMatch(/Skjuter|Mina ord/);
  });

  it("stays when the network fails", async () => {
    mockCall.mockResolvedValueOnce({ data: plan(PLAN) });
    const { wrapper, kept } = setup();
    const { result } = renderHook(() => useDevelopmentPlan(PLAN), { wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());
    onlineManager.setOnline(false);
    void act(() => void result.current.refetch());
    expect(result.current.data).toMatchObject({ id: PLAN });
    expect(kept()).toEqual([`plan ${PLAN}`]);
  });
});

describe("a draft", () => {
  const draft = (expiresAt: string) => ({
    data: {
      draft: { text: "Bara mitt", goalId: null, savedAt: "2026-12-01T10:00:00Z", expiresAt },
    },
  });

  it("is never on the phone, and gone from memory with the screen", async () => {
    mockCall.mockResolvedValue(draft("2999-01-01T00:00:00Z"));
    const { client, wrapper, kept } = setup();
    const { result, unmount } = renderHook(() => useDraft(PLAN, true), { wrapper });
    await waitFor(() => expect(result.current.draft?.text).toBe("Bara mitt"));
    expect(kept()).toEqual([]);
    unmount();
    await waitFor(() => expect(client.getQueryCache().getAll()).toHaveLength(0));
  });

  it("is not shown after its 14 days, and not asked for by others than leaders", async () => {
    mockCall.mockResolvedValue(draft("2020-01-01T00:00:00Z"));
    const { wrapper } = setup();
    const { result } = renderHook(() => useDraft(PLAN, true), { wrapper });
    await waitFor(() => expect(result.current.asked).toBe(true));
    expect(result.current.draft).toBeNull();
    mockCall.mockClear();
    const other = renderHook(() => useDraft(OTHER, false), { wrapper });
    expect(other.result.current).toEqual({ asked: true, draft: null });
    expect(mockCall).not.toHaveBeenCalled();
  });
});

describe("a follow-up", () => {
  const write = {
    kind: "developmentFollowup" as const,
    planId: PLAN,
    followup: { clientId: CLIENT_ID, text: "Tio i rad", day: "2026-12-29", goalId: null },
  };

  it("waits for the network, and is sent with the same ID", async () => {
    mockCall.mockResolvedValue({ data: { id: "f1" } });
    const { wrapper } = setup();
    const { result } = renderHook(() => useOutbox(), { wrapper });
    onlineManager.setOnline(false);
    act(() => result.current(write));
    await act(() => Promise.resolve());
    expect(mockCall).not.toHaveBeenCalled();
    act(() => onlineManager.setOnline(true));
    await waitFor(() => expect(mockCall).toHaveBeenCalledTimes(1));
    const [verb, path, options] = mockCall.mock.calls[0]!;
    expect([verb, path]).toEqual(["POST", "/api/v1/development-plans/{planId}/followups"]);
    expect(options.body).toEqual(write.followup);
  });

  it.each([
    ["keeps its words when it is refused", problem(422, "validation"), true],
    ["is dropped when the plan is not there any more", problem(404, "not-found"), false],
  ])("%s", async (_what, error, keeps) => {
    mockCall.mockRejectedValue(error);
    const { client, wrapper } = setup();
    const { result } = renderHook(() => useOutbox(), { wrapper });
    act(() => result.current(write));
    await waitFor(() => expect(client.isMutating()).toBe(0));
    expect(client.getQueryData<RefusedFollowup>(refusedKey(PLAN))).toEqual(
      keeps ? { text: "Tio i rad", goalId: null } : undefined,
    );
  });
});

describe("the conversation", () => {
  const page = { items: [{ id: "m2" }, { id: "m1" }], nextCursor: null, unread: 2 };
  const answer = () =>
    mockCall.mockImplementation((_verb, path) =>
      Promise.resolve({ data: path.endsWith("/conversation") ? page : { id: PLAN } }),
    );

  it("is on the phone with the plan read last, and gone with it", async () => {
    answer();
    const { wrapper, kept } = setup();
    const { result } = renderHook(() => useConversation(PLAN), { wrapper });
    await waitFor(() => expect(result.current.data?.pages[0]).toEqual(page));
    expect(kept()).toEqual([`conversation ${PLAN}`]);
    mockCall.mockRejectedValue(problem(404, "not-found"));
    await act(() => result.current.refetch());
    expect(kept()).toEqual([]);
  });

  const useBoth = () => {
    const list = useConversation(PLAN);
    useReadConversation(PLAN, list.data?.pages[0] ?? null);
    return list.data?.pages[0]?.unread;
  };
  const puts = () => mockCall.mock.calls.filter(([verb]) => verb === "PUT");

  it("says once how far one has read", async () => {
    answer();
    const { wrapper } = setup();
    const { result } = renderHook(useBoth, { wrapper });
    await waitFor(() => expect(result.current).toBe(0));
    expect(puts()).toEqual([
      [
        "PUT",
        "/api/v1/development-plans/{planId}/conversation/read",
        { params: { path: { planId: PLAN } }, body: { messageId: "m2" } },
      ],
    ]);
  });

  it("says nothing of it as the child one is viewing as", async () => {
    answer();
    mockViewingAs = CHILD;
    const { wrapper } = setup();
    const { result } = renderHook(useBoth, { wrapper });
    await waitFor(() => expect(result.current).toBe(2));
    expect(puts()).toEqual([]);
  });

  it("a message waits for the network, and keeps its words when it is refused", async () => {
    mockCall.mockRejectedValue(problem(409, "conflict"));
    const { client, wrapper } = setup();
    const { result } = renderHook(() => useOutbox(), { wrapper });
    const message = { clientId: CLIENT_ID, text: "Hej", goalId: null };
    onlineManager.setOnline(false);
    act(() => result.current({ kind: "developmentMessage", planId: PLAN, message }));
    await act(() => Promise.resolve());
    expect(mockCall).not.toHaveBeenCalled();
    act(() => onlineManager.setOnline(true));
    await waitFor(() => expect(client.isMutating()).toBe(0));
    const [verb, path, options] = mockCall.mock.calls[0]!;
    expect([verb, path]).toEqual([
      "POST",
      "/api/v1/development-plans/{planId}/conversation/messages",
    ]);
    expect(options.body).toEqual(message);
    expect(client.getQueryData<RefusedFollowup>(refusedMessageKey(PLAN))).toEqual({
      text: "Hej",
      goalId: null,
    });
    expect(client.getQueryData(refusedKey(PLAN))).toBeUndefined();
  });
});

describe("other choices", () => {
  it("are tried at once and never sent later", async () => {
    mockCall.mockRejectedValue(new TypeError("Network request failed"));
    onlineManager.setOnline(false);
    const { wrapper } = setup();
    const { result } = renderHook(() => useChangePlan(PLAN), { wrapper });
    act(() => result.current.mutate({ end: true }));
    await waitFor(() => expect(result.current.isError).toBe(true));
    act(() => onlineManager.setOnline(true));
    await act(() => Promise.resolve());
    expect(mockCall).toHaveBeenCalledTimes(1);
  });

  it("decline and start answer an offer", async () => {
    mockCall.mockResolvedValue({ data: { id: PLAN } });
    const { wrapper } = setup();
    const { result } = renderHook(() => useAnswerOffer(), { wrapper });
    await act(async () => {
      expect(await result.current.mutateAsync({ decline: "o1" })).toBeNull();
    });
    expect(mockCall.mock.calls[0]![1]).toBe("/api/v1/me/development-plan-offers/{offerId}/decline");
  });

  it("a copy goes to the phone's own sheet", async () => {
    mockCall.mockResolvedValue({ data: "Min plan" });
    const { wrapper } = setup();
    const { result } = renderHook(() => useDownloadPlan(PLAN), { wrapper });
    await act(() => result.current.mutateAsync());
    expect(mockShare).toHaveBeenCalledWith("Min plan");
  });
});

describe("one's own and one's children's", () => {
  const mine = (as: string, items: unknown[]) => ({ data: { personId: "x", as, items } });

  it("leaves out those without anything, and says nothing of them", async () => {
    mockCall.mockImplementation((_verb, _path, { params }) =>
      (params as { query: { personId?: string } }).query.personId === CHILD
        ? Promise.resolve(mine("guardian", [{ clubId: "c1", offers: [] }]))
        : Promise.reject(problem(404, "not-found")),
    );
    const { wrapper } = setup();
    const { result } = renderHook(() => useMyDevelopment(), { wrapper });
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    expect(result.current.items[0]).toMatchObject({ person: { id: CHILD }, self: false });
    expect(result.current.error).toBeNull();
    // Oneself and the child one is a guardian of, nobody else.
    expect(mockCall).toHaveBeenCalledTimes(2);
  });

  it("asks once as the child one is viewing as, and nothing where the server has no plans", async () => {
    mockCall.mockResolvedValue(mine("guardian", []));
    mockViewingAs = CHILD;
    const { wrapper } = setup();
    const { result, unmount } = renderHook(() => useMyDevelopment(), { wrapper });
    await waitFor(() => expect(result.current.pending).toBe(false));
    expect(mockCall.mock.calls.map((c) => c[2])).toEqual([{ params: { query: {} } }]);
    unmount();
    mockCall.mockClear();
    mockPlansOn = false;
    renderHook(() => useMyDevelopment(), { wrapper: setup().wrapper });
    expect(mockCall).not.toHaveBeenCalled();
  });
});
