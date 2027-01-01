// SPDX-License-Identifier: AGPL-3.0-only
// What a signed-in page counts for the statistics of use (P3.48 part B, ADR
// 0109): that its function was opened, and presses again and again on the same
// control without anything happening. Fetched when the page is idle and only
// while the function is on (frame-keys.ts). In memory only: nothing is written
// to or read from the browser, there is no identifier, and what cannot be sent
// is gone. One passive listener; anything more starts with a press and stops
// with the first thing that happens.
import { type CountedUse, UseCounter } from "@laganda/shared/use-counter";

import { LOGOUT_FORM } from "./frame-forms.ts";

const CONTROL = "button, a[href], summary, input, select, textarea, [role=button]";
/** Fields answer by themselves (a text is selected, a list opens): only these inputs are controls. */
const PRESSED = new Set(["button", "submit", "reset", "image", "checkbox", "radio"]);

/**
 * What tells that something happened, besides a change of the page: a form is
 * sent or says what is missing, a choice is made, a box opens, the page or the
 * focus moves, something plays or prints, or the browser shows a window of its own
 * (the last one). Written with "on", as the last one's name alone is a utility
 * class, which would be built into the style sheet.
 */
const LEFT = "onblur";
const SIGNS =
  `onsubmit oninvalid oninput onchange ontoggle onbeforetoggle onscroll onhashchange onpopstate onfullscreenchange onplay onpause onseeked onvolumechange onratechange oncopy onbeforeprint ${LEFT}`.split(
    " ",
  );

/** The control that was pressed, if it is one that can be judged. */
export function pressedControl(target: EventTarget | null): HTMLElement | null {
  const control = target instanceof Element ? target.closest<HTMLElement>(CONTROL) : null;
  if (!control || control.matches("select, textarea")) return null;
  if (control instanceof HTMLInputElement && !PRESSED.has(control.type)) return null;
  // A map is drawn: that it moves cannot be seen in the page.
  return control.closest(".maplibregl-map") ? null : control;
}

/** Requests on their way: pressing again while one is waited for is not "nothing happens". */
let waiting = 0;

function noticeRequests(happened: () => void): typeof fetch {
  const original = window.fetch.bind(window);
  window.fetch = async (...request) => {
    waiting += 1;
    happened();
    try {
      return await original(...request);
    } finally {
      waiting -= 1;
    }
  };
  return original;
}

/** From the first press until something happens or the presses are over. */
function watch(control: object, happened: () => void): () => void {
  const over = new AbortController();
  const options = { capture: true, passive: true, signal: over.signal };
  const changes = new MutationObserver(happened);
  changes.observe(document, {
    attributes: true,
    characterData: true,
    childList: true,
    subtree: true,
  });
  for (const sign of SIGNS) {
    window.addEventListener(
      sign.slice(2),
      // That the window is left, not a field: that is caught here too.
      (event) => {
        if (sign !== LEFT || event.target === window) happened();
      },
      options,
    );
  }
  window.addEventListener(
    "focusin",
    (event) => {
      if (event.target !== control) happened();
    },
    options,
  );
  return () => {
    over.abort();
    changes.disconnect();
  };
}

let started = false;

export function countUse(): void {
  // React runs effects twice in development.
  if (started) return;
  started = true;
  // The page's own "?" stands right after its heading (page-heading.tsx).
  const topic = document.querySelector<HTMLElement>("#main h1 + .ca-help [data-help-topic]")
    ?.dataset.helpTopic;
  if (!topic) return;
  // The token that the page's own forms have; no cookie is read here.
  const csrf = document.querySelector<HTMLInputElement>(`#${LOGOUT_FORM} [name=csrf]`)?.value;
  if (!csrf) return;

  const counter = new UseCounter(
    (use: CountedUse) =>
      void send("/api/v1/statistics/use", {
        method: "POST",
        // Also when the page is left.
        keepalive: true,
        headers: { "content-type": "application/json", "x-csrf-token": csrf },
        body: JSON.stringify(use),
      }).catch(() => undefined),
    (control) => watch(control, happened),
  );
  const happened = () => counter.somethingHappened();
  const send = noticeRequests(happened);

  counter.open(topic);
  document.addEventListener(
    "click",
    (event) => {
      const control = event.isTrusted ? pressedControl(event.target) : null;
      if (!control) return;
      counter.press(control, control.dataset.testid, topic);
      if (waiting > 0) happened();
      // A link that nobody stopped leads somewhere, however long the next page takes.
      if (control instanceof HTMLAnchorElement) {
        setTimeout(() => {
          if (!event.defaultPrevented) happened();
        });
      }
    },
    { capture: true, passive: true },
  );
  const leave = () => counter.flush();
  window.addEventListener("pagehide", leave);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") leave();
  });
}
