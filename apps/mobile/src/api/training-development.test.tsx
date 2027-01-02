// SPDX-License-Identifier: AGPL-3.0-only
// One's own figures over time on the phone (P3.38 part D;
// docs/dpia-my-training.md, section 15): kept in the account's store like the
// rest of "Min träning", and gone when it is turned off, when the server says
// that it is not there, and when the consent to "Min träning" is taken back.
// At logout the account's whole store is deleted (cache/account-cache.test.ts).
// Never asked for while acting on behalf of a child.
import { ApiError } from "@laganda/api-client";
import { onlineManager, type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";

import { useChangeTraining } from "./my-training.ts";
import { createQueryClient, keptOnPhone } from "./query-client.ts";
import {
  useChangeDevelopment,
  useDevelopmentOn,
  useExerciseDevelopment,
  useFormDevelopment,
  useTrainingDevelopment,
} from "./training-development.ts";

const EXERCISE = "0199a000-0000-7000-8000-0000000000e1";
const mockGet = jest.fn<Promise<unknown>, [string, unknown]>();
const mockPut = jest.fn<Promise<unknown>, [string, unknown]>();
const mockDelete = jest.fn<Promise<unknown>, [string, unknown]>();
const mockApi = {
  GET: (path: string, options: unknown) => mockGet(path, options),
  PUT: (path: string, options: unknown) => mockPut(path, options),
  DELETE: (path: string, options: unknown) => mockDelete(path, options),
};
let mockViewing: string | null = null;
jest.mock("../state/session.tsx", () => ({
  useSession: () => ({ api: mockApi, personId: "me", viewingAs: mockViewing }),
}));
jest.mock("@react-native-community/netinfo", () => ({
  __esModule: true,
  default: { addEventListener: () => () => undefined },
  NetInfoStateType: { none: "none" },
}));
jest.mock("expo-router", () => ({ useFocusEffect: () => undefined }));
jest.mock("../cache/account-cache.ts", () => ({ dropWorkoutDrafts: jest.fn() }));
jest.mock("./programme-outbox.ts", () => ({ forgetProgrammesOf: jest.fn() }));
jest.mock("./given-programmes.ts", () => ({ offersQuery: jest.fn() }));

const notFound = () =>
  new ApiError(
    404,
    { type: "/problems#not-found", title: "Not found", status: 404, requestId: "r1" },
    undefined,
  );

const choice = { on: true, chosenAt: "2027-01-02T10:00:00Z", textVersion: 1, forms: ["run"] };
const run = {
  form: "run",
  figure: "pace",
  longest: { distanceM: 21_098, workoutId: "w1" },
  shortest: [],
  months: [],
};
const squat = { exerciseId: EXERCISE, heaviest: null, mostTimes: [] };
const OVERVIEW = ["myTraining", "me", "2026-12-28", "2027-01-04", "Europe/Stockholm", "me", "self"];

const clients: QueryClient[] = [];
afterEach(() => {
  for (const client of clients.splice(0)) client.clear();
});

function setup() {
  const client = createQueryClient();
  clients.push(client);
  // The 30 days of the app do not fit in one of Node's timers, which would forget at once.
  client.setDefaultOptions({
    queries: { ...client.getDefaultOptions().queries, gcTime: 24 * 60 * 60 * 1000 },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, wrapper };
}

/** What is on the phone of the choice and the figures, with data. */
const kept = (client: QueryClient) =>
  client
    .getQueryCache()
    .findAll({ queryKey: ["myTraining", "development"] })
    .filter((q) => q.state.data !== null && q.state.data !== undefined)
    .map((q) => q.queryKey[2]);

/** The choice, one form and one exercise, read and then left. */
async function filled(client: QueryClient, wrapper: ReturnType<typeof setup>["wrapper"]) {
  client.setQueryData(OVERVIEW, { personId: "me", workouts: [], development: { on: true } });
  mockGet.mockImplementation((path) =>
    Promise.resolve({
      data: path.endsWith("/{form}") ? run : path.includes("/exercises/") ? squat : choice,
    }),
  );
  const all = renderHook(
    () => ({
      choice: useTrainingDevelopment(),
      form: useFormDevelopment("run"),
      exercise: useExerciseDevelopment(EXERCISE, true),
    }),
    { wrapper },
  );
  await waitFor(() => expect(kept(client).sort()).toEqual(["choice", "exercise", "form"]));
  return all;
}

beforeEach(() => {
  mockGet.mockReset();
  mockPut.mockReset().mockResolvedValue({});
  mockDelete.mockReset().mockResolvedValue({});
  mockViewing = null;
  onlineManager.setOnline(true);
});

describe("one's own figures over time", () => {
  it("are kept with the rest of My training, in the store that logout deletes", async () => {
    const { client, wrapper } = setup();
    const { result } = await filled(client, wrapper);
    expect(result.current.form.data).toEqual(run);
    const queries = client.getQueryCache().findAll({ queryKey: ["myTraining", "development"] });
    expect(queries).toHaveLength(3);
    // Under the key of My training, which is written to the account's encrypted store only.
    expect(queries.every((q) => q.queryKey[0] === "myTraining" && keptOnPhone(q))).toBe(true);
    expect(queries.every((q) => q.queryKey.slice(-2).join() === "me,self")).toBe(true);
  });

  it("are gone from the phone at once when it is turned off, before the server answers", async () => {
    const { client, wrapper } = setup();
    const shown = await filled(client, wrapper);
    shown.unmount();
    let answer: (value: unknown) => void = () => undefined;
    mockDelete.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { result } = renderHook(() => useChangeDevelopment(), { wrapper });
    act(() => result.current.mutate({ on: false }));
    await waitFor(() => expect(mockDelete).toHaveBeenCalledTimes(1));
    expect(kept(client)).toEqual(["choice"]);
    mockGet.mockResolvedValue({ data: { ...choice, on: false, forms: [] } });
    await act(async () => {
      answer({});
      await Promise.resolve();
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.getQueryData(OVERVIEW)).toMatchObject({ development: { on: false } });
    expect(
      client.getQueryCache().findAll({ queryKey: ["myTraining", "development", "form"] }),
    ).toEqual([]);
  });

  it("are gone when the server says that it is not there, whatever the reason", async () => {
    const { client, wrapper } = setup();
    const { result } = await filled(client, wrapper);
    // Under 16 after a corrected birth date, turned off elsewhere, or the function is off.
    mockGet.mockRejectedValue(notFound());
    await act(() => result.current.form.refetch());
    await waitFor(() => expect(kept(client)).toEqual([]));
    await waitFor(() => expect(result.current.form.data).toBeNull());
    expect(result.current.choice.data).toBeNull();
    expect(result.current.exercise).toBeNull();
    expect(result.current.form.isError).toBe(false);
  });

  it("stay when no answer comes: they are one's own, read without coverage", async () => {
    const { client, wrapper } = setup();
    const { result } = await filled(client, wrapper);
    mockGet.mockRejectedValue(new TypeError("Network request failed"));
    await act(() => result.current.form.refetch());
    expect(result.current.form.data).toEqual(run);
    expect(kept(client).sort()).toEqual(["choice", "exercise", "form"]);
  });

  it("are gone when the consent to My training is taken back", async () => {
    const { client, wrapper } = setup();
    const shown = await filled(client, wrapper);
    shown.unmount();
    const { result } = renderHook(() => useChangeTraining(), { wrapper });
    act(() => result.current.mutate({ consent: false, personId: "me" }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.getQueryCache().findAll({ queryKey: ["myTraining", "development"] })).toEqual([]);
  });

  it("are never asked for while acting on behalf of a child, and nothing is shown", async () => {
    const { client, wrapper } = setup();
    const shown = await filled(client, wrapper);
    shown.unmount();
    mockGet.mockClear();
    mockViewing = "0199a000-0000-7000-8000-000000000009";
    const { result } = renderHook(
      () => ({
        choice: useTrainingDevelopment(),
        form: useFormDevelopment("run"),
        exercise: useExerciseDevelopment(EXERCISE, true),
        on: useDevelopmentOn(),
      }),
      { wrapper },
    );
    await act(() => Promise.resolve());
    expect(result.current.choice.data).toBeNull();
    expect(result.current.form.data).toBeNull();
    expect(result.current.exercise).toBeNull();
    expect(result.current.on).toBe(false);
    expect(mockGet).not.toHaveBeenCalled();
  });

  it("asks for an exercise's figures only while one's own overview says that it is on", async () => {
    const { client, wrapper } = setup();
    client.setQueryData(OVERVIEW, { personId: "me", workouts: [], development: { on: false } });
    const { result, rerender } = renderHook(() => useExerciseDevelopment(EXERCISE, true), {
      wrapper,
    });
    await act(() => Promise.resolve());
    expect(result.current).toBeNull();
    expect(mockGet).not.toHaveBeenCalled();
    // An overview without the word, as for somebody under 16 or from an older server.
    client.setQueryData(OVERVIEW, { personId: "me", workouts: [], development: null });
    rerender({});
    expect(result.current).toBeNull();
    expect(mockGet).not.toHaveBeenCalled();
  });

  it("sends the version of the text that was shown, at once or not at all", async () => {
    const { client, wrapper } = setup();
    client.setQueryData(OVERVIEW, { personId: "me", workouts: [], development: { on: false } });
    mockGet.mockResolvedValue({ data: choice });
    const { result } = renderHook(() => useChangeDevelopment(), { wrapper });
    act(() => result.current.mutate({ on: true, textVersion: 1 }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(mockPut).toHaveBeenCalledWith("/api/v1/me/training/development", {
      body: { textVersion: 1 },
    });
    expect(client.getQueryData(OVERVIEW)).toMatchObject({ development: { on: true } });

    onlineManager.setOnline(false);
    mockPut.mockClear().mockRejectedValue(new TypeError("Network request failed"));
    const offline = renderHook(() => useChangeDevelopment(), { wrapper });
    act(() => offline.result.current.mutate({ on: true, textVersion: 1 }));
    await waitFor(() => expect(offline.result.current.isError).toBe(true));
    act(() => onlineManager.setOnline(true));
    await act(() => client.resumePausedMutations());
    expect(mockPut).toHaveBeenCalledTimes(1);
  });
});
