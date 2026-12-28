// SPDX-License-Identifier: AGPL-3.0-only
// Beside the `import` of a part's style sheet in its layout: the built page
// then carries the sheet instead of linking to it.
import { builtSheets, type SheetName } from "../server/page-sheets.ts";
import { PageSheet } from "./page-sheet.tsx";

export function StyledBy({ sheet }: { sheet: SheetName }) {
  const href = builtSheets()[sheet]?.href;
  // `next dev` has none: there Next.js links to the sheet as usual.
  return href ? <PageSheet name={sheet} href={href} /> : null;
}
