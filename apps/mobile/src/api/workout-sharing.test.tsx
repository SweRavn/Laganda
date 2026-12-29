// SPDX-License-Identifier: AGPL-3.0-only
// What a leader reads of others' workouts (P3.25 part D) never outlives the
// server's yes: not on the phone's disk, not in memory after the screen, and
// not behind an answer that did not come. One's own choices are kept to read,
// and a choice is never put aside to be sent later.
import { ApiError } from "@laganda/api-client";
import { onlineManager, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react-native";
import * as mockReact from "react";

import { createQueryClient, keptOnPhone } from "./query-client.ts";
import {
  useChangeSharing,
  useSharedWorkout,
  useSharedWorkouts,
  useTrainingShares,
} from "./workout-sharing.ts";

const TEAM = "0199a000-0000-7000-8000-0000000000b1";
const WORKOUT = "0199a000-0000-7000-8000-0000000000c1";
const mockGet = jest.fn<Promise<unknown>, [string, unknown]>();
const mockPut = jest.fn<Promise<unknown>, [string, unknown]>();
const mockApi = {
  GET: (path: string, options: unknown) => mockGet(path, options),
  PUT: (path: string, options: unknown) => mockPut(path, options),
};
jest.mock("../state/session.tsx", () => ({
  useSession: () => ({ api: mockApi, personId: "me", viewingAs: null }),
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
      .map((q) => q.queryKey.slice(0, 2));
  return { client, wrapper, keys };
}

beforeEach(() => {
  mockGet.mockReset();
  mockPut.mockReset();
  onlineManager.setOnline(true);
});

describe("others' workouts", () => {
  const page = { open: true, items: [{ id: WORKOUT }], nextCursor: null };

  it("are never written to the phone, and leave the memory with the screen", async () => {
    mockGet.mockResolvedValue({ data: page });
    const { client, wrapper, keys } = setup();
    const { result, unmount } = renderHook(() => useSharedWorkouts(TEAM, null), { wrapper });
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(1));
    expect(keys()).toEqual([]);
    unmount();
    await waitFor(() => expect(client.getQueryCache().getAll()).toHaveLength(0));
  });

  it("are asked for again when the screen is shown, and gone when the server says no", async () => {
    mockGet.mockResolvedValueOnce({ data: { id: WORKOUT } });
    const { wrapper } = setup();
    const { result } = renderHook(() => useSharedWorkout(TEAM, WORKOUT), { wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(mockGet).toHaveBeenCalledTimes(1);
    mockGet.mockRejectedValueOnce(notFound());
    act(() => mockFocus());
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data).toBeUndefined();
  });

  it("are gone also when no answer comes", async () => {
    mockGet.mockResolvedValueOnce({ data: page });
    const { wrapper } = setup();
    const { result } = renderHook(() => useSharedWorkouts(TEAM, null), { wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());
    mockGet.mockRejectedValueOnce(new TypeError("Network request failed"));
    act(() => mockFocus());
    await waitFor(() => expect(result.current.data).toBeUndefined());
  });
});

describe("one's own choices", () => {
  it("are kept on the phone, to read without coverage", async () => {
    mockGet.mockResolvedValue({ data: { personId: "me", canChoose: true, items: [] } });
    const { wrapper, keys } = setup();
    const { result } = renderHook(() => useTrainingShares(null), { wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(keys()).toEqual([["myTraining", "shares"]]);
  });

  it("fail at once without coverage, and are never sent later", async () => {
    onlineManager.setOnline(false);
    mockPut.mockRejectedValue(new TypeError("Network request failed"));
    const { client, wrapper } = setup();
    const { result } = renderHook(() => useChangeSharing(), { wrapper });
    act(() => result.current.mutate({ groupId: TEAM, personId: "me", share: { scope: "none" } }));
    await waitFor(() => expect(result.current.isError).toBe(true));
    act(() => onlineManager.setOnline(true));
    await act(() => client.resumePausedMutations());
    expect(mockPut).toHaveBeenCalledTimes(1);
  });
});
