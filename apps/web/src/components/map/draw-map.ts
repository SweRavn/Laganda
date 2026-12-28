// SPDX-License-Identifier: AGPL-3.0-only
// Draws a map with MapLibre (P3.30, ADR 0089). Fetched when a map is opened,
// never with a page. What the map shows is also said in the text below it.
import {
  addProtocol,
  Map as Drawing,
  Marker,
  setTrustedTypesPolicy,
  setWorkerUrl,
} from "maplibre-gl";

import { archiveOf, forgetArchive } from "./archive.ts";
import { mapStyle } from "./style.ts";
import type { MapRequest, MapTexts, Point } from "./types.ts";

const PROTOCOL = "laganda-map";
/** A few blocks around the place. */
const PLACE_ZOOM = 15;
const NEAR_ZOOM = 12;
const COPYRIGHT = "https://www.openstreetmap.org/copyright";

export interface DrawnMap {
  remove(): void;
}

interface TrustedTypes {
  createPolicy(
    name: string,
    rules: { createHTML(html: string): string; createScriptURL(url: string): string },
  ): Parameters<typeof setTrustedTypesPolicy>[0];
}

let ready = false;
function prepare(): void {
  if (ready) return;
  setWorkerUrl(new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).toString());
  // The CSP allows this policy on pages with a map only (security-headers.ts).
  const { trustedTypes } = globalThis as { trustedTypes?: TrustedTypes };
  if (trustedTypes)
    setTrustedTypesPolicy(
      trustedTypes.createPolicy("map", {
        createHTML: () => "",
        createScriptURL: (url) => {
          if (new URL(url, location.href).origin !== location.origin)
            throw new TypeError("A map's script from another host");
          return url;
        },
      }),
    );
  addProtocol(PROTOCOL, async ({ url }, { signal }) => {
    const [, path, z, x, y] = /^[\w-]+:\/\/(.+)\/(\d+)\/(\d+)\/(\d+)$/.exec(url)!;
    const tile = await archiveOf(path!).getZxy(Number(z), Number(x), Number(y), signal);
    return { data: tile?.data ?? new ArrayBuffer(0) };
  });
  ready = true;
}

const SVG = "http://www.w3.org/2000/svg";
function icon(path: string, size: number, viewBox = "0 0 24 24", solid = false): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  for (const [name, value] of Object.entries({
    viewBox,
    width: String(size),
    height: String(size),
    fill: solid ? "currentColor" : "none",
    stroke: solid ? "var(--ca-surface-raised)" : "currentColor",
    "stroke-width": "2",
    "stroke-linecap": "round",
    "aria-hidden": "true",
  }))
    svg.setAttribute(name, value);
  const line = document.createElementNS(SVG, "path");
  line.setAttribute("d", path);
  svg.append(line);
  return svg;
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const made = document.createElement(tag);
  made.className = className;
  made.append(...children);
  return made;
}

const fixed = (n: number) => n.toFixed(5);
const isDark = () => getComputedStyle(document.documentElement).colorScheme === "dark";

export async function drawMap(
  room: HTMLElement,
  { path, name, start: given, form }: MapRequest,
  texts: MapTexts,
): Promise<DrawnMap> {
  prepare();
  const header = await archiveOf(path)
    .getHeader()
    .catch((error: unknown) => {
      // The next try asks again.
      forgetArchive(path);
      throw error;
    });
  const { minLon, minLat, maxLon, maxLat } = header;
  const bounds: [number, number, number, number] = [minLon, minLat, maxLon, maxLat];
  const latitude = form?.elements.namedItem("latitude") as HTMLInputElement | null;
  const longitude = form?.elements.namedItem("longitude") as HTMLInputElement | null;
  /** What the form says now, which may have been changed since the page was shown. */
  const typed = (): Point | undefined => {
    const read = (input: HTMLInputElement | null) =>
      input?.value.trim() ? Number(input.value.replace(",", ".")) : Number.NaN;
    const [lat, lng] = [read(latitude), read(longitude)];
    return Math.abs(lat) <= 85 && Math.abs(lng) <= 180 ? [lat, lng] : undefined;
  };
  let marked = form ? typed() : (given ?? undefined);

  const style = () =>
    mapStyle({
      tiles: `${PROTOCOL}://${path}/{z}/{x}/{y}`,
      bounds,
      maxZoom: header.maxZoom,
      dark: isDark(),
      language: document.documentElement.lang,
    });
  const canvas = element("div", "place-map-canvas");
  room.replaceChildren(canvas);
  if (form) room.classList.add("place-map-pick");
  const start = marked ?? given;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const label = name ? texts.label.replace("{name}", name) : texts.labelNew;
  const map = new Drawing({
    container: canvas,
    style: style(),
    ...(start
      ? { center: [start[1], start[0]], zoom: marked ? PLACE_ZOOM : NEAR_ZOOM }
      : { bounds }),
    maxBounds: bounds,
    maxZoom: 19,
    renderWorldCopies: false,
    attributionControl: false,
    cooperativeGestures: true,
    dragRotate: false,
    touchPitch: false,
    fadeDuration: still ? 0 : 200,
    locale: {
      "Map.Title": label,
      "CooperativeGesturesHandler.WindowsHelpText": texts.ctrlScroll,
      "CooperativeGesturesHandler.MacHelpText": texts.cmdScroll,
      "CooperativeGesturesHandler.MobileHelpText": texts.twoFingers,
    },
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  // A piece that could not be fetched leaves a gap; it is asked for again when the map moves.
  map.on("error", () => undefined);

  // The first picture is there (the browser tests wait for it).
  map.once("idle", () => (room.dataset.drawn = ""));

  const pin = element("div", "");
  pin.append(icon("M12 23C8 17 4 13 4 9a8 8 0 0 1 16 0c0 4-4 8-8 14Z", 44, "0 0 24 24", true));
  const marker = new Marker({ element: pin, anchor: "bottom" });
  const said = element("p", "");
  said.setAttribute("role", "status");
  said.dataset.testid = "place-map-position";
  const show = (point: Point | undefined) => {
    marked = point;
    if (point) marker.setLngLat([point[1], point[0]]).addTo(map);
    else marker.remove();
    pin.setAttribute("aria-hidden", "true");
    pin.removeAttribute("aria-label");
    pin.removeAttribute("tabindex");
    pin.removeAttribute("role");
    said.textContent = point
      ? texts.marked
          .replace("{name}", name || latestName(form))
          .replace(
            "{position}",
            texts.position
              .replace("{latitude}", fixed(point[0]))
              .replace("{longitude}", fixed(point[1])),
          )
          .trim()
      : texts.notMarked;
  };
  show(marked);

  const button = (text: string, drawing: string, onPress: () => void) => {
    const made = element("button", "", icon(drawing, 20));
    made.type = "button";
    made.ariaLabel = text;
    made.title = text;
    made.addEventListener("click", onPress);
    return made;
  };
  const buttons = element(
    "div",
    "place-map-buttons",
    button(texts.zoomIn, "M12 5v14M5 12h14", () => map.zoomIn()),
    button(texts.zoomOut, "M5 12h14", () => map.zoomOut()),
  );
  if (start)
    buttons.append(
      button(
        texts.back,
        "M12 3v4M12 17v4M3 12h4M17 12h4M12 7a5 5 0 1 0 0 10a5 5 0 0 0 0-10",
        () => {
          const [lat, lng] = marked ?? start;
          map.easeTo({ center: [lng, lat], zoom: PLACE_ZOOM });
        },
      ),
    );
  const link = element("a", "", "© OpenStreetMap contributors");
  link.href = COPYRIGHT;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  room.append(buttons, element("p", "place-map-source", link));

  const below = element("div", "place-map-below", said, element("p", "", texts.keys));
  if (form && latitude && longitude) {
    const set = (point: Point | undefined) => {
      latitude.value = point ? fixed(point[0]) : "";
      longitude.value = point ? fixed(point[1]) : "";
      // The form learns that it has been changed, as when somebody types.
      for (const input of [latitude, longitude])
        input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const onInput = () => show(typed());
    for (const input of [latitude, longitude]) input.addEventListener("input", onInput);
    map.on("remove", () => {
      for (const input of [latitude, longitude]) input.removeEventListener("input", onInput);
    });
    map.on("click", ({ lngLat }) => set([lngLat.lat, lngLat.lng]));
    room.append(icon("M12 2v8M12 14v8M2 12h8M14 12h8", 24));
    room.lastElementChild!.classList.add("place-map-cross");
    const action = (text: string, onPress: () => void) => {
      const made = element("button", form.querySelector("[data-map]")!.className, text);
      made.type = "button";
      made.addEventListener("click", onPress);
      return made;
    };
    below.prepend(
      element("p", "", texts.pick),
      element(
        "div",
        "place-map-actions",
        action(texts.pickHere, () => {
          const { lat, lng } = map.getCenter();
          set([lat, lng]);
        }),
        action(texts.pickClear, () => set(undefined)),
      ),
    );
  }
  room.after(below);

  const theme = matchMedia("(prefers-color-scheme: dark)");
  const onTheme = () => map.setStyle(style());
  theme.addEventListener("change", onTheme);
  return {
    remove() {
      theme.removeEventListener("change", onTheme);
      map.remove();
    },
  };
}

/** A place that is being added: what the form calls it so far. */
const latestName = (form: HTMLFormElement | null): string =>
  (form?.elements.namedItem("name") as HTMLInputElement | null)?.value ?? "";
