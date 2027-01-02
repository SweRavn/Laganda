// SPDX-License-Identifier: AGPL-3.0-only
// P3.34 part B: the bell and help in the schedule's header, and "3 väntar på
// ditt svar" from the schedule on the phone, without the network.

import type { ApiClient } from "@laganda/api-client";
import { withFallback } from "@laganda/i18n";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { Dimensions, StyleSheet } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import { registerOutbox } from "./api/outbox.ts";

const ME = "0199a000-0000-7000-8000-000000000001";
const ELSA = "0199a000-0000-7000-8000-000000000003";
const OSKAR = "0199a000-0000-7000-8000-000000000004";

interface HeaderOptions {
  headerRight: () => ReactNode;
  headerTitleContainerStyle: { maxWidth: number };
}
const mockPush = jest.fn();
const mockHeader: HeaderOptions[] = [];
jest.mock("expo-router", () => ({
  Tabs: {
    Screen: ({ options }: { options: HeaderOptions }) => {
      mockHeader.push(options);
      return null;
    },
  },
  router: { push: (href: string) => mockPush(href) as unknown },
}));
jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn() }));
const mockPUT = jest.fn();
const mockApi = {
  // No answer at all: everything shown is from the phone.
  GET: jest.fn(() => new Promise(() => undefined)),
  PUT: mockPUT,
} as unknown as ApiClient;
let mockViewingAs: string | null = null;
jest.mock("./state/session.tsx", () => ({
  useSession: () => ({
    personId: "0199a000-0000-7000-8000-000000000001",
    viewingAs: mockViewingAs,
    api: mockApi,
  }),
}));

const person = (id: string, name: string) => ({
  id,
  displayName: name,
  givenName: name,
  familyName: "Berg",
  picture: null,
});
const PEOPLE = [person(ME, "Anna"), person(ELSA, "Elsa"), person(OSKAR, "Oskar")];
type Answers = Record<string, "attending" | "not_attending" | null>;
const entry = (activityId: string, day: number, answers: Answers, more = {}) => ({
  activityId,
  club: { id: "c1", name: "Strandviken", timeZone: "Europe/Stockholm" },
  kind: "match",
  title: `Match ${activityId}`,
  status: "scheduled",
  cancelledReason: null,
  startsAt: `2099-01-${10 + day}T10:00:00Z`,
  endsAt: `2099-01-${10 + day}T12:00:00Z`,
  allDay: false,
  meetAt: null,
  place: null,
  groups: [],
  people: PEOPLE.filter((p) => p.id in answers),
  changed: false,
  changedAt: "2099-01-01T00:00:00Z",
  responseMode: "requested",
  respondBy: null,
  responses: Object.entries(answers).map(([personId, status]) => ({
    personId,
    status,
    canRespond: true,
  })),
  ...more,
});

let client: QueryClient;
const wrap = (node: ReactNode) => (
  <SafeAreaProvider
    initialMetrics={{
      frame: { x: 0, y: 0, width: 320, height: 640 },
      insets: { top: 0, left: 0, right: 0, bottom: 0 },
    }}
  >
    <QueryClientProvider client={client}>
      <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
        {node}
      </IntlProvider>
    </QueryClientProvider>
  </SafeAreaProvider>
);
const settle = () => act(() => jest.advanceTimersByTimeAsync(50));
const open = async (items: unknown[], viewer = "self") => {
  client.setQueryData(["schedule", ME, viewer], { items, nextCursor: null, people: PEOPLE });
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- after the mocks
  const { default: Schedule } = require("./app/(app)/(tabs)/schedule.tsx") as {
    default: () => ReactNode;
  };
  const view = render(wrap(<Schedule />));
  await settle();
  return () => {
    view.rerender(wrap(<Schedule />));
    return settle();
  };
};
const press = async (id: string) => {
  fireEvent.press(screen.getByTestId(id));
  await settle();
};
const rows = () =>
  screen
    .queryAllByTestId(/^schedule-item-[^-]+$/)
    .map((node) => (node.props.testID as string).replace("schedule-item-", ""));
const says = () => screen.getByTestId("schedule-waiting").props.accessibilityLabel as string;

beforeEach(() => {
  jest.useFakeTimers();
  mockViewingAs = null;
  mockHeader.length = 0;
  mockPush.mockClear();
  mockPUT.mockReset().mockReturnValue(new Promise(() => undefined));
  client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { gcTime: Infinity },
    },
  });
  registerOutbox(client, mockApi);
  onlineManager.setOnline(false);
});
afterEach(() => {
  client.clear();
  onlineManager.setOnline(true);
  jest.useRealTimers();
});

describe("what waits for an answer", () => {
  const items = () => [
    entry("a", 0, { [ELSA]: null }),
    entry("b", 1, { [ELSA]: "attending", [ME]: "not_attending" }),
    entry("c", 2, { [ELSA]: null, [OSKAR]: null }),
    entry("d", 3, { [OSKAR]: null }),
    entry("training", 4, { [ELSA]: null }, { responseMode: "optional" }),
    entry("cancelled", 5, { [ELSA]: null }, { status: "cancelled" }),
    entry("late", 6, { [ELSA]: null }, { respondBy: "2020-01-01T00:00:00Z" }),
  ];

  it("is counted at the top, and a tap shows only that, the next all", async () => {
    await open(items());
    expect(says()).toBe("3 aktiviteter i listan väntar på ditt svar. Visa bara dem som väntar");
    // The same rule on the rows.
    expect(screen.getAllByText("Svar behövs")).toHaveLength(3);
    expect(rows()).toHaveLength(7);
    await press("schedule-waiting");
    expect(rows()).toEqual(["a", "c", "d"]);
    expect(says()).toBe("3 aktiviteter i listan väntar på ditt svar. Visa alla");
    await press("schedule-waiting");
    expect(rows()).toHaveLength(7);
  });

  it("keeps what is answered until all are shown, and counts it off at once, offline", async () => {
    await open(items());
    await press("schedule-waiting");
    await press(`answer-attending-a-${ELSA}`);
    expect(rows()).toEqual(["a", "c", "d"]);
    expect(says()).toMatch(/^2 aktiviteter i listan väntar/);
    // Two children: it waits until both have an answer.
    await press(`answer-attending-c-${ELSA}`);
    expect(says()).toMatch(/^2 /);
    await press(`answer-not_attending-c-${OSKAR}`);
    expect(says()).toMatch(/^1 aktivitet i listan väntar/);
    await press(`answer-attending-d-${OSKAR}`);
    expect(says()).toBe("Inget i listan väntar på ditt svar. Visa alla");
    expect(rows()).toEqual(["a", "c", "d"]);
    expect(mockPUT).not.toHaveBeenCalled();
    await press("schedule-waiting");
    expect(screen.queryByTestId("schedule-waiting")).toBeNull();
    expect(rows()).toHaveLength(7);
  });

  it("adds what begins to wait while only that is shown", async () => {
    await open([items()[0], items()[1]]);
    await press("schedule-waiting");
    await press(`answer-attending-a-${ELSA}`);
    act(() => {
      client.setQueryData(["schedule", ME, "self"], (page: object) => ({
        ...page,
        items: [entry("a", 0, { [ELSA]: "attending" }), ...items().slice(1)],
      }));
    });
    await settle();
    expect(rows()).toEqual(["a", "c", "d"]);
    await press(`answer-attending-d-${OSKAR}`);
    expect(rows()).toEqual(["a", "c", "d"]);
  });

  it("follows the chosen person, and is left when nothing waits there", async () => {
    await open(items());
    await press(`schedule-person-${OSKAR}`);
    expect(says()).toMatch(/^2 /);
    await press("schedule-waiting");
    expect(rows()).toEqual(["c", "d"]);
    await press(`schedule-person-${ELSA}`);
    expect(rows()).toEqual(["a", "c"]);
    await press(`schedule-person-${ME}`);
    expect(screen.queryByTestId("schedule-waiting")).toBeNull();
    expect(rows()).toEqual(["b"]);
  });

  it("begins again when one sees somebody else's schedule", async () => {
    const again = await open(items());
    await press("schedule-waiting");
    client.setQueryData(["schedule", ME, ELSA], {
      items: [entry("x", 0, { [ELSA]: "attending" })],
      nextCursor: null,
      people: [PEOPLE[1]],
    });
    mockViewingAs = ELSA;
    await again();
    expect(screen.queryByTestId("schedule-waiting")).toBeNull();
    expect(rows()).toEqual(["x"]);
  });

  it("is absent when nothing waits, also from a server that says nothing of answers", async () => {
    await open([entry("a", 0, {}, { responseMode: undefined, responses: undefined })]);
    expect(screen.queryByTestId("schedule-waiting")).toBeNull();
    expect(rows()).toEqual(["a"]);
  });

  it("has touch areas of 44 pt, also the person chips", async () => {
    await open(items());
    for (const id of ["schedule-waiting", "schedule-person-everyone"])
      expect(StyleSheet.flatten(screen.getByTestId(id).props.style as object)).toMatchObject({
        minHeight: 44,
      });
    expect(
      StyleSheet.flatten(screen.getByTestId("schedule-person-everyone").props.style as object),
    ).toMatchObject({ minWidth: 44, maxWidth: "100%" });
  });
});

describe("the schedule's header", () => {
  const header = async (unread: number, features = ["notifications.inbox"]) => {
    client.setQueryData(["meta", "client"], { features, apps: {} });
    client.setQueryData(["me", ME, "notifications", "unread"], unread);
    await open([]);
    const { headerRight } = mockHeader.at(-1)!;
    screen.unmount();
    render(wrap(headerRight()));
    await settle();
  };

  it("has the bell with the number, one tap from the inbox", async () => {
    await header(3);
    const bell = screen.getByLabelText("Notiser, 3 olästa");
    expect(StyleSheet.flatten(bell.props.style as object)).toMatchObject({ width: 44, height: 44 });
    expect(screen.getByTestId("inbox-unread")).toHaveTextContent("3");
    fireEvent.press(bell);
    expect(mockPush).toHaveBeenCalledWith("/notifications");
    expect(screen.getByTestId("open-help")).toBeTruthy();
  });

  it("has no number without unread notices, and at most 99+", async () => {
    await header(0);
    expect(screen.getByLabelText("Notiser")).toBeTruthy();
    expect(screen.queryByTestId("inbox-unread")).toBeNull();
    screen.unmount();
    await header(100);
    expect(screen.getByTestId("inbox-unread")).toHaveTextContent("99+");
  });

  it("has no bell when the server has no inbox", async () => {
    await header(0, []);
    expect(screen.queryByTestId("open-inbox")).toBeNull();
    expect(screen.getByTestId("open-help")).toBeTruthy();
  });

  it("has the star of what is new beside the bell, with the number not seen (P3.49)", async () => {
    client.setQueryData(["me", ME], { personId: ME, unseenNews: 2 });
    await header(0);
    const star = screen.getByLabelText("Nytt i Laganda, 2 nyheter som du inte har sett");
    expect(StyleSheet.flatten(star.props.style as object)).toMatchObject({ width: 44, height: 44 });
    expect(screen.getByTestId("news-unseen")).toHaveTextContent("2");
    fireEvent.press(star);
    expect(mockPush).toHaveBeenCalledWith("/news");
    screen.unmount();
    client.setQueryData(["me", ME], { personId: ME, unseenNews: 0 });
    await header(0);
    expect(screen.getByLabelText("Nytt i Laganda")).toBeTruthy();
    expect(screen.queryByTestId("news-unseen")).toBeNull();
  });

  it("has no star while the server says nothing of what is new", async () => {
    client.setQueryData(["me", ME], { personId: ME });
    await header(0);
    expect(screen.queryByTestId("open-news")).toBeNull();
    expect(screen.getByTestId("open-inbox")).toBeTruthy();
  });

  it("gives the title only the width beside the mark and the three symbols", async () => {
    await open([]);
    const { width } = Dimensions.get("window");
    expect(mockHeader.at(-1)!.headerTitleContainerStyle.maxWidth).toBeLessThanOrEqual(
      width - 3 * 44 - 32,
    );
  });
});
