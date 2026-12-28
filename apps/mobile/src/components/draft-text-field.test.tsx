// SPDX-License-Identifier: AGPL-3.0-only
// A draft's field shows what is typed at once, while where it is kept
// answers a moment later: the older text never comes back into the field.
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { useState } from "react";
import { IntlProvider } from "use-intl";

import { DraftTextField } from "./form.tsx";

let setFromElsewhere: (text: string) => void;

function Kept({ kept }: { kept: string[] }) {
  const [value, setValue] = useState("");
  setFromElsewhere = setValue;
  return (
    <IntlProvider locale="sv" timeZone="Europe/Stockholm" messages={{}}>
      <DraftTextField
        label="Text"
        name="draft"
        value={value}
        onChange={(text) => {
          kept.push(text);
          setTimeout(() => setValue(text), 10);
        }}
      />
    </IntlProvider>
  );
}
const shown = () => screen.getByTestId("field-draft").props.value as string;

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

it("keeps every letter when the kept text comes back late", () => {
  const kept: string[] = [];
  render(<Kept kept={kept} />);
  const type = (text: string) => fireEvent.changeText(screen.getByTestId("field-draft"), text);
  type("m");
  expect(shown()).toBe("m");
  act(() => void jest.advanceTimersByTime(5));
  type("ma");
  // "m" comes back while "ma" is in the field.
  act(() => void jest.advanceTimersByTime(6));
  expect(shown()).toBe("ma");
  type("m");
  type("mat");
  act(() => void jest.runAllTimers());
  expect(shown()).toBe("mat");
  expect(kept).toEqual(["m", "ma", "m", "mat"]);
});

it("shows a text that was changed somewhere else", () => {
  render(<Kept kept={[]} />);
  fireEvent.changeText(screen.getByTestId("field-draft"), "Bra ");
  act(() => void jest.runAllTimers());
  act(() => setFromElsewhere("Bra @Alva "));
  expect(shown()).toBe("Bra @Alva ");
});
