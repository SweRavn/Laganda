// SPDX-License-Identifier: AGPL-3.0-only
// The shared Markdown subset (ADR 0053) in a PDF: headings, paragraphs, lists,
// emphasis, links, the values of settings markers, and the text's pictures
// (P3.28 part C), which the caller has read from the storage. Written with the
// PDF's structure, so that a picture's description is its alternative text.

import { type MarkdownBlock, type MarkdownInline, parseMarkdown } from "@laganda/shared";
import sharp from "sharp";

import type { PdfDocument } from "./pdf-text.ts";

/** By the picture's ID: a JPEG (`pictureForPdf`). */
export type PdfPictures = ReadonlyMap<string, Buffer>;

/** The PDF's own library reads no WebP; on paper, 1200 pixels are enough. */
export async function pictureForPdf(image: Buffer): Promise<Buffer | null> {
  return sharp(image)
    .resize({ width: 1200, height: 1200, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 82 })
    .toBuffer()
    .catch(() => null);
}

interface Run {
  text: string;
  strong: boolean;
  em: boolean;
  href: string | null;
}

/** The lines of a paragraph, each a row of runs with one look. */
function linesOf(nodes: readonly MarkdownInline[]): Run[][] {
  const lines: Run[][] = [[]];
  const walk = (list: readonly MarkdownInline[], look: Omit<Run, "text">): void => {
    for (const n of list) {
      if (n.type === "break") lines.push([]);
      else if (n.type === "text") lines.at(-1)!.push({ ...look, text: n.text });
      else if (n.type === "setting") lines.at(-1)!.push({ ...look, text: n.value });
      else if (n.type === "link") walk(n.children, { ...look, href: n.href });
      else walk(n.children, { ...look, [n.type]: true });
    }
  };
  walk(nodes, { strong: false, em: false, href: null });
  return lines;
}

const fontOf = ({ strong, em }: Pick<Run, "strong" | "em">) =>
  `Helvetica${strong || em ? "-" : ""}${strong ? "Bold" : ""}${em ? "Oblique" : ""}`;

const SIZE = 11;
const HEADING = { 1: 17, 2: 14, 3: 12 } as const;
const INDENT = 18;
/** A picture is never higher than this, so that two can stand on a page. */
const PICTURE_HEIGHT = 320;

function drawLines(
  pdf: PdfDocument,
  nodes: readonly MarkdownInline[],
  { size = SIZE, bold = false, indent = 0 } = {},
): void {
  const { left, right } = pdf.page.margins;
  const width = pdf.page.width - left - right - indent;
  pdf.fontSize(size);
  for (const line of linesOf(nodes)) {
    const runs = line.filter((r) => r.text !== "");
    if (runs.length === 0) pdf.moveDown();
    for (const [i, run] of runs.entries()) {
      const options = {
        width,
        lineGap: 2,
        continued: i < runs.length - 1,
        // Said for every run: the library keeps what the one before had.
        link: run.href,
        underline: run.href !== null,
      } as PDFKit.Mixins.TextOptions;
      pdf.font(fontOf({ strong: bold || run.strong, em: run.em }));
      if (i === 0) pdf.text(run.text, left + indent, pdf.y, options);
      else pdf.text(run.text, options);
    }
  }
  pdf.x = left;
  pdf.font("Helvetica").fontSize(SIZE);
}

/** Goes on to the next page when this much does not fit here. */
function roomFor(pdf: PdfDocument, height: number): void {
  if (pdf.y + height > pdf.page.height - pdf.page.margins.bottom) pdf.addPage();
}

export function drawMarkdown(
  pdf: PdfDocument,
  structure: PDFKit.PDFStructureElement,
  source: string,
  options: {
    pictures: PdfPictures;
    /** What stands where a picture cannot be shown. */
    missing: (alt: string) => string;
    /** The alternative text of a picture without a description. */
    undescribed: string;
  },
): void {
  const gap = () => pdf.moveDown(0.6);
  const drawn = (block: MarkdownBlock): void => {
    switch (block.type) {
      case "heading":
        // Never alone at the foot of a page.
        roomFor(pdf, 60);
        structure.add(
          pdf.struct(`H${block.level}`, {}, () =>
            drawLines(pdf, block.children, { size: HEADING[block.level], bold: true }),
          ),
        );
        return;
      case "paragraph":
        structure.add(pdf.struct("P", {}, () => drawLines(pdf, block.children)));
        return;
      case "list": {
        const list = pdf.struct("L");
        structure.add(list);
        for (const [i, item] of block.items.entries()) {
          list.add(
            pdf.struct("LI", {}, () => {
              roomFor(pdf, 2 * SIZE);
              const { y } = pdf;
              const sign = block.ordered ? `${i + 1}.` : "\u2022";
              pdf.font("Helvetica").fontSize(SIZE).text(sign, pdf.page.margins.left, y, {
                lineBreak: false,
              });
              pdf.y = y;
              drawLines(pdf, item, { indent: INDENT });
            }),
          );
        }
        list.end();
        return;
      }
      case "picture": {
        const image = options.pictures.get(block.id);
        if (!image) {
          const text = options.missing(block.alt);
          structure.add(pdf.struct("P", {}, () => drawLines(pdf, [{ type: "text", text }])));
          return;
        }
        const { left, right } = pdf.page.margins;
        // The library's types leave it out.
        const { width, height } = (
          pdf as unknown as { openImage(image: Buffer): { width: number; height: number } }
        ).openImage(image);
        const scale = Math.min(
          (pdf.page.width - left - right) / width,
          PICTURE_HEIGHT / height,
          // At least 110 dots to the inch: a small picture is not blown up.
          72 / 110,
        );
        roomFor(pdf, height * scale);
        const { y } = pdf;
        structure.add(
          pdf.struct("Figure", { alt: block.alt || options.undescribed }, () => {
            pdf.image(image, left, y, { width: width * scale, height: height * scale });
          }),
        );
        pdf.x = left;
        pdf.y = y + height * scale;
      }
    }
  };
  for (const block of parseMarkdown(source, { settings: true, pictures: true })) {
    drawn(block);
    gap();
  }
}
