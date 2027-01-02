// SPDX-License-Identifier: AGPL-3.0-only
// The page that the app shows in its web view (P3.28 part D, ADR 0088): the
// editor of the web over a hidden field, and nothing else. The app has the
// toolbar and the questions about links and pictures, and its own field is
// the one that is saved: the page tells it every change (messages.ts).
import * as z from "zod/mini";

import { createEditor, type EditorHandle } from "../editor.ts";
import {
  type AppMessage,
  AppMessageSchema,
  type PageImages,
  type PageLook,
  type PageMessage,
  readMessage,
} from "../messages.ts";

// Zod would otherwise try to make functions from texts, which the page's policy refuses.
z.config({ jitless: true });

declare global {
  interface Window {
    /** Put there by the web view. */
    ReactNativeWebView?: { postMessage(message: string): void };
  }
}

const field = document.querySelector("textarea")!;
const label = document.querySelector("span")!;
const place = document.querySelector("div")!;

const tell = (message: PageMessage) =>
  window.ReactNativeWebView?.postMessage(JSON.stringify(message));

let editor: EditorHandle | null = null;
let images = new Map<string, PageImages[number]>();
/** The app asks about a link or a picture: leaving the text means nothing meanwhile. */
let busy = false;
let status = "";

const toldOf = (list: PageImages) => (images = new Map(list.map((image) => [image.id, image])));

function look({ dark, size, ...colours }: PageLook): void {
  const { style } = document.documentElement;
  style.colorScheme = dark ? "dark" : "light";
  style.setProperty("--size", `${size}px`);
  for (const [name, colour] of Object.entries(colours))
    style.setProperty(name === "accentSoft" ? "--accent-soft" : `--${name}`, colour);
}

function write(text: string): void {
  if (field.value === text) return;
  field.value = text;
  field.dispatchEvent(new Event("input"));
}

function start(message: Extract<AppMessage, { type: "start" }>): void {
  // Asked again (the app has drawn the field anew): the text it has is the one.
  editor?.destroy();
  place.replaceChildren();
  busy = false;
  status = "";
  document.documentElement.lang = message.locale;
  label.textContent = message.label;
  field.maxLength = message.maxLength;
  field.value = message.text;
  look(message.look);
  toldOf(message.images);
  editor = createEditor({
    textarea: field,
    place,
    options: { headings: message.headings, pictures: message.pictures, settings: false },
    labelId: label.id,
    noAlt: message.noAlt,
    imageOf: (id) => images.get(id),
    onCursor: () => undefined,
    onStatus({ pressed, disabled }) {
      const now = JSON.stringify([pressed, disabled]);
      if (now !== status) tell({ type: "status", pressed, disabled });
      status = now;
    },
    onWritten: () => tell({ type: "text", text: field.value }),
    // Pictures come in through the app, which takes out where they were taken.
    onImage: () => undefined,
    onLink: () => undefined,
    onTooLong: () => tell({ type: "tooLong" }),
    isBusy: () => busy,
  });
  tell({ type: "started" });
  if (message.focus) editor.focus();
}

function act(message: AppMessage): void {
  if (message.type === "start") return start(message);
  if (message.type === "look") return look(message.look);
  if (!editor) return;
  switch (message.type) {
    case "text":
      return write(message.text);
    case "images":
      toldOf(message.images);
      return editor.redraw();
    case "run":
      return editor.run(message.tool);
    case "ask": {
      const link = message.what === "link" ? editor.link() : null;
      busy = message.what === "picture" || link !== null;
      return tell(
        message.what === "link"
          ? { type: "link", link }
          : { type: "picture", chosen: editor.picture() },
      );
    }
    case "link":
      editor.setLink(message.href, message.text);
      break;
    case "picture":
      editor.setPicture(message.picture);
      break;
    case "close":
      editor.focus();
  }
  busy = false;
}

const receive = (event: Event) => {
  const message = readMessage(AppMessageSchema, (event as MessageEvent).data);
  if (!message) return;
  try {
    act(message);
  } catch {
    // Nothing of the text in what is said about it.
    if (message.type === "start") tell({ type: "failed" });
  }
};
// Android's web view tells the document, iOS's the window.
document.addEventListener("message", receive);
window.addEventListener("message", receive);

// A link in the text is words to change, never a place to go.
for (const type of ["click", "auxclick"])
  document.addEventListener(
    type,
    (event) => {
      if ((event.target as Element).closest?.("a")) event.preventDefault();
    },
    true,
  );
// Below a short text is the text too.
document.addEventListener("click", (event) => {
  if (!(event.target as Element).closest(".ca-text")) editor?.focus();
});
let focused = false;
document.addEventListener("focusin", () => {
  if (!focused) tell({ type: "focus" });
  focused = true;
});
document.addEventListener("focusout", () => (focused = false));

new ResizeObserver(() =>
  tell({ type: "height", height: Math.ceil(place.getBoundingClientRect().height) }),
).observe(place);

tell({ type: "ready" });
