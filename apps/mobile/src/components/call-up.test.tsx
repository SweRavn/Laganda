// SPDX-License-Identifier: AGPL-3.0-only
// Who is called up, in the app (ADR 0101): a series' sessions one at a time
// with the people under them, the standing call-up, the guests apart, and
// the call-up list of a new activity.
import { withFallback } from "@laganda/i18n";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { ReactElement } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import SeriesCallUpScreen from "../app/(app)/activities/series/[activityId].tsx";
import { ActivityForm } from "./activity-form.tsx";
import { newActivityValues } from "./activity-logic.ts";
import { CallUpToggles } from "./call-up.tsx";

const FIRST = "0199d2a0-0000-7000-8000-000000000001";
const SECOND = "0199d2a0-0000-7000-8000-000000000002";
const SERIES = "0199d2a0-0000-7000-8000-0000000000aa";
const GROUP = "0199d2a0-0000-7000-8000-0000000000bb";

const mockPush = jest.fn();
jest.mock("expo-router", () => ({
  Stack: { Screen: () => null },
  router: { push: (href: string): void => void mockPush(href) },
  useLocalSearchParams: () => ({ activityId: "0199d2a0-0000-7000-8000-000000000001" }),
  useFocusEffect: () => undefined,
}));
const mockApi = { GET: jest.fn(), PUT: jest.fn() };
jest.mock("../state/session.tsx", () => ({
  useSession: () => ({ status: "signedIn", personId: "me", viewingAs: null, api: mockApi }),
}));
jest.mock("./protect-screen.ts", () => ({ useProtectScreen: () => undefined }));
jest.mock("../app/+not-found.tsx", () => ({ __esModule: true, default: () => null }));

const person = (id: string) => ({
  id,
  displayName: id,
  givenName: id,
  familyName: "Berg",
  picture: null,
  protected: false,
});
const session = (activityId: string, day: string, elsa: boolean) => ({
  activityId,
  startsAt: `2027-01-${day}T17:00:00Z`,
  status: "scheduled",
  callUpSentAt: null,
  callUpGoesOutAt: `2027-01-0${Number(day) - 3}T17:00:00Z`,
  announced: false,
  detached: false,
  inviteesOnly: true,
  cells: [
    { personId: "Alva", calledUp: true, override: null },
    { personId: "Elsa", calledUp: elsa, override: elsa ? null : "removed" },
    { personId: "Wilma", calledUp: true, override: null },
  ],
});
const series = {
  seriesId: SERIES,
  inviteesOnly: true,
  followsGroups: true,
  people: [
    { person: person("Alva"), inSeries: true, guest: false },
    { person: person("Elsa"), inSeries: true, guest: false },
    { person: person("Wilma"), inSeries: true, guest: true },
  ],
  sessions: [session(FIRST, "05", true), session(SECOND, "12", false)],
  nextCursor: null,
};
const invitees = {
  activityId: FIRST,
  inviteesOnly: false,
  followsGroups: true,
  candidates: [
    { person: person("Alva"), invited: false, guest: false },
    { person: person("Wilma"), invited: false, guest: true },
  ],
  invitedCount: 0,
  callUpSentAt: null,
  callUpGoesOutAt: "2027-01-02T17:00:00Z",
  announced: false,
  editable: true,
  seriesId: SERIES,
};
const answers: Record<string, unknown> = {
  "/api/v1/activities/{activityId}": {
    id: FIRST,
    seriesId: SERIES,
    title: "Träning",
    timeZone: "Europe/Stockholm",
    canManage: true,
    groups: [{ id: GROUP, name: "F2017" }],
  },
  "/api/v1/activities/{activityId}/invitees": invitees,
  "/api/v1/activity-series/{seriesId}/invitees": series,
  "/api/v1/groups/{groupId}/callable-people": {
    items: [{ person: person("Nora"), groups: [{ id: GROUP, name: "Minivolley" }] }],
  },
};

let client: QueryClient;
const show = (what: ReactElement) =>
  render(
    <QueryClientProvider client={client}>
      <SafeAreaProvider
        initialMetrics={{
          frame: { x: 0, y: 0, width: 390, height: 844 },
          insets: { top: 0, left: 0, right: 0, bottom: 0 },
        }}
      >
        <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
          {what}
        </IntlProvider>
      </SafeAreaProvider>
    </QueryClientProvider>,
  );

beforeEach(() => {
  mockPush.mockReset();
  mockApi.GET.mockReset().mockImplementation((path: string) =>
    Promise.resolve({ data: answers[path], response: { ok: true, status: 200 } }),
  );
  mockApi.PUT.mockReset().mockResolvedValue({ data: {}, response: { ok: true, status: 200 } });
  client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { gcTime: Infinity },
    },
  });
});
afterEach(() => {
  client.clear();
  onlineManager.setOnline(true);
});

describe("a series' call-up", () => {
  it("shows one session at a time with its people, and changes only that one", async () => {
    show(<SeriesCallUpScreen />);
    expect(await screen.findByTestId(`series-session-${FIRST}`)).toBeTruthy();
    expect(screen.getByTestId("callup-goes-out").props.children).toContain("Kallelsen går ut");
    fireEvent.press(screen.getByTestId("series-next"));
    expect(await screen.findByTestId(`series-session-${SECOND}`)).toBeTruthy();
    expect(screen.getByText("undantag")).toBeTruthy();
    fireEvent.press(screen.getByTestId("callup-toggle-Elsa"));
    await waitFor(() => expect(mockApi.PUT).toHaveBeenCalled());
    expect(mockApi.PUT).toHaveBeenCalledWith(
      "/api/v1/activities/{activityId}/invitees/{personId}",
      {
        params: { path: { activityId: SECOND, personId: "Elsa" } },
        body: { calledUp: true },
      },
    );
  });

  it("changes the standing call-up, and who joins later", async () => {
    show(<SeriesCallUpScreen />);
    fireEvent.press(await screen.findByTestId("series-callup-part-standing"));
    fireEvent.press(await screen.findByTestId("callup-toggle-Wilma"));
    await waitFor(() => expect(mockApi.PUT).toHaveBeenCalledTimes(1));
    expect(mockApi.PUT).toHaveBeenLastCalledWith(
      "/api/v1/activity-series/{seriesId}/invitees/{personId}",
      {
        params: { path: { seriesId: SERIES, personId: "Wilma" } },
        body: { calledUp: false },
      },
    );
    await waitFor(() => {
      fireEvent.press(screen.getByTestId("call-up-mode-picked"));
      expect(mockApi.PUT).toHaveBeenCalledTimes(2);
    });
    expect(mockApi.PUT).toHaveBeenLastCalledWith("/api/v1/activity-series/{seriesId}/invitees", {
      params: { path: { seriesId: SERIES } },
      body: { inviteesOnly: true, followsGroups: false },
    });
  });

  it("is seen without coverage, and says what needs a connection", async () => {
    show(<SeriesCallUpScreen />);
    await screen.findByTestId(`series-session-${FIRST}`);
    screen.unmount();
    onlineManager.setOnline(false);
    show(<SeriesCallUpScreen />);
    expect(screen.getByTestId(`series-session-${FIRST}`)).toBeTruthy();
    fireEvent.press(screen.getByTestId("callup-toggle-Alva"));
    expect(mockApi.PUT).not.toHaveBeenCalled();
  });
});

it("an activity's guests are apart and off until called up", async () => {
  show(<CallUpToggles activityId={FIRST} groupId={GROUP} timeZone="Europe/Stockholm" />);
  fireEvent.press(await screen.findByText(/^Kallelse/));
  expect(await screen.findByTestId("callup-guests")).toBeTruthy();
  fireEvent.press(screen.getByTestId("callup-toggle-Wilma"));
  await waitFor(() => expect(mockApi.PUT).toHaveBeenCalled());
  expect(mockApi.PUT).toHaveBeenCalledWith("/api/v1/activities/{activityId}/invitees/{personId}", {
    params: { path: { activityId: FIRST, personId: "Wilma" } },
    body: { calledUp: true },
  });
  fireEvent.press(screen.getByTestId("callup-series"));
  expect(mockPush).toHaveBeenCalledWith(`/activities/series/${FIRST}`);
});

it("a new activity has the players ticked, not the guests, and finds others of the club", async () => {
  const onSubmit = jest.fn();
  const titles = { training: "Träning", match: "Match", meeting: "Möte", other: "Övrigt" };
  show(
    <ActivityForm
      clubId={GROUP}
      groupId={GROUP}
      initial={newActivityValues(new Date("2027-01-01T10:00:00Z"), "Europe/Stockholm", titles)}
      timeZone="Europe/Stockholm"
      locations={[]}
      players={[person("Alva"), person("Elsa")]}
      guests={[person("Wilma")]}
      submitLabel="Skapa"
      busy={false}
      error={null}
      onSubmit={onSubmit}
    />,
  );
  const state = (id: string) =>
    screen.getByTestId(`call-up-${id}`).props.accessibilityState as { checked: boolean };
  expect([state("Alva").checked, state("Wilma").checked]).toEqual([true, false]);
  fireEvent.press(screen.getByTestId("call-up-Elsa"));
  fireEvent.changeText(screen.getByTestId("field-call-up-search"), "nor");
  fireEvent.press(await screen.findByTestId("call-up-Nora"));
  fireEvent.changeText(screen.getByTestId("field-call-up-search"), "");
  // Still there, and ticked.
  expect(state("Nora").checked).toBe(true);
  fireEvent.press(screen.getByTestId("activity-submit"));
  expect(onSubmit).toHaveBeenCalledWith(expect.anything(), {
    notCalledUp: ["Elsa"],
    alsoCalledUp: ["Nora"],
  });
});

it("a section's new activity asks whom it is for, instead of a list of people (ADR 0101)", () => {
  const onSubmit = jest.fn();
  const titles = { training: "Träning", match: "Match", meeting: "Möte", other: "Övrigt" };
  show(
    <ActivityForm
      clubId={GROUP}
      initial={newActivityValues(new Date("2027-01-01T10:00:00Z"), "Europe/Stockholm", titles)}
      timeZone="Europe/Stockholm"
      locations={[]}
      section={{ name: "Fotboll", groups: [{ id: "red", name: "Röd", depth: 1 }] }}
      submitLabel="Skapa"
      busy={false}
      error={null}
      onSubmit={onSubmit}
    />,
  );
  expect(screen.getByText("Alla i Fotboll")).toBeTruthy();
  expect(screen.queryByTestId("section-group-red")).toBeNull();
  fireEvent.press(screen.getByTestId("section-reach-chosen"));
  // Some of the groups, and none is ticked.
  fireEvent.press(screen.getByTestId("activity-submit"));
  expect(onSubmit).not.toHaveBeenCalled();
  fireEvent.press(screen.getByTestId("section-group-red"));
  fireEvent.press(screen.getByTestId("activity-submit"));
  expect(onSubmit).toHaveBeenCalledWith(
    expect.objectContaining({ reach: "chosen", groupIds: ["red"] }),
    {},
  );
});

it("a large section's call-up comes a page at a time", async () => {
  mockApi.GET.mockImplementation((path: string, options: { params: { query?: object } }) =>
    Promise.resolve({
      data: path.endsWith("/activities/{activityId}/invitees")
        ? "cursor" in (options.params.query ?? {})
          ? { ...invitees, candidates: [{ person: person("Nils"), invited: false, guest: false }] }
          : { ...invitees, nextCursor: "Wilma" }
        : answers[path],
      response: { ok: true, status: 200 },
    }),
  );
  show(<CallUpToggles activityId={FIRST} groupId={GROUP} timeZone="Europe/Stockholm" />);
  fireEvent.press(await screen.findByText(/^Kallelse/));
  fireEvent.press(await screen.findByTestId("callup-more"));
  expect(await screen.findByTestId("callup-toggle-Nils")).toBeTruthy();
  expect(screen.getByTestId("callup-toggle-Alva")).toBeTruthy();
  expect(screen.queryByTestId("callup-more")).toBeNull();
});
