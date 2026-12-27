// SPDX-License-Identifier: AGPL-3.0-only
// The crossed-camera icon for people with protected identity (ADR 0022),
// with the tooltip "Protected identity — do not photograph, film or share".
// The tooltip shows on hover and keyboard focus and closes with Escape
// (WCAG 1.4.13; DismissTooltips, once per page); screen readers get the same
// text as the button's name. Deliberately without a positioning library or
// code of its own in the browser: it is on every roster. What it looks like is
// in links.css, so that no row carries the drawing (docs/performance.md).

import { useId } from "react";

export interface ProtectedBadgeProps {
  /** The translated tooltip text. */
  label: string;
}

export function ProtectedBadge({ label }: ProtectedBadgeProps) {
  const id = useId();
  return (
    <span className="tooltip relative inline-flex">
      <button
        type="button"
        aria-label={label}
        aria-describedby={id}
        data-testid="protected-badge"
        className="crossed-camera"
      />
      <span id={id} role="tooltip" className="tooltip-text">
        {label}
      </span>
    </span>
  );
}
