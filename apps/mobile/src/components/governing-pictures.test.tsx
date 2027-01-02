// SPDX-License-Identifier: AGPL-3.0-only
// Pictures in a governing document in the app (P3.28 part C): shown where its
// text has them, and a copy from before there were any is shown too.
import { withFallback } from "@laganda/i18n";
import { act, render, screen } from "@testing-library/react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import GoverningDocumentScreen from "../app/(app)/governing/[clubId]/[documentId].tsx";

const mockData: { current: unknown } = { current: null };
const mockKept: Record<string, string> = {};
jest.mock("expo-file-system", () => ({}));
jest.mock("expo-router", () => ({
  Stack: { Screen: () => null },
  Link: () => null,
  useLocalSearchParams: () => ({ clubId: "c", documentId: "d" }),
}));
jest.mock("../state/session.tsx", () => ({
  useSession: () => ({ status: "signedIn", personId: "p", viewingAs: null, api: {} }),
}));
jest.mock("./help.tsx", () => ({ HelpButton: () => null }));
jest.mock("../cache/training-pictures.ts", () => ({
  keptPicture: (_: string, id: string) => mockKept[id] ?? null,
  keepTrainingPictures: () => Promise.resolve(true),
}));
jest.mock("../api/queries.ts", () => ({
  useScope: () => ["p", null],
  useGoverningDocument: () => ({
    data: mockData.current,
    dataUpdatedAt: Date.now(),
    isRefetching: false,
    refetch: () => Promise.resolve(),
  }),
}));

const MAP = "0199d2a0-0000-7000-8000-000000000021";
const show = async (over: object) => {
  mockData.current = {
    name: "Protokoll",
    status: "adopted",
    series: { name: "Styrelseprotokoll" },
    draft: null,
    current: { body: `Kartan:\n\n![Karta till hallen](picture:${MAP})\n\nKlart.`, ...over },
  };
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 800 },
        insets: { top: 0, left: 0, right: 0, bottom: 0 },
      }}
    >
      <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={withFallback("sv")}>
        <GoverningDocumentScreen />
      </IntlProvider>
    </SafeAreaProvider>,
  );
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
};

it("shows a picture where the text has it", async () => {
  mockKept[MAP] = "file:///cache/map.webp";
  const images = { small: "https://files.example/480", large: "https://files.example/1600" };
  await show({ pictures: [{ id: MAP, status: "ready", width: 800, height: 400, images }] });
  expect(screen.getByTestId(`training-picture-${MAP}`).props.accessibilityLabel).toBe(
    "Karta till hallen",
  );
  expect(screen.getByText("Klart.")).toBeTruthy();
});

it("shows the text of an older copy, without its signs", async () => {
  await show({});
  expect(screen.getByText("Klart.")).toBeTruthy();
  expect(screen.queryByText(/picture:/)).toBeNull();
});
