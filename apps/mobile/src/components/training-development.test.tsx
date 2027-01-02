// SPDX-License-Identifier: AGPL-3.0-only
// "Min utveckling över tid" in the app (P3.38 part D; docs/dpia-my-training.md,
// section 15): the text one agrees to word for word and its version, the advice
// beside it, on and off, nothing at all where the server says that it is not
// there, the same figures in the same order as the web, a month without
// training as a gap, and no word for better or worse.
import { ApiError } from "@laganda/api-client";
import { catalogues, withFallback } from "@laganda/i18n";
import { onlineManager } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { IntlProvider } from "use-intl";

import FormDevelopmentScreen from "../app/(app)/my-training/development/[form].tsx";
import TrainingDevelopmentScreen from "../app/(app)/my-training/development/index.tsx";

const mockPush = jest.fn<void, [string]>();
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => ({
  router: { push: (to: string) => mockPush(to), replace: jest.fn(), back: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));
jest.mock("@react-native-community/netinfo", () => ({
  __esModule: true,
  default: { addEventListener: () => () => undefined },
  NetInfoStateType: { none: "none" },
}));
// What the gym's words (gym.tsx) read, which nothing here asks for.
jest.mock("../api/my-training.ts", () => ({}));
jest.mock("../api/outbox.ts", () => ({}));
jest.mock("../api/queries.ts", () => ({}));
jest.mock("../api/training.ts", () => ({}));

type Mutate = (change: unknown, options?: { onSuccess?: () => void }) => void;
const mockMutate = jest.fn<void, Parameters<Mutate>>();
let mockChoice: { data: unknown; isError?: boolean } = { data: undefined };
let mockForm: { data: unknown; isError?: boolean } = { data: undefined };
let mockFailure: unknown = null;
jest.mock("../api/training-development.ts", () => ({
  useTrainingDevelopment: () => ({ dataUpdatedAt: Date.now(), refetch: jest.fn(), ...mockChoice }),
  useFormDevelopment: () => ({ dataUpdatedAt: Date.now(), refetch: jest.fn(), ...mockForm }),
  useChangeDevelopment: () => ({ mutate: mockMutate, isPending: false, error: mockFailure }),
}));

const wrap = (children: ReactNode, locale: "sv" | "en" | "nb" = "sv") => (
  <SafeAreaProvider
    initialMetrics={{
      frame: { x: 0, y: 0, width: 390, height: 800 },
      insets: { top: 0, left: 0, right: 0, bottom: 0 },
    }}
  >
    <IntlProvider locale={locale} timeZone="Europe/Stockholm" messages={withFallback(locale)}>
      {children}
    </IntlProvider>
  </SafeAreaProvider>
);

const press = (id: string) => fireEvent.press(screen.getByTestId(id));
/** Everything a screen says, for what must never be said. */
function said(): string {
  const found: string[] = [];
  const walk = (node: unknown): void => {
    if (typeof node === "string") found.push(node);
    else if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === "object") {
      const { props, children } = node as { props?: Record<string, unknown>; children?: unknown };
      if (typeof props?.accessibilityLabel === "string") found.push(props.accessibilityLabel);
      walk(children);
    }
  };
  walk(screen.toJSON());
  return found.join(" | ");
}

/** The approved text (docs/dpia-my-training.md, section 15), to the letter. */
const TEXT =
  "Jag vill se min utveckling över tid: mina längsta och snabbaste pass, tyngsta set och hur " +
  "tempot ändras månad för månad. Det räknas ut av det jag redan har skrivit in och sparas inte. " +
  "Sådant kan säga något om min hälsa. Bara jag ser det. Jag kan stänga av det när jag vill.";
const ADVICE =
  "Siffror kan sporra, men de kan också göra att träningen känns som ett krav. Märker du det, " +
  "stäng av dem. Passen finns kvar.";

const off = { on: false, chosenAt: null, textVersion: null, forms: [], exercises: false };
const on = {
  on: true,
  chosenAt: "2027-01-02T10:00:00Z",
  textVersion: 1,
  forms: ["run", "bike"],
  exercises: true,
};

/** Not for better or worse, in any language: what the screens and their texts must not hold. */
const NEVER = {
  sv: /rekord|personbäst|\bpers\b|streak|\bsvit|märke[nt]?\b|\bmål(et|en)?\b|bättre|sämre|grattis|puls|kändes|kalori/i,
  en: /record|personal best|\bpb\b|streak|badge|\bgoals?\b|better|worse|congrat|pulse|felt|calorie/i,
  nb: /rekord|\bpers\b|streak|\brekke\b|\bmerke(t|ne)?\b|\bmål(et|ene)?\b|bedre|dårligere|gratul|puls|føltes|kalori/i,
};
const ARROWS = /[↑↓▲▼⬆⬇↗↘📈📉🏆🥇🔥]/u;

beforeEach(() => {
  mockPush.mockClear();
  mockMutate.mockReset();
  mockParams = {};
  mockChoice = { data: undefined };
  mockForm = { data: undefined };
  mockFailure = null;
  onlineManager.setOnline(true);
});

describe("Min utveckling över tid", () => {
  it("shows the text one agrees to word for word, the advice beside it, and sends its version", () => {
    mockChoice = { data: off };
    render(wrap(<TrainingDevelopmentScreen />));
    expect(screen.getByTestId("training-development-text")).toHaveTextContent(TEXT, {
      exact: true,
    });
    // Beside the text, and no part of it.
    expect(screen.getByTestId("training-development-advice")).toHaveTextContent(ADVICE, {
      exact: true,
    });
    expect(screen.getByTestId("training-development-text")).not.toHaveTextContent(/sporra/);
    expect(screen.getByText(/Bara jag ser det/)).toBeTruthy();
    press("training-development-on");
    expect(mockMutate.mock.calls[0]![0]).toEqual({ on: true, textVersion: 1 });
    expect(screen.queryByTestId("training-development-off-open")).toBeNull();
  });

  it("needs the network to be turned on, and says so", () => {
    mockChoice = { data: off };
    onlineManager.setOnline(false);
    render(wrap(<TrainingDevelopmentScreen />));
    press("training-development-on");
    expect(mockMutate).not.toHaveBeenCalled();
    expect(screen.getByText(/Kräver anslutning/)).toBeTruthy();
    // The text is there to read meanwhile.
    expect(screen.getByTestId("training-development-text")).toBeTruthy();
  });

  it("says why it could not be turned on: a birth date, the consent, a newer text", () => {
    mockChoice = { data: off };
    for (const [code, id, text] of [
      ["training_birth_date", "form-error", /Födelsedatumet måste fyllas i först/],
      ["training_consent_required", "form-error", /Säg ja till att spara träningen först/],
      // The newest text that this app has is not the server's.
      ["training_consent_text", "training-development-old-app", /Uppdatera appen/],
    ] as const) {
      mockFailure = new ApiError(
        409,
        { type: `/problems#${code}`, title: "Conflict", status: 409, detail: code, requestId: "r" },
        undefined,
      );
      const { unmount } = render(wrap(<TrainingDevelopmentScreen />));
      expect(screen.getByTestId(id)).toHaveTextContent(text);
      unmount();
    }
  });

  it("once on, says that only you see it and leads to each form and to the exercises", () => {
    mockChoice = { data: on };
    render(wrap(<TrainingDevelopmentScreen />));
    expect(screen.getByText(/Bara du ser det/)).toBeTruthy();
    expect(screen.queryByTestId("training-development-text")).toBeNull();
    expect(screen.getByTestId("training-development-forms")).toHaveTextContent("LöpningCykling");
    press("training-development-bike");
    expect(mockPush).toHaveBeenLastCalledWith("/my-training/development/bike");
    expect(screen.getByTestId("training-development-exercises")).toHaveTextContent(
      /Mina övningar.*Tyngsta set och flest gånger står på varje övnings sida/,
    );
    press("training-development-exercises");
    expect(mockPush).toHaveBeenLastCalledWith("/my-training/exercises");
  });

  it("is turned off behind one more tap, with the advice, and says that it is off", () => {
    mockChoice = { data: on };
    render(wrap(<TrainingDevelopmentScreen />));
    expect(screen.queryByTestId("training-development-off")).toBeNull();
    press("training-development-off-open");
    expect(screen.getByTestId("training-development-off-body")).toHaveTextContent(
      /Märker du det, stäng av dem.*Ditt val tas bort direkt. Passen finns kvar\./,
    );
    press("training-development-off");
    expect(mockMutate.mock.calls[0]![0]).toEqual({ on: false });
    mockChoice = { data: off };
    act(() => mockMutate.mock.calls[0]![1]!.onSuccess!());
    screen.rerender(wrap(<TrainingDevelopmentScreen />));
    expect(screen.getByTestId("training-development-done")).toHaveTextContent(
      "Det är avstängt, och ditt val är borttaget.",
    );
    expect(screen.getByTestId("training-development-text")).toBeTruthy();
  });

  it("says that there is nothing yet, and hides a form that this app does not know", () => {
    mockChoice = { data: { ...on, forms: ["rowing"], exercises: false } };
    render(wrap(<TrainingDevelopmentScreen />));
    expect(screen.getByTestId("training-development-empty")).toHaveTextContent(
      "Här finns inget att visa än.",
    );
    expect(screen.queryByTestId("training-development-forms")).toBeNull();
  });

  it("is not there, and explains nothing, when the server says so or for a child", () => {
    // Null is a 404 (under 16, off for the server) and acting on behalf of somebody.
    mockChoice = { data: null };
    render(wrap(<TrainingDevelopmentScreen />));
    expect(screen.queryByTestId("training-development-screen")).toBeNull();
    expect(screen.getByText("Hittades inte")).toBeTruthy();
    expect(said()).not.toMatch(/utveckling|16|ålder|födelse|vårdnadshavare/i);
    screen.unmount();
    mockParams = { form: "run" };
    mockForm = { data: null };
    render(wrap(<FormDevelopmentScreen />));
    expect(screen.queryByTestId("training-development-form-screen")).toBeNull();
    expect(said()).not.toMatch(/utveckling|16|ålder|födelse|vårdnadshavare/i);
  });
});

const run = {
  form: "run",
  figure: "pace",
  longest: { distanceM: 42_195, workoutId: "w-longest" },
  shortest: [
    { distanceM: 5000, durationS: 1450, workoutId: "w-5", split: false },
    { distanceM: 21_098, durationS: 6300, workoutId: "w-half", split: true },
  ],
  months: [
    { month: "2026-10", distanceM: 42_000, value: 330, climbM: 300 },
    // Nothing written: a gap.
    { month: "2026-11", distanceM: null, value: null, climbM: null },
    { month: "2026-12", distanceM: 21_000, value: null, climbM: null },
    { month: "2027-01", distanceM: 10_500, value: 345, climbM: null },
  ],
};

describe("the figures of one form", () => {
  beforeEach(() => {
    mockParams = { form: "run" };
    mockForm = { data: run };
  });

  it("are the web's, in its order: the longest, the shortest times, then the months", () => {
    render(wrap(<FormDevelopmentScreen />));
    expect(screen.getByTestId("training-development-form-screen")).toHaveTextContent(
      /^Löpning.*Bara du ser det\..*Längsta sträcka.*Kortaste tid.*Månad för månad/,
    );
    expect(screen.getByTestId("training-development-longest")).toHaveTextContent(
      "Längsta sträcka42,2 kmVisa passet",
    );
    press("training-development-longest-open");
    expect(mockPush).toHaveBeenLastCalledWith("/my-training/w-longest");
    const shortest = screen.getAllByTestId("training-development-shortest-open");
    expect(shortest[0]).toHaveTextContent("5 km: 24:10Visa passet");
    expect(shortest[1]).toHaveTextContent("Halvmaraton: 1:45:00 · MellantidVisa passet");
    // A screen reader hears which one the button opens.
    expect(shortest[1]!.props.accessibilityLabel).toBe(
      "Halvmaraton: 1:45:00 · Mellantid. Visa passet",
    );
    fireEvent.press(shortest[1]!);
    expect(mockPush).toHaveBeenLastCalledWith("/my-training/w-half");
  });

  it("have every month as text, the newest first, and a month without training as a gap", () => {
    render(wrap(<FormDevelopmentScreen />));
    const months = screen.getAllByTestId("training-development-month");
    expect(months).toHaveLength(4);
    expect(months[0]).toHaveTextContent(/^jan\.? 2027Sträcka 10,5 km · Tempo 5:45 \/km$/);
    expect(months[1]).toHaveTextContent(/^dec\.? 2026Sträcka 21 km$/);
    // Not a zero, and no word for it to the eye; a screen reader is told.
    expect(months[2]).toHaveTextContent(/^nov\.? 2026–$/);
    expect(screen.getByLabelText(/^nov\.? 2026: Inga uppgifter$/)).toBeTruthy();
    expect(months[3]).toHaveTextContent(
      /^okt\.? 2026Sträcka 42 km · Tempo 5:30 \/km · Höjdmeter 300 m$/,
    );
    expect(said()).not.toMatch(/ 0 km|0:00/);
  });

  it("draws bars of the distance only, all in the text's grey, with no bar for a gap", () => {
    render(wrap(<FormDevelopmentScreen />));
    const bars = screen.getAllByTestId("training-development-bar");
    expect(bars).toHaveLength(3);
    expect(screen.getAllByTestId("training-development-gap")).toHaveLength(1);
    const colours = new Set(
      bars.map((bar) => (bar.props.style as { backgroundColor: string }).backgroundColor),
    );
    expect(colours.size).toBe(1);
    expect(
      screen.getByLabelText("Diagram: Sträcka. Siffrorna står i listan nedanför."),
    ).toBeTruthy();
  });

  it("speed for the forms that have it, metres in the pool, and nothing when there is nothing", () => {
    mockParams = { form: "bike" };
    mockForm = {
      data: {
        form: "bike",
        figure: "speed",
        longest: { distanceM: 90_000, workoutId: "w1" },
        shortest: [],
        months: [{ month: "2027-01", distanceM: 120_000, value: 27_400, climbM: null }],
      },
    };
    const bike = render(wrap(<FormDevelopmentScreen />));
    expect(screen.getByTestId("training-development-month")).toHaveTextContent(
      /Sträcka 120 km · Fart 27,4 km\/h/,
    );
    // One month is no chart, and no times yet is no heading.
    expect(screen.queryByTestId("training-development-chart")).toBeNull();
    expect(screen.queryByTestId("training-development-shortest")).toBeNull();
    bike.unmount();
    mockParams = { form: "swim" };
    mockForm = {
      data: {
        form: "swim",
        figure: "pace_100",
        longest: { distanceM: 1500, workoutId: "w1" },
        shortest: [{ distanceM: 400, durationS: 420, workoutId: "w2", split: false }],
        months: [],
      },
    };
    const swim = render(wrap(<FormDevelopmentScreen />));
    expect(screen.getByTestId("training-development-shortest-open")).toHaveTextContent(
      /^400 m: 7:00/,
    );
    swim.unmount();
    mockForm = {
      data: { form: "swim", figure: "pace_100", longest: null, shortest: [], months: [] },
    };
    render(wrap(<FormDevelopmentScreen />));
    expect(screen.getByTestId("training-development-empty")).toBeTruthy();
  });

  it("is not there for the gym, or for an address from somewhere else", () => {
    for (const form of ["gym", "rowing", ""]) {
      mockParams = form ? { form } : {};
      const { unmount } = render(wrap(<FormDevelopmentScreen />));
      expect(screen.queryByTestId("training-development-form-screen")).toBeNull();
      unmount();
    }
  });
});

describe("what is never said", () => {
  it("is in no screen: no record, goal, streak, badge, arrow, pulse or feeling, in any language", () => {
    for (const locale of ["sv", "en", "nb"] as const) {
      mockParams = { form: "run" };
      mockForm = { data: run };
      const form = render(wrap(<FormDevelopmentScreen />, locale));
      expect(said()).not.toMatch(NEVER[locale]);
      expect(said()).not.toMatch(ARROWS);
      // No date of a best: the only years are those of the months.
      expect(screen.getByTestId("training-development-longest")).not.toHaveTextContent(/20\d\d/);
      expect(screen.getByTestId("training-development-shortest")).not.toHaveTextContent(/20\d\d/);
      form.unmount();
      for (const data of [on, off]) {
        mockChoice = { data };
        const choice = render(wrap(<TrainingDevelopmentScreen />, locale));
        expect(said()).not.toMatch(NEVER[locale]);
        expect(said()).not.toMatch(ARROWS);
        choice.unmount();
      }
    }
  });

  it("is in none of its texts, nor in those of the splits", () => {
    for (const locale of ["sv", "en", "nb"] as const) {
      const messages = catalogues[locale] as unknown as {
        trainingDevelopment: object;
        appTrainingDevelopment: object;
        myTraining: { splits: object };
      };
      const texts = JSON.stringify(
        Object.values({
          ...messages.trainingDevelopment,
          ...messages.appTrainingDevelopment,
          ...messages.myTraining.splits,
        }),
      );
      expect(texts).not.toMatch(NEVER[locale]);
      expect(texts).not.toMatch(ARROWS);
    }
  });
});
