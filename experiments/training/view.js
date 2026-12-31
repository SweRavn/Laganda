// SPDX-License-Identifier: AGPL-3.0-only
// Small helpers for the training app's pages: elements, dialogs, dates,
// searching and Markdown drawn as elements (never as HTML).
import { parseMarkdown } from "./markdown.js";

export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === false || v === null || v === undefined) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k === "value" || k === "checked") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat(Infinity))
    if (c !== null && c !== undefined && c !== false && c !== "") el.append(c);
  return el;
}

// --- dates: a pass has a day, without a time zone ---

export const dayOf = (ms) => {
  const d = new Date(ms);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()]
    .map((x) => String(x).padStart(2, "0"))
    .join("-");
};
export const today = () => dayOf(Date.now());
const format = (options) => {
  const f = new Intl.DateTimeFormat("sv-SE", options);
  return (day) => f.format(new Date(day + "T12:00:00"));
};
const weekday = format({ weekday: "short", day: "numeric", month: "short" });
export const month = format({ month: "long", year: "numeric" });
const long = format({ day: "numeric", month: "long", year: "numeric" });
export const dayLong = (ms) =>
  new Intl.DateTimeFormat("sv-SE", { day: "numeric", month: "long", year: "numeric" }).format(ms);
export const day = (d) =>
  d === today() ? "i dag" : d.slice(0, 4) === today().slice(0, 4) ? weekday(d) : long(d);

export const comma = (n) => String(n).replace(".", ",");
export const clock = (ms) =>
  new Intl.DateTimeFormat("sv-SE", { hour: "2-digit", minute: "2-digit" }).format(ms);
export const kg = (n) => comma(n) + " kg";
export const upper = (s) => s.charAt(0).toLocaleUpperCase("sv") + s.slice(1);

/** For searching: "Hö" also finds "ho". */
export const fold = (x) =>
  x
    .toLocaleLowerCase("sv")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "");
export const byName = (a, b) => a.name.localeCompare(b.name, "sv", { numeric: true });

/** Lets the pages open without coverage. Nothing is lost where it can not be done. */
export const worksOffline = () =>
  navigator.serviceWorker?.register("/traning/sw.js", { scope: "/traning" }).catch(() => {});

// --- dialogs ---

export function dialog(label, ...children) {
  const el = h("dialog", { "aria-label": label }, ...children);
  el.addEventListener("close", () => el.remove());
  document.body.append(el);
  el.showModal();
  return el;
}
/** Asks before something is done that can not be undone; resolves to true or false. */
export const ask = (question, yes) =>
  new Promise((resolve) => {
    let answer = false;
    const box = dialog(
      question,
      h("p", null, question),
      h(
        "div",
        { class: "row" },
        h("button", { type: "button", autofocus: true, onclick: () => box.close() }, "Avbryt"),
        h(
          "button",
          { type: "button", class: "danger", onclick: () => ((answer = true), box.close()) },
          yes,
        ),
      ),
    );
    box.addEventListener("close", () => resolve(answer));
  });
/** Resolves when it has been closed. */
export const tell = (text) =>
  new Promise((resolve) => {
    const box = dialog(
      "Meddelande",
      h("p", { role: "alert" }, text),
      h("button", { type: "button", onclick: () => box.close() }, "Stäng"),
    );
    box.addEventListener("close", () => resolve());
  });

/** A button that copies a link; where that is refused the link is shown instead. */
export function copyButton(text, url, attrs) {
  const button = h(
    "button",
    {
      type: "button",
      ...attrs,
      onclick: async () => {
        try {
          await navigator.clipboard.writeText(url);
          button.textContent = "Kopierad";
          setTimeout(() => (button.textContent = text), 2000);
        } catch {
          button.replaceWith(h("input", { readonly: true, value: url, "aria-label": "Länk" }));
        }
      },
    },
    text,
  );
  return button;
}

// --- Markdown ---

const inline = (nodes) =>
  nodes.map((n) => {
    if (n.type === "text") return n.text;
    if (n.type === "break") return h("br");
    if (n.type === "link")
      return h(
        "a",
        { href: n.href, target: "_blank", rel: "noopener noreferrer" },
        inline(n.children),
      );
    return h(n.type === "strong" ? "strong" : "em", null, inline(n.children));
  });

// Set by the bank page: the address of a picture, once it has arrived.
let pictureOf = () => Promise.reject(new Error("no pictures here"));
export const picturesFrom = (load) => (pictureOf = load);
const seen = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    seen.unobserve(e.target);
    const img = e.target.querySelector("img");
    pictureOf(e.target.dataset.picture).then(
      (url) => (img.src = url),
      () => e.target.replaceChildren(h("p", { class: "muted" }, "Bilden kunde inte hämtas.")),
    );
  }
});
/** Fetched when it comes into view, so that a closed description costs nothing. */
function drawPicture({ id, alt }) {
  const el = h("figure", { "data-picture": id }, h("img", { alt }));
  seen.observe(el);
  return el;
}

/** Laganda's Markdown. Headings start below the page's own. */
export const markdown = (source) =>
  h(
    "div",
    { class: "text" },
    parseMarkdown(source, { pictures: true }).map((b) => {
      if (b.type === "picture") return drawPicture(b);
      if (b.type === "heading") return h("h" + Math.min(b.level + 3, 6), null, inline(b.children));
      if (b.type === "list")
        return h(
          b.ordered ? "ol" : "ul",
          null,
          b.items.map((x) => h("li", null, inline(x))),
        );
      return h("p", null, inline(b.children));
    }),
  );
