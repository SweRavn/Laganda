// SPDX-License-Identifier: AGPL-3.0-only
// "Dölj ett ansikte" (P3.11, ADR 0077, decision 14): the box over a face, as
// shares of the picture, moved and resized the same way on the web and in
// the app. By itself, so that a browser gets only this
// (`@laganda/shared/masks`).

export interface FaceBox {
  x: number;
  y: number;
  width: number;
  height: number;
}
/** One press of a key or a button. */
export const FACE_BOX_STEP = 0.02;
export const NEW_FACE_BOX: Readonly<FaceBox> = { x: 0.4, y: 0.3, width: 0.15, height: 0.2 };
const SMALLEST = 0.03;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Moved or, with `size`, made larger or smaller; never outside the picture. */
export function changeBox(box: FaceBox, dx: number, dy: number, size: boolean): FaceBox {
  return size
    ? {
        ...box,
        width: clamp(box.width + dx, SMALLEST, 1 - box.x),
        height: clamp(box.height + dy, SMALLEST, 1 - box.y),
      }
    : {
        ...box,
        x: clamp(box.x + dx, 0, 1 - box.width),
        y: clamp(box.y + dy, 0, 1 - box.height),
      };
}
