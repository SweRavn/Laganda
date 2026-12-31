// SPDX-License-Identifier: AGPL-3.0-only
// What friends show and write (P3.25 part E) never outlives the server's yes:
// not on the phone's disk, not in memory after the screen, and not behind an
// answer that did not come. One's own list is kept to read; a guardian's is
// not. A code is in no cache once the screen is gone, and nothing is put
// aside to be sent later.
import { ApiError } from "@laganda/api-client";
import { onlineManager, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react-native";
import * as mockReact from "react";

import { createQueryClient, keptOnPhone } from "./query-client.ts";
import {
  useChangeFriends,
  useFriendCandidates,
  useFriendFeed,
  useFriendWorkout,
  useMakeFriendCode,
  useMyFriendComments,
  useTrainingFriends,
  useWorkoutFriends,
} from "./training-friends.ts";

const ID = "0199a000-0000-7000-8000-0000000000c1";
const mockGet = jest.fn<Promise<unknown>, [string, unknown]>();
const mockSend = jest.fn<Promise<unknown>, [string, unknown]>();
const mockApi = {
  GET: (path: string, options: unknown) => mockGet(path, options),
  PUT: (path: string, options: unknown) => mockSend(path, options),
  POST: (path: string, options: unknown) => mockSend(path, options),
  DELETE: (path: string, options: unknown) => mockSend(path, options),
};
let mockViewingAs: string | null = null;
jest.mock("../state/session.tsx", () => ({
  useSession: () => ({ api: mockApi, personId: "me", viewingAs: mockViewingAs }),
}));
jest.mock("@react-native-community/netinfo", () => ({
  __esModule: true,
  default: { addEventListener: () => () => undefined },
  NetInfoStateType: { none: "none" },
}));
let mockFocus: () => void = () => undefined;
jest.mock("expo-router", () => ({
  useFocusEffect: (run: () => void) => {
    mockReact.useEffect(() => {
      mockFocus = run;
      run();
    }, [run]);
  },
}));

const notFound = () =>
  new ApiError(
    404,
    { type: "/problems#not-found", title: "Not found", status: 404, requestId: "r1" },
    undefined,
  );

function setup() {
  const client = createQueryClient();
  const wrapper = ({ children }: { children: mockReact.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const keys = () =>
    client
      .getQueryCache()
      .getAll()
      .filter(keptOnPhone)
      .map((q) => q.queryKey.slice(0, 3));
  return { client, wrapper, keys };
}

beforeEach(() => {
  mockViewingAs = null;
  mockGet.mockReset();
  mockSend.mockReset();
  onlineManager.setOnline(true);
});

describe("what friends show and write", () => {
  const page = { items: [{ id: ID }], nextCursor: null };

  it.each([
    ["the feed", () => useFriendFeed(null, null), page],
    ["a friend's workout", () => useFriendWorkout(ID, null), { id: ID, comments: [] }],
    ["one's own workout as friends have it", () => useWorkoutFriends(ID, true), { threads: [] }],
    ["one's own comments", () => useMyFriendComments(), page],
    ["those one may ask", () => useFriendCandidates(ID), page],
    ["a child's friends", () => useTrainingFriends("child"), { friends: [] }],
  ] as [string, () => { data: unknown }, unknown][])(
    "%s: never written to the phone, and leaves the memory with the screen",
    async (_, use, answer) => {
      mockGet.mockResolvedValue({ data: answer });
      const { client, wrapper, keys } = setup();
      const { result, unmount } = renderHook(use, { wrapper });
      await waitFor(() => expect(result.current.data).toBeDefined());
      expect(keys()).toEqual([]);
      unmount();
      await waitFor(() => expect(client.getQueryCache().getAll()).toHaveLength(0));
    },
  );

  it.each([
    ["no", notFound()],
    ["nothing", new TypeError("Network request failed")],
  ])(
    "is asked for again when the screen is shown, and gone when %s is the answer",
    async (_, e) => {
      mockGet.mockResolvedValueOnce({ data: { id: ID } });
      const { wrapper } = setup();
      const { result } = renderHook(() => useFriendWorkout(ID, null), { wrapper });
      await waitFor(() => expect(result.current.data).toBeDefined());
      expect(mockGet).toHaveBeenCalledTimes(1);
      mockGet.mockRejectedValueOnce(e);
      act(() => mockFocus());
      await waitFor(() => expect(result.current.isError).toBe(true));
      expect(result.current.data).toBeUndefined();
    },
  );

  it("is not asked for on a workout when friends are off", () => {
    const { wrapper } = setup();
    renderHook(() => useWorkoutFriends(ID, false), { wrapper });
    act(() => mockFocus());
    act(() => mockFocus());
    expect(mockGet).not.toHaveBeenCalled();
  });
});

describe("one's own friends", () => {
  it("are kept on the phone, to read without coverage", async () => {
    mockGet.mockResolvedValue({ data: { personId: "me", friends: [] } });
    const { wrapper, keys } = setup();
    const { result } = renderHook(() => useTrainingFriends(null), { wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(keys()).toEqual([["myTraining", "friends", "me"]]);
  });

  it("are not when a guardian looks as the child", async () => {
    mockViewingAs = "child";
    mockGet.mockResolvedValue({ data: { personId: "child", friends: [] } });
    const { wrapper, keys } = setup();
    const { result } = renderHook(() => useTrainingFriends(null), { wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(keys()).toEqual([]);
  });

  it("change at once or not at all, and never later", async () => {
    onlineManager.setOnline(false);
    mockSend.mockRejectedValue(new TypeError("Network request failed"));
    const { client, wrapper } = setup();
    const { result } = renderHook(() => useChangeFriends(), { wrapper });
    act(() => result.current.mutate({ kind: "ask", personId: ID }));
    await waitFor(() => expect(result.current.isError).toBe(true));
    act(() => onlineManager.setOnline(true));
    await act(() => client.resumePausedMutations());
    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  it("a code is in no cache when its screen is gone", async () => {
    mockSend.mockResolvedValue({ data: { code: "secret", expiresAt: "2026-12-16T10:00:00Z" } });
    const { client, wrapper } = setup();
    const { result, unmount } = renderHook(() => useMakeFriendCode(), { wrapper });
    act(() => result.current.mutate());
    await waitFor(() => expect(result.current.data?.code).toBe("secret"));
    expect(
      JSON.stringify(
        client
          .getQueryCache()
          .getAll()
          .map((q) => q.state.data),
      ),
    ).not.toContain("secret");
    unmount();
    await waitFor(() => expect(client.getMutationCache().getAll()).toHaveLength(0));
  });
});
