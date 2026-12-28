// SPDX-License-Identifier: AGPL-3.0-only
// One of a few choices, saved when it is tapped (ADR 0055).
import type { ReactNode } from "react";

/** links.css. A class of its own: a list has two for every person, and the page carries each twice. */
export const choiceClass = "choice";

export function TapChoice({
  name,
  value,
  chosen,
  testId,
  disabled = false,
  toggle,
  children,
}: {
  name: string;
  value: string;
  chosen: boolean;
  testId?: string;
  disabled?: boolean;
  /** Tapped again it is taken away: the one of a few, or each for itself. */
  toggle?: "one" | "each";
  children: ReactNode;
}) {
  return (
    <button
      type="submit"
      name={name}
      value={value}
      aria-pressed={chosen}
      data-now=""
      data-toggle={toggle}
      disabled={disabled}
      className={`${choiceClass} py-2`}
      data-testid={testId}
    >
      {children}
    </button>
  );
}
