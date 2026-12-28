// SPDX-License-Identifier: AGPL-3.0-only
// Where the money goes in the app (D.2): each part is one sentence for a
// screen reader, in the club's order; one sentence and no figures when the
// club limits it or it is not shown yet; the figures undivided with a tap;
// and the way there only with the permission and the club's function.
import type { ApiClient } from "@laganda/api-client";
import { withFallback } from "@laganda/i18n";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import type { MoneyFlow } from "../api/money-flow.ts";
import MoneyFlowScreen from "../app/(app)/clubs/[clubId]/money.tsx";
import { ThemeProvider } from "../theme.ts";
import { MoneyFlowEntry } from "./money-flow.tsx";

const CLUB = "0199a000-0000-7000-8001-000000000001";
const id = (n: number) => `0199a000-0000-7000-8002-${String(n).padStart(12, "0")}`;
const mockGET = jest.fn();
const mockApi = { GET: mockGET } as unknown as ApiClient;
jest.mock("../state/session.tsx", () => ({
  useSession: () => ({ personId: "me", viewingAs: null, api: mockApi }),
}));
const mockPush = jest.fn();
jest.mock("expo-router", () => ({
  router: { push: (href: string) => mockPush(href) as void },
  useLocalSearchParams: () => ({ clubId: "0199a000-0000-7000-8001-000000000001" }),
  Stack: { Screen: () => null },
  Link: () => null,
}));

const YEAR = { startsOn: "2025-01-01", endsOn: "2025-12-31", name: "2025" };
const part = (values: Partial<MoneyFlow["parts"][number]>) => ({
  groupId: null,
  parentId: null,
  name: "",
  rest: false,
  combined: false,
  incomeMinor: 0,
  costMinor: 0,
  ...values,
});
const FLOW: MoneyFlow = {
  limited: false,
  notYet: false,
  board: null,
  years: [YEAR],
  year: YEAR,
  tooSmall: false,
  currency: "SEK",
  from: "books",
  method: null,
  sources: [],
  sharing: "members",
  divided: true,
  totals: { incomeMinor: 10_000_000, costMinor: 9_000_000 },
  parts: [
    part({ groupId: id(1), name: "Fotboll", incomeMinor: 9_000_000, costMinor: 9_000_000 }),
    part({
      groupId: id(2),
      parentId: id(1),
      name: "Barn",
      incomeMinor: 9_000_000,
      costMinor: 1_000_000,
    }),
    part({
      groupId: id(1),
      parentId: id(1),
      name: "Fotboll",
      rest: true,
      combined: true,
      costMinor: 8_000_000,
    }),
    part({ incomeMinor: 1_000_000 }),
  ],
  comment: "Vi vill ha ett seniorlag.",
};
const NOTHING: MoneyFlow = {
  ...FLOW,
  years: [],
  year: null,
  currency: null,
  from: null,
  sharing: "none",
  divided: false,
  totals: { incomeMinor: 0, costMinor: 0 },
  parts: [],
  comment: null,
};

let client: QueryClient;
let flow: MoneyFlow;
let clubs: { club: { id: string }; permissions: string[] }[];
const show = async (page: ReactNode) => {
  render(
    <QueryClientProvider client={client}>
      <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
        <ThemeProvider preference="light" look={null}>
          <SafeAreaProvider
            initialMetrics={{
              frame: { x: 0, y: 0, width: 390, height: 844 },
              insets: { top: 0, left: 0, right: 0, bottom: 0 },
            }}
          >
            {page}
          </SafeAreaProvider>
        </ThemeProvider>
      </IntlProvider>
    </QueryClientProvider>,
  );
  await act(async () => {
    await Promise.resolve();
  });
};
/** Swedish amounts have a space that does not break. */
const spoken = (label: string) => label.replace(/\s/g, " ");

beforeEach(() => {
  flow = FLOW;
  clubs = [{ club: { id: CLUB }, permissions: ["club.money_flow.read"] }];
  mockPush.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  mockGET.mockReset().mockImplementation((path: string) =>
    Promise.resolve({
      data: path.endsWith("/money-flow")
        ? flow
        : path.endsWith("/entitlements")
          ? { features: { finance: true } }
          : { clubs },
    }),
  );
});

describe("where the money goes", () => {
  it("says each part in words, in the club's order, and what is shown together", async () => {
    await show(<MoneyFlowScreen />);
    expect(await screen.findByTestId("money-picture")).toBeTruthy();
    const labels = screen
      .getAllByLabelText(/Drog in \d/)
      .map((v) => spoken(String(v.props.accessibilityLabel)));
    expect(labels).toEqual([
      "Fotboll. Drog in 90 000 kr. Kostade 90 000 kr. Drog in lika mycket som det kostade",
      "Barn. Drog in 90 000 kr. Kostade 10 000 kr. Drog in 80 000 kr mer än det kostade",
      "Fotboll, övrigt. Drog in 0 kr. Kostade 80 000 kr. Kostade 80 000 kr mer än det drog in. Flera grupper visas här tillsammans.",
      "Gemensamt för föreningen. Drog in 10 000 kr. Kostade 0 kr. Drog in 10 000 kr mer än det kostade",
      "Hela föreningen. Drog in 100 000 kr. Kostade 90 000 kr. Drog in 10 000 kr mer än det kostade",
    ]);
    expect(screen.getByText("Drog in mer än de kostade: Barn.")).toBeTruthy();
    expect(screen.getByText("Kostade mer än de drog in: Fotboll, övrigt.")).toBeTruthy();
    expect(screen.getByText("Vi vill ha ett seniorlag.")).toBeTruthy();
    expect(screen.queryByTestId("money-board")).toBeNull();
  });

  it("asks for the figures undivided with a tap, and says which way they are", async () => {
    await show(<MoneyFlowScreen />);
    expect(await screen.findByText(/hur många aktiva medlemmar/)).toBeTruthy();
    flow = { ...FLOW, divided: false };
    fireEvent.press(screen.getByTestId("money-undivided"));
    expect(await screen.findByText(/utan att de gemensamma kostnaderna/)).toBeTruthy();
    expect(mockGET).toHaveBeenLastCalledWith("/api/v1/clubs/{clubId}/money-flow", {
      params: { path: { clubId: CLUB }, query: { undivided: "true" } },
    });
  });

  it.each([
    ["limited", "Föreningen har valt att inte visa de här siffrorna för medlemmarna."],
    ["notYet", "Siffrorna visas inte för medlemmarna än."],
  ] as const)("%s: one sentence and nothing else", async (why, sentence) => {
    flow = { ...NOTHING, [why]: true };
    await show(<MoneyFlowScreen />);
    expect(await screen.findByText(sentence)).toBeTruthy();
    expect(screen.queryByTestId("money-picture")).toBeNull();
    expect(screen.queryByTestId("money-about")).toBeNull();
  });

  it("is on the club's page for those who may open it", async () => {
    await show(<MoneyFlowEntry clubId={CLUB} />);
    fireEvent.press(await screen.findByTestId("club-money"));
    expect(mockPush).toHaveBeenCalledWith(`/clubs/${CLUB}/money`);
    screen.unmount();
    client.clear();
    // A server from before the page does not know the permission.
    clubs = [{ club: { id: CLUB }, permissions: [] }];
    await show(<MoneyFlowEntry clubId={CLUB} />);
    expect(screen.queryByTestId("club-money")).toBeNull();
  });
});
