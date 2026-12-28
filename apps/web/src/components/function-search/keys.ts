// SPDX-License-Identifier: AGPL-3.0-only
// The keys of the search in the top bar, fetched after the page (box.tsx):
// "/" and Ctrl/Cmd+K go to the field; in it the arrows, Enter and Escape.

import type { PanelHandle } from "./panel.tsx";

interface Box {
  open: boolean;
  query: string;
  handle: PanelHandle | null;
  show: () => void;
  close: () => void;
}

export function searchKeys(field: HTMLInputElement, signal: AbortSignal, box: () => Box): void {
  document.addEventListener(
    "keydown",
    (event) => {
      const at = event.target as HTMLElement;
      const writing = at.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(at.tagName);
      const slash = event.key === "/" && !writing && !event.ctrlKey && !event.metaKey;
      const palette =
        event.key.toLowerCase() === "k" &&
        (event.ctrlKey || event.metaKey) &&
        !event.shiftKey &&
        !event.altKey;
      // An open dialog keeps the keyboard.
      if ((!slash && !palette) || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      field.focus();
      field.select();
    },
    { signal },
  );
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (!field.form?.contains(event.target as Node)) box().close();
    },
    { signal },
  );
  field.addEventListener(
    "keydown",
    (event) => {
      // Enter may be choosing a word in an input method, not a function.
      if (event.isComposing) return;
      const { open, query, handle, show, close } = box();
      if (event.key === "Escape") {
        event.preventDefault();
        if (open && query) close();
        // Nothing to clear: on a phone the field becomes a button again.
        else if (!field.value) field.blur();
        else {
          field.value = "";
          close();
        }
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (!open) show();
        else handle?.move(event.key === "ArrowDown" ? 1 : -1);
      } else if (event.key === "Enter" && open && handle?.choose()) event.preventDefault();
    },
    { signal },
  );
}
