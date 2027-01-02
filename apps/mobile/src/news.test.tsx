// SPDX-License-Identifier: AGPL-3.0-only
// What is new in the product, in the app (P3.49, ADR 0112): the list from the
// phone at once, seen on the account once the server has answered, and the
// way to the help page.

import type { ApiClient } from "@laganda/api-client";
import { withFallback } from "@laganda/i18n";
import type { NewsList } from "@laganda/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import NewsScreen from "./app/(app)/news.tsx";

const mockPush = jest.fn();
jest.mock("expo-router", () => ({
  router: { push: (href: string) => mockPush(href) as unknown },
  Stack: { Screen: () => null },
}));
const mockGET = jest.fn();
const mockPOST = jest.fn();
const mockApi = { GET: mockGET, POST: mockPOST } as unknown as ApiClient;
jest.mock("./state/session.tsx", () => ({
  useSession: () => ({ personId: "me", viewingAs: null, api: mockApi }),
}));

const item = (number: number, isNew: boolean, help = true) => ({
  number,
  date: `2027-01-0${number}`,
  title: `Rubrik ${number}`,
  text: `Text ${number}`,
  help: help ? { page: "write-announcement", section: number === 3 ? "picture" : null } : null,
  new: isNew,
});
const news = (items: NewsList["items"]): NewsList => ({ items, locale: "sv" });

let client: QueryClient;
const wait = (ms = 50) => act(() => jest.advanceTimersByTimeAsync(ms));
const show = async () => {
  const view = render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 0, left: 0, right: 0, bottom: 0 },
      }}
    >
      <QueryClientProvider client={client}>
        <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
          <NewsScreen />
        </IntlProvider>
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
  await wait();
  return view;
};

beforeEach(() => {
  jest.useFakeTimers();
  for (const mock of [mockGET, mockPOST, mockPush]) mock.mockReset();
  mockPOST.mockResolvedValue({ data: null });
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
  });
  client.setQueryData(["me", "me"], { personId: "me", unseenNews: 2 });
});
afterEach(() => jest.useRealTimers());

it("shows the news, marks what is new and says that it has been seen", async () => {
  mockGET.mockResolvedValue({ data: news([item(3, true), item(2, true), item(1, false, false)]) });
  await show();
  expect(screen.getByTestId("news-3")).toHaveTextContent(/Ny: Rubrik 3/);
  expect(screen.getByTestId("news-3")).toHaveTextContent(/Text 3/);
  expect(screen.getByTestId("news-3")).toHaveTextContent(/3 jan\. 2027/);
  expect(screen.getByTestId("news-1")).not.toHaveTextContent(/Ny:/);
  expect(mockGET).toHaveBeenCalledWith("/api/v1/news");
  // Once, up to the newest of them, and the star loses its number at once.
  expect(mockPOST.mock.calls).toEqual([["/api/v1/me/news/seen", { body: { upTo: 3 } }]]);
  expect(client.getQueryData<{ unseenNews: number }>(["me", "me"])!.unseenNews).toBe(0);
});

it("opens the help page at its section, and has no link without one", async () => {
  mockGET.mockResolvedValue({
    data: news([item(3, false), item(2, false), item(1, false, false)]),
  });
  await show();
  expect(screen.getByLabelText("Läs mer i hjälpen: Rubrik 3")).toBeTruthy();
  fireEvent.press(screen.getByTestId("news-3-help"));
  expect(mockPush).toHaveBeenLastCalledWith("/help/write-announcement?section=picture");
  fireEvent.press(screen.getByTestId("news-2-help"));
  expect(mockPush).toHaveBeenLastCalledWith("/help/write-announcement");
  expect(screen.queryByTestId("news-1-help")).toBeNull();
  // Nothing was new: nothing is said to the server.
  expect(mockPOST).not.toHaveBeenCalled();
});

it("shows what the phone has without the network, and marks nothing as seen", async () => {
  client.setQueryData(["me", "me", "news"], news([item(2, true), item(1, false)]));
  mockGET.mockReturnValue(new Promise(() => undefined));
  await show();
  expect(screen.getByTestId("news-2")).toHaveTextContent(/Ny: Rubrik 2/);
  expect(mockPOST).not.toHaveBeenCalled();
  expect(client.getQueryData<{ unseenNews: number }>(["me", "me"])!.unseenNews).toBe(2);
});

it("keeps the marks while the screen is open, and not after", async () => {
  mockGET.mockResolvedValue({ data: news([item(2, true), item(1, false)]) });
  const view = await show();
  await wait();
  expect(screen.getByTestId("news-2")).toHaveTextContent(/Ny: Rubrik 2/);
  view.unmount();
  expect(client.getQueryData<NewsList>(["me", "me", "news"])!.items.map((n) => n.new)).toEqual([
    false,
    false,
  ]);
});

it("says so when nothing has come yet", async () => {
  mockGET.mockResolvedValue({ data: news([]) });
  await show();
  expect(screen.getByText("Inget nytt än.")).toBeTruthy();
  expect(mockPOST).not.toHaveBeenCalled();
});
