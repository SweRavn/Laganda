// SPDX-License-Identifier: AGPL-3.0-only
// The club's look on its papers (P3.32 part C, ADR 0092): its line and logo in
// the margin at the top of the first page, so that nothing on the page moves.
// The product's own invoices to the clubs (billing-pdf.ts) have none of it.

import { sql, type Tx } from "@laganda/db";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import {
  isProductLook,
  lookAccent,
  lookBaseOf,
  lookPrimary,
  lookTheme,
  publicPictureKey,
  z,
} from "@laganda/shared";
import sharp from "sharp";

export interface PdfLook {
  /** Told from white paper, as computed for the light pages. */
  line: string;
  /** A PNG: the PDF's own library reads no WebP. */
  logo: Buffer | null;
}

const LookSchema = z.object({
  variant: z.string().nullable(),
  primaryColour: z.string().nullable(),
  accentColour: z.string().nullable(),
  profileKey: z.string().nullable(),
  family: z.string().nullable(),
  logo: z.object({ id: z.string() }).nullable(),
});

const LINE_TOP = 38;
const LINE_HEIGHT = 3;
const LOGO_HEIGHT = 26;

/** The club's look for a paper; null: the product's own, and nothing is drawn. */
export async function loadPdfLook(
  tx: Tx,
  storage: Partial<Pick<ObjectStorage, "getObject">>,
  clubId: string,
): Promise<PdfLook | null> {
  const { rows } = await tx.execute<{ look: unknown }>(
    sql`SELECT app.club_look(${clubId}::uuid) AS look`,
  );
  const look = LookSchema.nullable().parse(rows[0]?.look ?? null);
  if (!look) return null;
  const base = lookBaseOf(look);
  if (isProductLook(base) && !look.logo) return null;
  // A logo that cannot be read is left out: the paper must be made.
  const logo = look.logo
    ? await Promise.resolve(
        storage.getObject?.(publicPictureKey(look.logo.id, 128), { maxBytes: 1024 * 1024 }),
      )
        .then((data) => (data ? sharp(data).png().toBuffer() : null))
        .catch(() => null)
    : null;
  return { line: lookTheme(lookPrimary(base), lookAccent(base)).light.line, logo };
}

/** Draws it on the page that is open, in the top margin; the text goes on where it was. */
export function drawPdfLook(pdf: PDFKit.PDFDocument, look: PdfLook | null | undefined): void {
  if (!look) return;
  const { x, y } = pdf;
  const { left, right } = pdf.page.margins;
  const width = pdf.page.width - left - right;
  pdf.save().rect(left, LINE_TOP, width, LINE_HEIGHT).fill(look.line).restore();
  if (look.logo) {
    pdf.image(look.logo, left, LINE_TOP - LOGO_HEIGHT - 4, {
      fit: [width, LOGO_HEIGHT],
      align: "right",
      valign: "bottom",
    });
  }
  pdf.x = x;
  pdf.y = y;
}
