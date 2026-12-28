// SPDX-License-Identifier: AGPL-3.0-only
// Sponsors, their agreements and instalments (P3.12). In `public_pictures`
// the rows with the purpose "sponsor" are this module's.

import { sql, type Tx } from "@laganda/db";
import {
  type SponsorAgreementStatus,
  type SponsorInstalment,
  type SponsorKind,
  type SponsorLevel,
  type SponsorLevelNames,
  type SponsorLogoBackground,
  type SponsorPlacement,
  z,
} from "@laganda/shared";

export interface ClubRow {
  country: string;
  timeZone: string;
}
export async function club(tx: Tx, clubId: string): Promise<ClubRow> {
  const { rows } = await tx.execute<{ country: string; time_zone: string }>(sql`
    SELECT country, time_zone FROM public.clubs WHERE id = ${clubId}::uuid`);
  return { country: rows[0]!.country, timeZone: rows[0]!.time_zone };
}

/** One change at a time in a club's register: limits, the folder and the level names. */
export async function lockSettings(
  tx: Tx,
  clubId: string,
): Promise<{ id: string; folderId: string | null }> {
  await tx.execute(sql`
    INSERT INTO public.sponsor_settings (club_id) VALUES (${clubId}::uuid)
    ON CONFLICT (club_id) DO NOTHING`);
  const { rows } = await tx.execute<{ id: string; folder: string | null }>(sql`
    SELECT id, document_folder_id AS folder FROM public.sponsor_settings
    WHERE club_id = ${clubId}::uuid FOR UPDATE`);
  return { id: rows[0]!.id, folderId: rows[0]!.folder };
}
export async function setFolder(tx: Tx, clubId: string, folderId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.sponsor_settings SET document_folder_id = ${folderId}::uuid
    WHERE club_id = ${clubId}::uuid`);
}
export async function folder(tx: Tx, clubId: string): Promise<string | null> {
  const { rows } = await tx.execute<{ folder: string | null }>(sql`
    SELECT document_folder_id AS folder FROM public.sponsor_settings WHERE club_id = ${clubId}::uuid`);
  return rows[0]?.folder ?? null;
}
/** The roles that read the agreements' files when somebody comes across them. */
export async function readerRoles(tx: Tx, clubId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT DISTINCT r.id FROM public.roles r
    JOIN public.role_permissions p ON p.club_id = r.club_id AND p.role_id = r.id
    WHERE r.club_id = ${clubId}::uuid AND r.archived_at IS NULL AND r.scope = 'club'
      AND p.permission IN ('club.sponsors.read', 'club.sponsors.manage')
    ORDER BY r.id`);
  return rows.map((r) => r.id);
}

export async function levelNames(tx: Tx, clubId: string): Promise<SponsorLevelNames> {
  const { rows } = await tx.execute<SponsorLevelNames & Record<string, unknown>>(sql`
    SELECT main_name AS main, partner_name AS partner, supporter_name AS supporter
    FROM public.sponsor_settings WHERE club_id = ${clubId}::uuid`);
  return rows[0] ?? { main: null, partner: null, supporter: null };
}
export async function setLevelNames(
  tx: Tx,
  clubId: string,
  names: SponsorLevelNames,
): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    UPDATE public.sponsor_settings SET main_name = ${names.main}, partner_name = ${names.partner},
      supporter_name = ${names.supporter}
    WHERE club_id = ${clubId}::uuid AND (main_name, partner_name, supporter_name)
      IS DISTINCT FROM (${names.main}::text, ${names.partner}::text, ${names.supporter}::text)
    RETURNING id`);
  return rows.length > 0;
}

// --- Sponsors ---------------------------------------------------------------------

const LogoSchema = z.object({ id: z.string(), width: z.number(), height: z.number() });
export type LogoRow = z.infer<typeof LogoSchema>;
const UploadSchema = z.enum(["uploading", "processing", "failed"]).nullable();

export interface SponsorRow {
  id: string;
  kind: SponsorKind;
  name: string;
  business: string;
  website: string | null;
  note: string | null;
  donorAgreedAt: Date | null;
  archivedAt: Date | null;
}
const SPONSOR = sql`s.id, s.kind, s.name, s.business, s.website, s.note,
  s.donor_agreed_at AS "donorAgreedAt", s.archived_at AS "archivedAt"`;

const logoOf = (background: SponsorLogoBackground) => sql`(
  SELECT jsonb_build_object('id', p.id, 'width', p.width, 'height', p.height)
  FROM public.public_pictures p
  WHERE p.club_id = s.club_id AND p.sponsor_id = s.id AND p.background = ${background}
    AND p.status = 'ready'
  ORDER BY p.id DESC LIMIT 1)`;

export interface AgreementSummaryRow {
  id: string;
  group: { id: string; name: string } | null;
  level: SponsorLevel;
  startsOn: string;
  endsOn: string;
  status: SponsorAgreementStatus;
}
const AgreementSummarySchema = z.object({
  id: z.string(),
  group: z.object({ id: z.string(), name: z.string() }).nullable(),
  level: z.enum(["main", "partner", "supporter"]),
  startsOn: z.string(),
  endsOn: z.string(),
  status: z.enum(["draft", "active", "ended"]),
});

/** By name; `cursor`: the last sponsor of the page before. */
export async function sponsors(
  tx: Tx,
  clubId: string,
  page: { archived: boolean; cursor?: string | undefined; limit: number; today: string },
): Promise<
  (SponsorRow & {
    logo: LogoRow | null;
    agreement: AgreementSummaryRow | null;
    toInvoice: { amountMinor: number; currency: string } | null;
  })[]
> {
  const { rows } = await tx.execute<
    SponsorRow & Record<string, unknown> & Record<"logo" | "agreement" | "toInvoice", unknown>
  >(sql`
    SELECT ${SPONSOR}, ${logoOf("light")} AS logo, (
        SELECT jsonb_build_object('id', a.id, 'level', a.level, 'startsOn', a.starts_on,
          'endsOn', a.ends_on, 'status', a.status,
          'group', CASE WHEN g.id IS NOT NULL THEN jsonb_build_object('id', g.id, 'name', g.name) END)
        FROM public.sponsor_agreements a
        LEFT JOIN public.groups g ON g.club_id = a.club_id AND g.id = a.group_id
        WHERE a.club_id = s.club_id AND a.sponsor_id = s.id
        -- The one that runs now, then the next one, then a draft, then the latest.
        ORDER BY CASE
            WHEN a.status = 'active' AND ${page.today}::date BETWEEN a.starts_on AND a.ends_on THEN 0
            WHEN a.status = 'active' AND a.starts_on > ${page.today}::date THEN 1
            WHEN a.status = 'draft' THEN 2 ELSE 3 END,
          a.ends_on DESC, a.id DESC
        LIMIT 1) AS agreement, (
        SELECT jsonb_build_object('amountMinor', sum(i.amount_minor), 'currency', a.currency)
        FROM public.sponsor_agreements a
        JOIN public.sponsor_instalments i ON i.club_id = a.club_id AND i.agreement_id = a.id
        WHERE a.club_id = s.club_id AND a.sponsor_id = s.id AND a.status = 'active' AND s.archived_at IS NULL
          AND i.handled_on IS NULL AND i.due_on <= ${page.today}::date
        GROUP BY a.currency LIMIT 1) AS "toInvoice"
    FROM public.sponsors s
    WHERE s.club_id = ${clubId}::uuid
      AND (s.archived_at IS NOT NULL) = ${page.archived}
      AND ${
        page.cursor
          ? sql`(lower(s.name), s.id) > (SELECT lower(c.name), c.id FROM public.sponsors c
              WHERE c.club_id = ${clubId}::uuid AND c.id = ${page.cursor}::uuid)`
          : sql`true`
      }
    ORDER BY lower(s.name), s.id LIMIT ${page.limit}`);
  return rows.map((r) => ({
    ...r,
    logo: LogoSchema.nullable().parse(r.logo),
    agreement: AgreementSummarySchema.nullable().parse(r.agreement),
    toInvoice: z
      .object({ amountMinor: z.number(), currency: z.string() })
      .nullable()
      .parse(r.toInvoice),
  }));
}

export interface SponsorDetailRow extends SponsorRow {
  logo: LogoRow | null;
  darkLogo: LogoRow | null;
  lightUpload: z.infer<typeof UploadSchema>;
  darkUpload: z.infer<typeof UploadSchema>;
}
/** The newest upload of a background that is not (yet) the logo. */
const uploadOf = (background: SponsorLogoBackground) => sql`(
  SELECT CASE WHEN p.status <> 'ready' THEN p.status END FROM public.public_pictures p
  WHERE p.club_id = s.club_id AND p.sponsor_id = s.id AND p.background = ${background}
  ORDER BY p.id DESC LIMIT 1)`;
export async function sponsor(
  tx: Tx,
  clubId: string,
  id: string,
): Promise<SponsorDetailRow | null> {
  const { rows } = await tx.execute<
    SponsorRow & Record<string, unknown> & Record<"logo" | "darkLogo" | "light" | "dark", unknown>
  >(sql`
    SELECT ${SPONSOR}, ${logoOf("light")} AS logo, ${logoOf("dark")} AS "darkLogo",
      ${uploadOf("light")} AS light, ${uploadOf("dark")} AS dark
    FROM public.sponsors s WHERE s.club_id = ${clubId}::uuid AND s.id = ${id}::uuid`);
  const r = rows[0];
  if (!r) return null;
  return {
    ...r,
    logo: LogoSchema.nullable().parse(r.logo),
    darkLogo: LogoSchema.nullable().parse(r.darkLogo),
    lightUpload: UploadSchema.parse(r.light),
    darkUpload: UploadSchema.parse(r.dark),
  };
}
export async function lockSponsor(tx: Tx, clubId: string, id: string): Promise<SponsorRow | null> {
  const { rows } = await tx.execute<SponsorRow & Record<string, unknown>>(sql`
    SELECT ${SPONSOR} FROM public.sponsors s
    WHERE s.club_id = ${clubId}::uuid AND s.id = ${id}::uuid FOR UPDATE`);
  return rows[0] ?? null;
}
export async function countSponsors(tx: Tx, clubId: string): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM public.sponsors WHERE club_id = ${clubId}::uuid`);
  return rows[0]!.n;
}
export async function insertSponsor(tx: Tx, clubId: string, row: SponsorRow): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.sponsors (id, club_id, kind, name, business, website, note, donor_agreed_at)
    VALUES (${row.id}, ${clubId}, ${row.kind}, ${row.name}, ${row.business}, ${row.website},
      ${row.note}, ${row.donorAgreedAt})`);
}
export async function updateSponsor(tx: Tx, clubId: string, row: SponsorRow): Promise<void> {
  await tx.execute(sql`
    UPDATE public.sponsors SET kind = ${row.kind}, name = ${row.name}, business = ${row.business},
      website = ${row.website}, note = ${row.note}, donor_agreed_at = ${row.donorAgreedAt},
      archived_at = ${row.archivedAt}
    WHERE club_id = ${clubId}::uuid AND id = ${row.id}::uuid`);
}

// --- Agreements --------------------------------------------------------------------

export interface AgreementRow extends AgreementSummaryRow {
  sponsorId: string;
  amountMinor: number | null;
  currency: string;
  inKind: string | null;
  promised: string | null;
  placements: SponsorPlacement[];
  documentId: string | null;
  instalments: SponsorInstalment[];
}
const InstalmentsSchema = z.array(
  z.object({
    id: z.string(),
    dueOn: z.string(),
    amountMinor: z.number(),
    handledOn: z.string().nullable(),
  }),
);

/** Of one sponsor (the latest first), or one agreement. */
export async function agreements(
  tx: Tx,
  clubId: string,
  of: { sponsorId: string } | { agreementId: string },
): Promise<AgreementRow[]> {
  const { rows } = await tx.execute<
    Omit<AgreementRow, "group" | "instalments" | "amountMinor"> &
      Record<string, unknown> & {
        groupId: string | null;
        groupName: string | null;
        amountMinor: string | null;
        instalments: unknown;
      }
  >(sql`
    SELECT a.id, a.sponsor_id AS "sponsorId", a.group_id AS "groupId", g.name AS "groupName",
      a.level, a.starts_on::text AS "startsOn", a.ends_on::text AS "endsOn",
      a.amount_minor::text AS "amountMinor", a.currency, a.in_kind AS "inKind", a.promised,
      to_jsonb(a.placements) AS placements, a.status, a.document_id AS "documentId",
      (SELECT coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'dueOn', i.due_on,
          'amountMinor', i.amount_minor, 'handledOn', i.handled_on) ORDER BY i.due_on, i.id), '[]')
        FROM public.sponsor_instalments i
        WHERE i.club_id = a.club_id AND i.agreement_id = a.id) AS instalments
    FROM public.sponsor_agreements a
    LEFT JOIN public.groups g ON g.club_id = a.club_id AND g.id = a.group_id
    WHERE a.club_id = ${clubId}::uuid AND ${
      "sponsorId" in of
        ? sql`a.sponsor_id = ${of.sponsorId}::uuid`
        : sql`a.id = ${of.agreementId}::uuid`
    }
    ORDER BY a.starts_on DESC, a.id DESC`);
  return rows.map(({ groupId, groupName, ...r }) => ({
    ...r,
    group: groupId ? { id: groupId, name: groupName ?? "" } : null,
    amountMinor: r.amountMinor === null ? null : Number(r.amountMinor),
    instalments: InstalmentsSchema.parse(r.instalments),
  }));
}
export async function lockAgreement(tx: Tx, clubId: string, id: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    SELECT 1 FROM public.sponsor_agreements
    WHERE club_id = ${clubId}::uuid AND id = ${id}::uuid FOR UPDATE`);
  return rows.length > 0;
}
export async function groupName(tx: Tx, clubId: string, id: string): Promise<string | null> {
  const { rows } = await tx.execute<{ name: string }>(sql`
    SELECT name FROM public.groups
    WHERE club_id = ${clubId}::uuid AND id = ${id}::uuid AND archived_at IS NULL`);
  return rows[0]?.name ?? null;
}
export async function hasChildren(tx: Tx, clubId: string, groupId: string): Promise<boolean> {
  const { rows } = await tx.execute<{ has: boolean }>(sql`
    SELECT app.has_childrens_group(${clubId}::uuid, ${groupId}::uuid) AS has`);
  return rows[0]!.has;
}

const textArray = (values: readonly string[]) => sql`${`{${values.join(",")}}`}::text[]`;
/** Whoever writes a last day so near knows it: no reminder of it. */
const told = (endsOn: string, reminderDays: number) => sql`CASE
  WHEN ${endsOn}::date <= current_date + ${reminderDays}::int THEN now() END`;

export type AgreementValues = Omit<
  AgreementRow,
  "group" | "instalments" | "currency" | "documentId"
> & { groupId: string | null };
export async function insertAgreement(
  tx: Tx,
  clubId: string,
  row: AgreementValues,
  currency: string,
  reminderDays: number,
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.sponsor_agreements (id, club_id, sponsor_id, group_id, level, starts_on,
      ends_on, amount_minor, currency, in_kind, promised, placements, status, reminded_at)
    VALUES (${row.id}, ${clubId}, ${row.sponsorId}, ${row.groupId}, ${row.level}, ${row.startsOn},
      ${row.endsOn}, ${row.amountMinor}, ${currency}, ${row.inKind}, ${row.promised},
      ${textArray(row.placements)}, ${row.status}, ${told(row.endsOn, reminderDays)})`);
}
export async function updateAgreement(
  tx: Tx,
  clubId: string,
  row: AgreementValues,
  reminderDays: number,
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.sponsor_agreements SET group_id = ${row.groupId}, level = ${row.level},
      starts_on = ${row.startsOn}, ends_on = ${row.endsOn}, amount_minor = ${row.amountMinor},
      in_kind = ${row.inKind}, promised = ${row.promised}, placements = ${textArray(row.placements)},
      status = ${row.status}, reminded_at = CASE WHEN ends_on = ${row.endsOn}::date THEN reminded_at
        ELSE ${told(row.endsOn, reminderDays)} END
    WHERE club_id = ${clubId}::uuid AND id = ${row.id}::uuid`);
}
/** What is not invoiced is replaced by these. */
export async function replaceInstalments(
  tx: Tx,
  clubId: string,
  agreementId: string,
  rows: readonly { id: string; dueOn: string; amountMinor: number }[],
): Promise<void> {
  await tx.execute(sql`
    DELETE FROM public.sponsor_instalments
    WHERE club_id = ${clubId}::uuid AND agreement_id = ${agreementId}::uuid AND handled_on IS NULL`);
  if (rows.length === 0) return;
  await tx.execute(sql`
    INSERT INTO public.sponsor_instalments (id, club_id, agreement_id, due_on, amount_minor)
    SELECT (r ->> 'id')::uuid, ${clubId}::uuid, ${agreementId}::uuid, (r ->> 'dueOn')::date,
      (r ->> 'amountMinor')::bigint
    FROM jsonb_array_elements(${JSON.stringify(rows)}::jsonb) r`);
}

export async function setDocument(
  tx: Tx,
  clubId: string,
  agreementId: string,
  documentId: string | null,
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.sponsor_agreements SET document_id = ${documentId}::uuid
    WHERE club_id = ${clubId}::uuid AND id = ${agreementId}::uuid`);
}

// --- Instalments --------------------------------------------------------------------

export interface InstalmentRow extends SponsorInstalment {
  currency: string;
  agreementId: string;
  sponsorId: string;
  sponsorName: string;
  groupId: string | null;
  groupName: string | null;
}
/** Of agreements that are agreed: what is not invoiced by its day, or what is, the latest first. */
export async function instalments(
  tx: Tx,
  clubId: string,
  page: { handled: boolean; cursor?: string | undefined; limit: number },
): Promise<InstalmentRow[]> {
  const after = page.handled ? sql`<` : sql`>`;
  const direction = page.handled ? sql`DESC` : sql`ASC`;
  const { rows } = await tx.execute<
    Omit<InstalmentRow, "amountMinor"> & Record<string, unknown> & { amountMinor: string }
  >(sql`
    SELECT i.id, i.due_on::text AS "dueOn", i.amount_minor::text AS "amountMinor",
      i.handled_on::text AS "handledOn", a.currency, a.id AS "agreementId",
      s.id AS "sponsorId", s.name AS "sponsorName", g.id AS "groupId", g.name AS "groupName"
    FROM public.sponsor_instalments i
    JOIN public.sponsor_agreements a ON a.club_id = i.club_id AND a.id = i.agreement_id
    JOIN public.sponsors s ON s.club_id = a.club_id AND s.id = a.sponsor_id
    LEFT JOIN public.groups g ON g.club_id = a.club_id AND g.id = a.group_id
    WHERE i.club_id = ${clubId}::uuid
      AND ${page.handled ? sql`i.handled_on IS NOT NULL` : sql`i.handled_on IS NULL AND a.status = 'active' AND s.archived_at IS NULL`}
      AND ${
        page.cursor
          ? sql`(i.due_on, i.id) ${after} (SELECT c.due_on, c.id FROM public.sponsor_instalments c
              WHERE c.club_id = ${clubId}::uuid AND c.id = ${page.cursor}::uuid)`
          : sql`true`
      }
    ORDER BY i.due_on ${direction}, i.id ${direction} LIMIT ${page.limit}`);
  return rows.map((r) => ({ ...r, amountMinor: Number(r.amountMinor) }));
}
/** Marked as invoiced, or no longer; null: no such instalment, false: it was so already. */
export async function handleInstalment(
  tx: Tx,
  clubId: string,
  id: string,
  handledOn: string | null,
): Promise<{ agreementId: string; changed: boolean } | null> {
  const { rows } = await tx.execute<{ agreement_id: string; handled: boolean }>(sql`
    SELECT i.agreement_id, i.handled_on IS NOT NULL AS handled FROM public.sponsor_instalments i
    JOIN public.sponsor_agreements a ON a.club_id = i.club_id AND a.id = i.agreement_id
    WHERE i.club_id = ${clubId}::uuid AND i.id = ${id}::uuid AND a.status <> 'draft'
    FOR UPDATE OF a, i`);
  const row = rows[0];
  if (!row) return null;
  if (row.handled === (handledOn !== null))
    return { agreementId: row.agreement_id, changed: false };
  await tx.execute(sql`
    UPDATE public.sponsor_instalments SET handled_on = ${handledOn}::date
    WHERE club_id = ${clubId}::uuid AND id = ${id}::uuid`);
  return { agreementId: row.agreement_id, changed: true };
}

// --- Logos ----------------------------------------------------------------------------

export async function logoUploadsSince(tx: Tx, clubId: string, since: Date): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM public.public_pictures
    WHERE club_id = ${clubId}::uuid AND purpose = 'sponsor' AND created_at > ${since}`);
  return rows[0]!.n;
}
export async function insertLogo(
  tx: Tx,
  row: {
    id: string;
    clubId: string;
    sponsorId: string;
    background: SponsorLogoBackground;
    contentType: string;
    size: number;
    by: string;
  },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.public_pictures (id, club_id, purpose, sponsor_id, background, content_type,
      size, uploaded_by_person_id)
    VALUES (${row.id}, ${row.clubId}, 'sponsor', ${row.sponsorId}, ${row.background},
      ${row.contentType}, ${row.size}, ${row.by})`);
}
export async function lockLogo(
  tx: Tx,
  clubId: string,
  sponsorId: string,
  id: string,
): Promise<"uploading" | "processing" | "ready" | "failed" | null> {
  const { rows } = await tx.execute<{
    status: "uploading" | "processing" | "ready" | "failed";
  }>(sql`
    SELECT status FROM public.public_pictures
    WHERE club_id = ${clubId}::uuid AND sponsor_id = ${sponsorId}::uuid AND id = ${id}::uuid
    FOR UPDATE`);
  return rows[0]?.status ?? null;
}
export async function logoProcessing(tx: Tx, clubId: string, id: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.public_pictures SET status = 'processing'
    WHERE club_id = ${clubId}::uuid AND id = ${id}::uuid`);
}
/** Also uploads on their way; their IDs. */
export async function deleteLogos(
  tx: Tx,
  clubId: string,
  sponsorId: string,
  background: SponsorLogoBackground,
): Promise<string[]> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    DELETE FROM public.public_pictures
    WHERE club_id = ${clubId}::uuid AND sponsor_id = ${sponsorId}::uuid
      AND background = ${background} RETURNING id`);
  return rows.map((r) => r.id);
}

// --- Shown ------------------------------------------------------------------------------

/** What the database shows of a sponsor: also the public pages' (app.public_sponsors). */
export const ShownRowsSchema = z.array(
  z
    .object({
      name: z.string(),
      website: z.string().nullable(),
      level: z.enum(["main", "partner", "supporter"]),
      logo: LogoSchema.strict().nullable(),
      darkLogo: LogoSchema.strict().nullable(),
    })
    .strict(),
);
export type ShownRow = z.infer<typeof ShownRowsSchema>[number];

/** For these people; null: there is no such group in the club. */
export async function shownFor(
  tx: Tx,
  clubId: string,
  groupId: string | null,
  personIds: readonly string[],
): Promise<ShownRow[] | null> {
  const { rows } = await tx.execute<{ shown: unknown }>(sql`
    SELECT app.sponsors_for(${clubId}::uuid, ${groupId}::uuid,
      ${`{${personIds.join(",")}}`}::uuid[]) AS shown`);
  return ShownRowsSchema.nullable().parse(rows[0]!.shown);
}
