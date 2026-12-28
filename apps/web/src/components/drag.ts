// SPDX-License-Identifier: AGPL-3.0-only
// Dragging a row to another place (drag-rows.tsx), fetched once the page can be used.

/** Returns how to stop. */
export function draggable(list: HTMLOListElement): () => void {
  let from = -1;
  const placeOf = (target: EventTarget | null) => {
    const row = target instanceof Element ? target.closest("ol > li") : null;
    return row ? [...list.children].indexOf(row) : -1;
  };
  const field = (name: string) =>
    list.parentElement?.querySelector<HTMLInputElement>(`:scope > input[name="${name}"]`);
  const start = (event: DragEvent) => {
    // Text that is dragged out of a note is not a row.
    if (!(event.target instanceof HTMLLIElement) || !event.dataTransfer) return;
    from = placeOf(event.target);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", "");
  };
  const over = (event: DragEvent) => {
    if (from >= 0) event.preventDefault();
  };
  const end = () => {
    from = -1;
  };
  const drop = (event: DragEvent) => {
    const to = placeOf(event.target);
    const place = from;
    from = -1;
    if (place < 0 || to < 0) return;
    event.preventDefault();
    const dragged = field("dragged");
    const dropped = field("dropped");
    if (to === place || !dragged || !dropped) return;
    dragged.value = String(place);
    dropped.value = String(to);
    list.closest("form")?.requestSubmit();
    // Read when the form was posted; the next save is of the order that is then.
    dragged.value = "";
    dropped.value = "";
  };
  list.addEventListener("dragstart", start);
  list.addEventListener("dragover", over);
  list.addEventListener("dragend", end);
  list.addEventListener("drop", drop);
  return () => {
    list.removeEventListener("dragstart", start);
    list.removeEventListener("dragover", over);
    list.removeEventListener("dragend", end);
    list.removeEventListener("drop", drop);
  };
}
