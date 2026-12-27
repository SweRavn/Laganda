// SPDX-License-Identifier: AGPL-3.0-only
// The mark as an SVG file, for where it is a picture with an address of its
// own (the web's header): the same drawing as BrandMark in packages/ui.
import { drawingOf, type LookBase, markColours } from "./colours.ts";
import {
  MARK_ALONE,
  MARK_L,
  MARK_LEG,
  MARK_WITH_MOTIF,
  MOTIF_PLACE,
  TILE_RADIUS,
} from "./drawings.ts";

export function markSvg(look: LookBase): string {
  const { motif } = drawingOf(look.variant);
  const { tile, leg } = markColours(look);
  const shapes = motif.map((shape) => {
    const colour = shape.cut ? tile : "#fff";
    return shape.line
      ? `<path d="${shape.d}" fill="none" stroke="${colour}" stroke-width="${shape.line}" stroke-linecap="round" stroke-linejoin="round"/>`
      : `<path d="${shape.d}" fill="${colour}"/>`;
  });
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">',
    `<rect width="64" height="64" rx="${TILE_RADIUS}" fill="${tile}"/>`,
    `<g transform="${motif.length > 0 ? MARK_WITH_MOTIF : MARK_ALONE}">`,
    `<path d="${MARK_LEG}" fill="${leg}"/><path d="${MARK_L}" fill="#fff"/></g>`,
    shapes.length > 0 ? `<g transform="${MOTIF_PLACE}">${shapes.join("")}</g>` : "",
    "</svg>",
  ].join("");
}
