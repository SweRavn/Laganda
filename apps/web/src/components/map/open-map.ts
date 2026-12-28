// SPDX-License-Identifier: AGPL-3.0-only
// Opens and closes the map below its button (P3.30). A small file of its own:
// the room for the map is there at once, while the library, 0.4 MB, is
// fetched. Plain DOM, in an element that the page leaves empty.
import type { DrawnMap } from "./draw-map.ts";
import { adoptMapStyles } from "./styles.ts";
import type { MapAnswer } from "./types.ts";

interface Open {
  /** Below the button; React knows nothing of it. */
  room: HTMLElement;
  label: string;
  map: DrawnMap | null;
}
const open = new WeakMap<HTMLButtonElement, Open>();

const current = async (): Promise<MapAnswer> => {
  const answer = await fetch(`/map-texts/${document.documentElement.lang}`);
  if (!answer.ok) throw new Error(`map: ${answer.status}`);
  return (await answer.json()) as MapAnswer;
};

function close(button: HTMLButtonElement, { map, label, room }: Open): void {
  open.delete(button);
  map?.remove();
  room.remove();
  button.textContent = label;
  button.setAttribute("aria-expanded", "false");
  button.removeAttribute("aria-busy");
}

export async function toggleMap(button: HTMLButtonElement): Promise<void> {
  const before = open.get(button);
  if (before) return close(button, before);
  button.parentElement!.querySelector(":scope > p")?.remove();
  const room = document.createElement("div");
  const state: Open = { label: button.textContent, map: null, room };
  open.set(button, state);
  button.setAttribute("aria-expanded", "true");
  button.setAttribute("aria-busy", "true");
  adoptMapStyles();
  const frame = document.createElement("div");
  frame.className = "place-map";
  frame.dataset.testid = "place-map";
  room.append(frame);
  button.after(room);
  frame.scrollIntoView({ block: "nearest" });
  try {
    const [{ path, words }, { drawMap }] = await Promise.all([current(), import("./draw-map.ts")]);
    // Closed again while it was fetched.
    if (open.get(button) !== state) return;
    button.textContent = words.hide;
    const { map: at, name = "" } = button.dataset;
    const start = at ? (at.split(",").map(Number) as [number, number]) : null;
    state.map = await drawMap(frame, { path, name, start, form: button.form }, words);
    if (open.get(button) !== state) state.map.remove();
  } catch {
    // No network, or a browser without WebGL: the address and the links are beside it.
    if (open.get(button) !== state) return;
    close(button, state);
    const line = document.createElement("p");
    line.className = "text-sm";
    line.role = "status";
    line.textContent = button.dataset.failed!;
    button.after(line);
  } finally {
    button.removeAttribute("aria-busy");
  }
}
