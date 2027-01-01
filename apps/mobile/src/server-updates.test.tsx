// SPDX-License-Identifier: AGPL-3.0-only
// Updates of the server in the app (P3.26 part E): what the two servers run,
// the button with its reason and its login, and a server that is away while
// it changes version. Of the rest of the server: what waits, and the way to
// the web, where it is done.

import { type ApiClient, ApiError } from "@laganda/api-client";
import { withFallback } from "@laganda/i18n";
import type { ServerMaintenance, ServerUpdates } from "@laganda/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { Linking } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import ServerUpdatesScreen from "./app/(app)/server-updates.tsx";

const mockGET = jest.fn();
const mockPOST = jest.fn();
const mockStepUp = jest.fn();
const mockApi = { GET: mockGET, POST: mockPOST } as unknown as ApiClient;
jest.mock("./state/session.tsx", () => ({
  useSession: () => ({ personId: "me", api: mockApi, stepUp: mockStepUp }),
}));
jest.mock("./server.ts", () => ({
  ...jest.requireActual<object>("./server.ts"),
  testServerUrl: "https://api.test.example",
}));
const openedUrl = jest.spyOn(Linking, "openURL");
const mockFetch = jest.fn();

const problem = (type: string, status: number) =>
  new ApiError(status, { type, title: type, status } as never, "r");
const release = (version: string, status: "ready" | "testing" | "unsigned") => ({
  version,
  releasedAt: "2026-12-01T10:00:00.000Z",
  notes: `Nytt i ${version}`,
  migrations: 2,
  large: version === "v1.2.0",
  status,
  commit: "ab".repeat(20),
  readyFrom: status === "testing" ? "2026-12-30T10:00:00.000Z" : null,
});
const updates = (more: Partial<ServerUpdates> = {}): ServerUpdates => ({
  host: { answers: true, onHold: false, reportedAt: "2026-12-28T10:00:00.000Z" },
  server: { version: "v1.0.0", followsMain: false, updatedAt: null, last: null },
  testServer: {
    answers: true,
    checkedAt: "2026-12-28T10:00:00.000Z",
    version: "sha-111111111111",
    updatedAt: null,
    last: null,
  },
  releases: [
    release("v1.3.0", "unsigned"),
    release("v1.2.0", "testing"),
    release("v1.1.0", "ready"),
  ],
  request: null,
  approval: { on: false, keys: [] },
  ...more,
});
const request = (more: object = {}) =>
  ({
    id: "01234567-89ab-7def-8123-456789abcdef",
    version: "v1.1.0",
    urgent: false,
    state: "waiting",
    step: null,
    refusal: null,
    createdAt: "2026-12-28T10:00:00.000Z",
    finishedAt: null,
    ...more,
  }) as NonNullable<ServerUpdates["request"]>;

const free = { available: true, blockedBy: null };
const maintenance = (more: Partial<ServerMaintenance> = {}): ServerMaintenance => ({
  host: { answers: true, reportedAt: "2026-12-28T10:00:00.000Z", turnedOn: true, busy: null },
  hold: "off",
  weekly: { state: "on", nextAt: "2027-01-03T04:50:00.000Z" },
  system: {
    name: "Ubuntu 24.04.1 LTS",
    part: "on",
    packages: { waiting: 7, security: 3, docker: 1, keptBack: 0, listsAt: null },
    restart: "needed",
    lastInstalledAt: null,
    bootedAt: "2026-12-20T10:00:00.000Z",
    byItself: { installs: true, restarts: false, restartsAt: null },
    restartBlockers: [],
  },
  actions: {
    refresh: free,
    weekly_on: { available: false, blockedBy: "already" },
    weekly_off: free,
    hold: free,
    release: { available: false, blockedBy: "already" },
    os_install: free,
    restart: free,
  },
  request: null,
  runs: [],
  ...more,
});

const wait = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));
/** Both questions of the screen: the versions, and the rest of the server. */
const answer = (value: ServerUpdates, rest: ServerMaintenance = maintenance()) =>
  mockGET.mockImplementation((path: string) =>
    Promise.resolve({ data: path.endsWith("/server-maintenance") ? rest : value }),
  );
const show = async () => {
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 0, left: 0, right: 0, bottom: 0 },
      }}
    >
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
          <ServerUpdatesScreen />
        </IntlProvider>
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
  await wait(50);
};

beforeEach(() => {
  jest.useFakeTimers();
  for (const mock of [mockGET, mockPOST, mockStepUp, mockFetch]) mock.mockReset();
  openedUrl.mockReset().mockResolvedValue(true);
  global.fetch = mockFetch;
  mockFetch.mockResolvedValue({
    ok: true,
    json: () => Promise.resolve({ version: "sha-222222222222" }),
  });
});
afterEach(() => jest.useRealTimers());

it("shows both servers, and asks the test server without a login", async () => {
  answer(updates());
  await show();
  expect(screen.getByText("Kör v1.0.0")).toBeTruthy();
  // What it says itself is newer than what the server saw.
  expect(screen.getByTestId("test-server-version")).toHaveTextContent("Kör sha-222222222222");
  const [url, options] = mockFetch.mock.calls[0] as [string, RequestInit];
  expect(url).toBe("https://api.test.example/api/v1/meta/test-server");
  expect(options.headers).toBeUndefined();
  expect(options.credentials).toBe("omit");
  // One without a signature cannot be chosen.
  expect(screen.queryByTestId("choose-v1.3.0")).toBeNull();
  expect(screen.getByTestId("choose-v1.2.0")).toBeTruthy();
});

it("says when the test server does not answer, and what it ran last", async () => {
  mockFetch.mockRejectedValue(new Error("network"));
  answer(updates());
  await show();
  expect(screen.getByTestId("test-server-silent")).toHaveTextContent(
    "Testservern svarar inte just nu. Senast körde den sha-111111111111.",
  );
});

it("says when there is no release, and when the server takes no updates", async () => {
  answer(updates({ releases: [], host: { answers: false, onHold: false, reportedAt: null } }));
  await show();
  expect(screen.getByText(/Det finns ingen nyare version/)).toBeTruthy();
  expect(screen.getByTestId("updates-off")).toHaveTextContent(/tjänsten på servern/i);
});

it("opens the web for a server that wants a passkey's yes", async () => {
  answer(updates({ approval: { on: true, keys: [] } }));
  await show();
  expect(screen.queryByTestId("choose-v1.1.0")).toBeNull();
  expect(screen.queryByTestId("approve-v1.3.0")).toBeNull();
  fireEvent.press(screen.getByTestId("approve-v1.1.0"));
  expect(openedUrl).toHaveBeenCalledWith(expect.stringMatching(/\/ops\/updates$/));
});

it("offers nothing while updates are paused or one is under way", async () => {
  answer(updates({ host: { answers: true, onHold: true, reportedAt: null } }));
  await show();
  expect(screen.queryByTestId("choose-v1.1.0")).toBeNull();
});

it("asks for an update with a reason, after a new login", async () => {
  answer(updates());
  mockPOST.mockRejectedValueOnce(problem("reauthentication-required", 403));
  mockStepUp.mockResolvedValue("done");
  await show();
  fireEvent.press(screen.getByTestId("choose-v1.1.0"));
  expect(
    screen.getByText("Servern går från v1.0.0 till v1.1.0. Den är borta en kort stund."),
  ).toBeTruthy();
  fireEvent.press(screen.getByTestId("start-v1.1.0"));
  await wait(50);
  mockPOST.mockResolvedValue({ data: request() });
  answer(updates({ request: request() }));
  fireEvent.press(screen.getByTestId("step-up-button"));
  await wait(50);
  expect(mockPOST).toHaveBeenCalledTimes(2);
  expect(mockPOST).toHaveBeenLastCalledWith("/api/v1/ops/server-updates", {
    body: { version: "v1.1.0", urgent: false, reason: "Vanlig uppdatering" },
  });
  expect(screen.getByTestId("update-request")).toHaveTextContent("Väntar på servern.");
  expect(screen.queryByTestId("choose-v1.1.0")).toBeNull();
});

it("wants a reason of one's own for an urgent one", async () => {
  answer(updates());
  await show();
  fireEvent.press(screen.getByTestId("choose-v1.2.0"));
  expect(screen.getByText(/rättar ett säkerhetsfel/)).toBeTruthy();
  fireEvent.press(screen.getByTestId("start-v1.2.0"));
  await wait(50);
  expect(mockPOST).not.toHaveBeenCalled();
  mockPOST.mockResolvedValue({ data: request({ version: "v1.2.0", urgent: true }) });
  fireEvent.changeText(screen.getByTestId("field-reason"), "Fel i inloggningen");
  fireEvent.press(screen.getByTestId("start-v1.2.0"));
  await wait(50);
  expect(mockPOST.mock.calls[0]).toEqual([
    "/api/v1/ops/server-updates",
    { body: { version: "v1.2.0", urgent: true, reason: "Fel i inloggningen" } },
  ]);
});

it("follows an update while the server is away, until it is done", async () => {
  answer(updates({ request: request({ state: "running", step: "migrating" }) }));
  await show();
  expect(screen.getByTestId("update-request")).toHaveTextContent("Ändrar databasen.");
  mockGET.mockRejectedValue(new Error("network"));
  await wait(5_100);
  expect(screen.getByText(/väntat medan den startar om/)).toBeTruthy();
  expect(screen.getByTestId("update-request")).toBeTruthy();
  const done = request({ state: "ok", finishedAt: "2026-12-28T10:05:00.000Z" });
  answer(
    updates({
      request: done,
      releases: [],
      server: { version: "v1.1.0", followsMain: false, updatedAt: null, last: null },
    }),
  );
  await wait(5_100);
  expect(screen.getByText("Kör v1.1.0")).toBeTruthy();
  expect(screen.getByTestId("update-request")).toHaveTextContent("Klart.");
  // And then it stops asking.
  const calls = mockGET.mock.calls.length;
  await wait(20_000);
  expect(mockGET.mock.calls.length).toBe(calls);
});

it("says what waits on the machine, and sends the rest to the web", async () => {
  answer(updates());
  await show();
  expect(screen.getByTestId("server-packages")).toHaveTextContent(
    "7 paket väntar på uppdatering, 3 av dem för säkerhet.",
  );
  expect(screen.getByTestId("server-restart")).toHaveTextContent(/behöver startas om/);
  expect(screen.queryByTestId("server-held")).toBeNull();
  expect(screen.queryByTestId("server-weekly-off")).toBeNull();
  // Nothing of it is done from the app.
  expect(screen.queryByText("Starta om servern")).toBeNull();
  fireEvent.press(screen.getByTestId("server-on-web"));
  expect(openedUrl).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/[^/]+\/ops\/updates$/));
});

it("says that updates are paused, and that the weekly ones are off", async () => {
  answer(updates(), maintenance({ hold: "console", weekly: { state: "off", nextAt: null } }));
  await show();
  expect(screen.getByTestId("server-held")).toHaveTextContent(/Uppdateringarna är pausade/);
  expect(screen.getByTestId("server-weekly-off")).toBeTruthy();
});

it("says nothing of a machine that has not been heard from", async () => {
  answer(
    updates(),
    maintenance({ host: { answers: false, reportedAt: null, turnedOn: false, busy: null } }),
  );
  await show();
  expect(screen.queryByTestId("server-packages")).toBeNull();
  expect(screen.queryByTestId("server-restart")).toBeNull();
  expect(screen.getByTestId("server-on-web")).toBeTruthy();
});

it("offers no version while the server restarts, and says that it is away", async () => {
  const restart = {
    id: "01234567-89ab-7def-8123-456789abcdee",
    action: "restart",
    version: null,
    state: "running",
    step: "restarting",
    refusal: null,
    createdAt: "2026-12-28T10:00:00.000Z",
    updatedAt: "2026-12-28T10:01:00.000Z",
    finishedAt: null,
  } as const;
  answer(updates(), maintenance({ request: restart }));
  await show();
  expect(screen.getByTestId("server-work")).toHaveTextContent(/Starta om servern/);
  expect(screen.queryByTestId("choose-v1.1.0")).toBeNull();
  mockGET.mockRejectedValue(new Error("network"));
  await wait(5_100);
  expect(screen.getByText(/väntat medan den startar om/)).toBeTruthy();
  answer(
    updates(),
    maintenance({ request: { ...restart, state: "ok", finishedAt: "2026-12-28T10:06:00.000Z" } }),
  );
  await wait(5_100);
  expect(screen.queryByTestId("server-work")).toBeNull();
  expect(screen.getByTestId("choose-v1.1.0")).toBeTruthy();
});

it("shows nothing to somebody the server refuses", async () => {
  mockGET.mockRejectedValue(problem("forbidden", 403));
  await show();
  expect(screen.queryByTestId("server-updates")).toBeNull();
});
