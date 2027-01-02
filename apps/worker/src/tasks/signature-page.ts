// SPDX-License-Identifier: AGPL-3.0-only
// The signed document (P2.4 part C, ADR 0049 decision 6): when everyone named
// has signed a governing document's version, the worker renders one PDF with
// pdfkit (as invoices, P1.13): the text with its pictures (P3.28 part C), read
// from the storage here and never by a link, then a page with the version, the
// SHA-256 of exactly the signed text and each signer with role, level and
// time; it is stored beside the version. A later change to the text no
// longer matches the hash. Names follow protected identity (ADR 0022):
// a protected signer is shown without a name. IDs only in logs.

import { type Database, sql, type Tx } from "@laganda/db";
import { type Locale, localeOf } from "@laganda/i18n";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import { documentPictureObjectKey, DOMAIN_EVENTS, pictureReferences } from "@laganda/shared";
import type { Task } from "graphile-worker";

import { render } from "../mail.ts";
import { drawPdfLook, loadPdfLook, type PdfLook } from "../pdf-look.ts";
import { drawMarkdown, type PdfPictures, pictureForPdf } from "../pdf-markdown.ts";
import { PdfDocument } from "../pdf-text.ts";
import { visibleName } from "../presenters/mail-names.ts";

export interface SignaturePageInput {
  clubName: string;
  documentName: string;
  versionNumber: number;
  sha256: string;
  timeZone: string;
  /** The signed text, as Markdown. */
  body: string;
  signers: { name: string | null; role: string; signedAt: Date; level: string; provider: string }[];
}

const label = (locale: Locale, key: string, values: Record<string, string> = {}) =>
  render(locale, key, values, "signaturePage.");

function drawSignatures(pdf: PdfDocument, locale: Locale, page: SignaturePageInput): void {
  const when = (d: Date) =>
    new Intl.DateTimeFormat(locale, {
      timeZone: page.timeZone,
      dateStyle: "long",
      timeStyle: "medium",
      hourCycle: "h23",
    }).format(d);
  pdf.font("Helvetica");
  pdf.fontSize(18).text(label(locale, "title"));
  pdf.moveDown(0.5).fontSize(11).text(page.clubName);
  pdf.moveDown().fontSize(12).text(`${page.documentName}`, { continued: false });
  pdf.fontSize(10).text(label(locale, "version", { number: String(page.versionNumber) }));
  pdf.moveDown().text(label(locale, "hash"));
  pdf.font("Courier").fontSize(9).text(page.sha256);
  pdf.font("Helvetica").fontSize(10).moveDown();
  pdf.text(label(locale, "explanation"));
  pdf.moveDown();
  for (const s of page.signers) {
    pdf
      .fontSize(11)
      .text(s.name ?? label(locale, "hidden"))
      .fontSize(10)
      .text(
        label(locale, "signed", {
          role: label(locale, `roles.${s.role}`),
          at: when(s.signedAt),
          level: label(locale, `levels.${s.level}`),
          provider: s.provider,
        }),
      )
      .moveDown(0.5);
  }
}

/** The text and its signatures as a PDF, with what is read aloud said in its structure. */
export function renderSignaturePage(
  locale: Locale,
  page: SignaturePageInput,
  look?: PdfLook | null,
  pictures: PdfPictures = new Map(),
): Promise<Buffer> {
  const pdf = new PdfDocument({
    size: "A4",
    margin: 56,
    info: { Title: page.documentName },
    // A picture's description is read by a screen reader, as on the web.
    pdfVersion: "1.7",
    tagged: true,
    displayTitle: true,
    lang: locale,
  });
  drawPdfLook(pdf, look);
  const chunks: Buffer[] = [];
  pdf.on("data", (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve) =>
    pdf.on("end", () => resolve(Buffer.concat(chunks))),
  );
  const structure = pdf.struct("Document");
  pdf.addStructure(structure);
  if (page.body.trim()) {
    drawMarkdown(pdf, structure, page.body, {
      pictures,
      missing: (alt) => label(locale, alt ? "pictureMissing" : "pictureMissingNoText", { alt }),
      undescribed: label(locale, "pictureNoText"),
    });
    pdf.addPage();
  }
  structure.add(pdf.struct("Sect", {}, () => drawSignatures(pdf, locale, page)));
  structure.end();
  pdf.end();
  return done;
}

async function pageInput(
  tx: Tx,
  clubId: string,
  versionId: string,
): Promise<{
  input: SignaturePageInput;
  key: string;
  locale: Locale;
  pictures: readonly { id: string; status: string; recent: boolean }[];
} | null> {
  const { rows } = await tx.execute<{
    club_name: string;
    locale: string;
    time_zone: string;
    document_id: string;
    document_name: string;
    number: number;
    sha256: string | null;
    body: string | null;
    page_key: string | null;
  }>(sql`
    SELECT c.name AS club_name, c.default_locale AS locale, c.time_zone, d.id AS document_id,
      d.name AS document_name, v.number, v.sha256, v.body,
      v.signature_page_object_key AS page_key
    FROM public.document_versions v
    JOIN public.documents d ON d.id = v.document_id
    JOIN public.clubs c ON c.id = v.club_id
    WHERE v.id = ${versionId}::uuid`);
  const row = rows[0];
  if (!row?.sha256 || row.page_key) return null;
  const { rows: signers } = await tx.execute<{
    signer_person_id: string;
    role: string;
    signed_at: string | null;
    level: string | null;
    provider: string | null;
  }>(sql`
    SELECT signer_person_id, role, signed_at::text, level, provider FROM public.document_signatures
    WHERE version_id = ${versionId}::uuid ORDER BY signed_at, id`);
  if (signers.length === 0 || signers.some((s) => !s.signed_at)) return null;
  const people = [];
  for (const s of signers) {
    people.push({
      name: await visibleName(tx, clubId, s.signer_person_id),
      role: s.role,
      signedAt: new Date(s.signed_at!),
      level: s.level ?? "simple",
      provider: s.provider ?? "in_app",
    });
  }
  const body = row.body ?? "";
  const shown = pictureReferences(body).map((p) => p.id);
  const { rows: pictures } =
    shown.length > 0
      ? await tx.execute<{ id: string; status: string; recent: boolean }>(sql`
          SELECT id, status, created_at > now() - interval '1 hour' AS recent
          FROM public.document_pictures
          WHERE document_id = ${row.document_id}::uuid
            AND id = ANY (${`{${shown.join(",")}}`}::uuid[])`)
      : { rows: [] };
  return {
    pictures,
    key: `documents/${clubId}/${row.document_id}/${versionId}-signatures.pdf`,
    locale: localeOf(row.locale) ?? "sv",
    input: {
      clubName: row.club_name,
      documentName: row.document_name,
      versionNumber: row.number,
      sha256: row.sha256,
      timeZone: row.time_zone,
      body,
      signers: people,
    },
  };
}

/** An image the worker made itself, at most 1600 pixels. */
const PICTURE_BYTES = 8 * 1024 * 1024;

/** Makes and stores a fully signed version's PDF; false when there is nothing to do. */
export async function makeSignaturePage(
  db: Database,
  storage: ObjectStorage,
  clubId: string,
  versionId: string,
): Promise<boolean> {
  const found = await db.withSystem("documents:signature_page", { clubId }, async (tx) => {
    const page = await pageInput(tx, clubId, versionId);
    return page && { ...page, look: await loadPdfLook(tx, storage, clubId) };
  });
  if (!found) return false;
  // The picture is being checked still: the job comes back. One that never was is described.
  if (found.pictures.some((p) => p.status === "processing" && p.recent))
    throw new Error("a picture in the signed text is not ready");
  const pictures = new Map<string, Buffer>();
  for (const { id, status } of found.pictures) {
    if (status !== "ready") continue;
    // A storage that does not answer stops the job, which comes back; one without it goes on.
    const data = await storage.getObject(documentPictureObjectKey(id, "large"), {
      maxBytes: PICTURE_BYTES,
    });
    const picture = data && (await pictureForPdf(data));
    if (picture) pictures.set(id, picture);
  }
  const pdf = await renderSignaturePage(found.locale, found.input, found.look, pictures);
  await storage.putObject(found.key, pdf, "application/pdf");
  await db.withSystem("documents:signature_page", { clubId }, (tx) =>
    tx.execute(sql`
      UPDATE public.document_versions SET signature_page_object_key = ${found.key},
        signature_page_made_at = now()
      WHERE id = ${versionId}::uuid AND signature_page_object_key IS NULL`),
  );
  return true;
}

export function signaturePageTask(db: Database, storage: ObjectStorage | null): Task {
  return async (payload, helpers) => {
    const { clubId, versionId } = DOMAIN_EVENTS["document.signed"].parse(payload);
    if (!storage) {
      helpers.logger.warn("no object storage: signed document not made", { versionId });
      return;
    }
    const made = await makeSignaturePage(db, storage, clubId, versionId);
    helpers.logger.info("signature page", { clubId, versionId, made });
  };
}
