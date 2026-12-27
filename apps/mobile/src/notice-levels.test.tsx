// SPDX-License-Identifier: AGPL-3.0-only
// The three levels of notifications in the app (P3.33, B9): read from the
// choices per category, saved with one tap and shown at once; put back when
// they are not saved; also with a server that has other categories.

import type { ApiClient } from "@laganda/api-client";
import { withFallback } from "@laganda/i18n";
import { CATEGORY_DEFAULTS, levelChoice, type NotificationCategory } from "@laganda/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import NotificationSettingsScreen from "./app/(app)/notifications/settings.tsx";

const mockGET = jest.fn();
const mockPUT = jest.fn();
const mockApi = { GET: mockGET, PUT: mockPUT } as unknown as ApiClient;
jest.mock("./state/session.tsx", () => ({
  useSession: () => ({ personId: "me", api: mockApi }),
}));
jest.mock("expo-notifications", () => ({
  getPermissionsAsync: () => Promise.resolve({ status: "granted" }),
}));

interface Row {
  category: string;
  email: string;
  push: boolean;
  emailMandatory: boolean;
}
const settings = (more: Partial<Record<NotificationCategory, object>> = {}) => ({
  // An older server: only some of the categories.
  categories: (["schedule", "events", "announcements", "chat"] as const).map((category) => ({
    category,
    ...CATEGORY_DEFAULTS[category],
    emailMandatory: category === "announcements",
    ...more[category],
  })),
  quietHours: { from: "22:00", to: "06:00" },
  pushPreview: false,
  channels: ["email", "push"],
});
const settle = () => act(() => jest.advanceTimersByTimeAsync(50));
const show = async (answer: object) => {
  mockGET.mockImplementation((path: string) =>
    path === "/api/v1/me/notification-settings"
      ? Promise.resolve({ data: answer })
      : Promise.reject(new Error("404")),
  );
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
          <NotificationSettingsScreen />
        </IntlProvider>
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
  await settle();
};
const chosen = () =>
  (["everything", "important", "necessary"] as const).filter((level) => {
    const props = screen.getByTestId(`level-${level}`).props as {
      accessibilityState: { selected: boolean };
    };
    return props.accessibilityState.selected;
  });

beforeEach(() => {
  jest.useFakeTimers();
  mockPUT.mockReset();
});
afterEach(() => jest.useRealTimers());

it("nothing chosen is everything, and the table is folded", async () => {
  await show(settings());
  expect(chosen()).toEqual(["everything"]);
  expect(screen.queryByTestId("push-events")).toBeNull();
  expect(mockPUT).not.toHaveBeenCalled();
});

it("a tap shows at once and saves the choices of the level, and nothing else", async () => {
  let answer: (value: unknown) => void = () => undefined;
  mockPUT.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  await show(settings());
  fireEvent.press(screen.getByTestId("level-important"));
  await settle();
  expect(chosen()).toEqual(["important"]);
  const { body } = (mockPUT.mock.calls[0] as [string, { body: object }])[1];
  expect(body).toEqual({
    categories: settings().categories.map(({ category }) => ({
      category,
      ...levelChoice("important", category),
    })),
    quietHours: { from: "22:00", to: "06:00" },
    pushPreview: false,
  });
  answer({ data: settings({ chat: { email: "never", push: false } }) });
  await settle();
  expect(chosen()).toEqual(["important"]);
});

it("is put back when it is not saved", async () => {
  mockPUT.mockRejectedValue(new Error("500"));
  await show(settings());
  fireEvent.press(screen.getByTestId("level-necessary"));
  await settle();
  expect(chosen()).toEqual(["everything"]);
});

it("somebody who chose one by one sees their choices, and no level", async () => {
  await show(settings({ events: { email: "never" } }));
  expect(chosen()).toEqual([]);
  expect(screen.getByText(/Du har valt själv/)).toBeTruthy();
  expect(screen.getByTestId("push-events")).toBeTruthy();
});

it("a category from a newer server is sent back as it was", async () => {
  const newer: Row = { category: "new", email: "always", push: true, emailMandatory: false };
  const answer = settings();
  mockPUT.mockResolvedValue({ data: answer });
  await show({ ...answer, categories: [...answer.categories, newer] });
  expect(chosen()).toEqual(["everything"]);
  fireEvent.press(screen.getByTestId("level-necessary"));
  await settle();
  const { body } = (mockPUT.mock.calls[0] as [string, { body: { categories: Row[] } }])[1];
  expect(body.categories).toContainEqual({ category: "new", email: "always", push: true });
});
