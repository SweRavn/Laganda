// SPDX-License-Identifier: AGPL-3.0-only
// Sponsors (P3.12): the club's register with agreements, instalments and
// logos, and what is shown of them.
//
// - Whether a logo shows is decided when it is asked for, by the agreements'
//   dates (app.sponsors_shown): no job ends anything.
// - What is shown to members is empty for a child, for an unknown age and
//   for whoever acts for a child; clients do not decide (decision 3).
// - Nobody is counted, logged or told apart when sponsors are shown.
// - Files: logos are pictures of the public pages (the worker checks and
//   resizes them); signed agreements lie in a hidden folder of the documents.

import { getCountryPack, isSupportedCountry } from "@laganda/country-packs";
import { audit, type Database, outbox, type TenantContext, type Tx } from "@laganda/db";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import {
  agreementState,
  type CreateSponsorAgreementInput,
  CreateSponsorAgreementSchema,
  type CreateSponsorInput,
  CreateSponsorSchema,
  isRestrictedBusiness,
  localDate,
  pictureUploadKey,
  publicPictureKey,
  type ShownSponsor,
  type Sponsor,
  SPONSOR_LIMITS,
  SPONSOR_REMINDER_DAYS,
  type SponsorAgreement,
  type SponsorBusiness,
  type SponsorInstalmentPage,
  type SponsorInstalmentQuery,
  type SponsorLevelNames,
  SponsorLevelNamesSchema,
  type SponsorLogo,
  type SponsorLogoBackground,
  type SponsorPage,
  type SponsorQuery,
  type StartSponsorDocumentUploadInput,
  StartSponsorDocumentUploadSchema,
  type StartSponsorLogoUploadInput,
  StartSponsorLogoUploadSchema,
  type UpdateSponsorAgreementInput,
  UpdateSponsorAgreementSchema,
  type UpdateSponsorInput,
  UpdateSponsorSchema,
  uuidv7,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, definedOnly, parseInput } from "../../platform/domain/run.ts";
import type { DocumentsService, UploadStarted } from "../documents/index.ts";
import type { EntitlementsService } from "../entitlements/index.ts";
import * as repo from "./sponsors.repository.ts";

const DAY_SECONDS = 24 * 60 * 60;
const LOGO_UPLOAD_SECONDS = 15 * 60;
/** Never seen in the archive: the folder is reached through the agreements only. */
const FOLDER_NAME = "Sponsoravtal";
const AUDIENCE_MAX = 50;

export interface SponsorLogoUpload {
  pictureId: string;
  uploadUrl: string;
  headers: Record<string, string>;
  uploadExpiresAt: Date;
}

const SPONSOR_FIELDS = ["kind", "name", "business", "website", "note"] as const;
const AGREEMENT_FIELDS = [
  "groupId",
  "level",
  "startsOn",
  "endsOn",
  "amountMinor",
  "inKind",
  "promised",
  "placements",
  "status",
] as const;

export class SponsorsService {
  private readonly db: Database;
  private readonly deps: {
    documents: DocumentsService;
    entitlements: Pick<EntitlementsService, "has">;
    storage: ObjectStorage | null;
    now?: () => Date;
  };

  constructor(db: Database, deps: SponsorsService["deps"]) {
    this.db = db;
    this.deps = deps;
  }

  private today(club: repo.ClubRow): string {
    return localDate(this.deps.now?.() ?? new Date(), club.timeZone);
  }

  /**
   * Signed at the start of the UTC day and valid for two: the same address
   * all day and for everyone, so that browsers and phones keep the picture.
   */
  private logo(row: repo.LogoRow | null): SponsorLogo | null {
    if (!row || !this.deps.storage) return null;
    // eslint-disable-next-line laganda/no-utc-today -- a day-long bucket that keeps a signed address the same, nobody's date
    const signedAt = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
    const url = (size: number) =>
      this.deps.storage!.presignView(publicPictureKey(row.id, size), {
        expiresSeconds: 2 * DAY_SECONDS,
        signedAt,
      });
    return { ...row, small: url(128), large: url(512) };
  }

  // --- The register --------------------------------------------------------------------

  list(context: TenantContext, query: SponsorQuery): Promise<SponsorPage> {
    return this.db.withTenant(context, async (tx) => {
      const { clubId } = context;
      const today = this.today(await repo.club(tx, clubId));
      const rows = await repo.sponsors(tx, clubId, {
        archived: query.archived === "true",
        cursor: query.cursor,
        limit: query.limit + 1,
        today,
      });
      const items = rows.slice(0, query.limit);
      return {
        items: items.map(({ agreement, toInvoice, ...row }) => ({
          ...this.sponsorOf(row),
          toInvoice,
          agreement: agreement && {
            id: agreement.id,
            group: agreement.group,
            level: agreement.level,
            startsOn: agreement.startsOn,
            endsOn: agreement.endsOn,
            state: agreementState(agreement, today),
          },
        })),
        nextCursor: rows.length > query.limit ? items.at(-1)!.id : null,
        levelNames: await repo.levelNames(tx, clubId),
      };
    });
  }

  private sponsorOf(row: repo.SponsorRow & { logo: repo.LogoRow | null }) {
    return {
      id: row.id,
      kind: row.kind,
      name: row.name,
      business: row.business as SponsorBusiness,
      website: row.website,
      archived: row.archivedAt !== null,
      donorAgreed: row.donorAgreedAt !== null,
      logo: this.logo(row.logo),
    };
  }

  get(context: TenantContext, sponsorId: string): Promise<Sponsor> {
    return this.db.withTenant(context, (tx) => this.getInTx(tx, context.clubId, sponsorId));
  }

  private async getInTx(tx: Tx, clubId: string, sponsorId: string): Promise<Sponsor> {
    const row = await repo.sponsor(tx, clubId, sponsorId);
    if (!row) throw new DomainError("not_found");
    return {
      ...this.sponsorOf(row),
      note: row.note,
      darkLogo: this.logo(row.darkLogo),
      logoUploads: { light: row.lightUpload, dark: row.darkUpload },
      levelNames: await repo.levelNames(tx, clubId),
      agreements: await this.agreementsOf(
        tx,
        clubId,
        await repo.agreements(tx, clubId, { sponsorId }),
      ),
    };
  }

  private async agreementsOf(
    tx: Tx,
    clubId: string,
    rows: readonly repo.AgreementRow[],
  ): Promise<SponsorAgreement[]> {
    const today = this.today(await repo.club(tx, clubId));
    const documentIds = rows.map((r) => r.documentId).filter((id): id is string => id !== null);
    const folderId = documentIds.length > 0 ? await repo.folder(tx, clubId) : null;
    const files = new Map(
      folderId
        ? (await this.deps.documents.receiptsInTx(tx, folderId, documentIds)).map((d) => [
            d.id,
            { id: d.id, name: d.name, ready: d.ready },
          ])
        : [],
    );
    return rows.map(({ documentId, ...row }) => ({
      ...row,
      state: agreementState(row, today),
      document: (documentId && files.get(documentId)) || null,
    }));
  }

  create(context: TenantContext, input: CreateSponsorInput): Promise<Sponsor> {
    const data = parseInput(CreateSponsorSchema, input);
    return this.db.withTenant(context, async (tx) => {
      const { clubId } = context;
      await repo.lockSettings(tx, clubId);
      if ((await repo.countSponsors(tx, clubId)) >= SPONSOR_LIMITS.sponsors) {
        throw new DomainError("sponsor_limit");
      }
      const id = uuidv7();
      await repo.insertSponsor(tx, clubId, {
        ...data,
        id,
        donorAgreedAt: data.kind === "private" && data.donorAgreed ? new Date() : null,
        archivedAt: null,
      });
      await this.record(tx, "sponsor.created", "sponsor", id);
      return this.getInTx(tx, clubId, id);
    });
  }

  update(context: TenantContext, sponsorId: string, input: UpdateSponsorInput): Promise<Sponsor> {
    const { archived, donorAgreed, ...fields } = definedOnly(
      parseInput(UpdateSponsorSchema, input),
    );
    return this.db.withTenant(context, async (tx) => {
      const { clubId } = context;
      const current = await repo.lockSponsor(tx, clubId, sponsorId);
      if (!current) throw new DomainError("not_found");
      const next = { ...current, ...fields };
      const agreed = donorAgreed ?? current.donorAgreedAt !== null;
      next.donorAgreedAt =
        next.kind === "private" && agreed ? (current.donorAgreedAt ?? new Date()) : null;
      if (archived !== undefined) {
        next.archivedAt = archived ? (current.archivedAt ?? new Date()) : null;
      }
      const changed: string[] = SPONSOR_FIELDS.filter((key) => next[key] !== current[key]);
      if ((next.donorAgreedAt === null) !== (current.donorAgreedAt === null)) {
        changed.push("donorAgreed");
      }
      const moved = (next.archivedAt === null) !== (current.archivedAt === null);
      if (changed.length > 0 || moved) await repo.updateSponsor(tx, clubId, next);
      if (changed.length > 0) {
        await this.record(tx, "sponsor.changed", "sponsor", sponsorId, changed);
      }
      if (moved) {
        const action = next.archivedAt ? "sponsor.archived" : "sponsor.restored";
        await this.record(tx, action, "sponsor", sponsorId);
      }
      if (changed.length > 0 || moved) await this.publicChanged(tx, clubId);
      return this.getInTx(tx, clubId, sponsorId);
    });
  }

  setLevelNames(context: TenantContext, input: SponsorLevelNames): Promise<SponsorLevelNames> {
    const names = parseInput(SponsorLevelNamesSchema, input);
    return this.db.withTenant(context, async (tx) => {
      const { id } = await repo.lockSettings(tx, context.clubId);
      if (await repo.setLevelNames(tx, context.clubId, names)) {
        await this.record(tx, "sponsor.levels_changed", "sponsor_settings", id);
      }
      return names;
    });
  }

  private record(
    tx: Tx,
    action: Parameters<typeof audit.record>[1]["action"],
    resourceType: string,
    resourceId: string,
    changedFields?: string[],
  ): Promise<void> {
    return audit.record(tx, {
      action,
      resourceType,
      resourceId,
      ...(changedFields ? { changedFields } : {}),
    });
  }

  /** The public pages' cached answers are dropped. */
  private async publicChanged(tx: Tx, clubId: string): Promise<void> {
    await outbox.publish(tx, "club.public_site.changed", { clubId });
  }

  // --- Agreements ------------------------------------------------------------------------

  createAgreement(
    context: TenantContext,
    input: CreateSponsorAgreementInput,
  ): Promise<SponsorAgreement> {
    const { instalments, ...data } = parseInput(CreateSponsorAgreementSchema, input);
    return this.db.withTenant(context, async (tx) => {
      const { clubId } = context;
      const sponsor = await repo.lockSponsor(tx, clubId, data.sponsorId);
      if (!sponsor) throw new DomainError("not_found");
      const known = await repo.agreements(tx, clubId, { sponsorId: sponsor.id });
      if (known.length >= SPONSOR_LIMITS.agreements) throw new DomainError("sponsor_limit");
      const row = { ...data, id: uuidv7(), placements: [...new Set(data.placements)] };
      await this.check(tx, clubId, sponsor, row, true);
      this.checkInstalments(row.amountMinor, instalments, 0);
      const { country } = await repo.club(tx, clubId);
      const { currency } = getCountryPack(
        isSupportedCountry(country) ? country : "SE",
      ).localeDefaults;
      await repo.insertAgreement(tx, clubId, row, currency, SPONSOR_REMINDER_DAYS);
      await this.instalmentsInTx(tx, clubId, row.id, instalments);
      await this.record(tx, "sponsor_agreement.created", "sponsor_agreement", row.id);
      if (row.status !== "draft") await this.publicChanged(tx, clubId);
      return this.agreementInTx(tx, clubId, row.id);
    });
  }

  updateAgreement(
    context: TenantContext,
    agreementId: string,
    input: UpdateSponsorAgreementInput,
  ): Promise<SponsorAgreement> {
    const { instalments, ...data } = definedOnly(parseInput(UpdateSponsorAgreementSchema, input));
    return this.db.withTenant(context, async (tx) => {
      const { clubId } = context;
      const [found] = await repo.agreements(tx, clubId, { agreementId });
      const sponsor = found && (await repo.lockSponsor(tx, clubId, found.sponsorId));
      if (!sponsor || !(await repo.lockAgreement(tx, clubId, agreementId))) {
        throw new DomainError("not_found");
      }
      // Read again under the locks.
      const [before] = await repo.agreements(tx, clubId, { agreementId });
      const { group, ...rest } = before!;
      const current: repo.AgreementValues = { ...rest, groupId: group?.id ?? null };
      const next = { ...current, ...data };
      next.placements = [...new Set(next.placements)];
      const moved = next.groupId !== current.groupId;
      const handled = rest.instalments.filter((i) => i.handledOn !== null);
      // What is invoiced was the group's.
      if (moved && handled.length > 0) throw new DomainError("sponsor_agreement_invoiced");
      await this.check(tx, clubId, sponsor, next, moved);
      const open = instalments ?? rest.instalments.filter((i) => i.handledOn === null);
      if (instalments !== undefined || next.amountMinor !== current.amountMinor) {
        this.checkInstalments(
          next.amountMinor,
          open,
          handled.reduce((sum, i) => sum + i.amountMinor, 0),
        );
      }
      const changed: string[] = AGREEMENT_FIELDS.filter(
        (key) => JSON.stringify(next[key]) !== JSON.stringify(current[key]),
      );
      if (changed.length > 0) {
        await repo.updateAgreement(tx, clubId, next, SPONSOR_REMINDER_DAYS);
      }
      if (instalments !== undefined) {
        const plain = (list: readonly { dueOn: string; amountMinor: number }[]) =>
          JSON.stringify(list.map((i) => [i.dueOn, i.amountMinor]).sort());
        if (plain(open) !== plain(rest.instalments.filter((i) => i.handledOn === null))) {
          await this.instalmentsInTx(tx, clubId, agreementId, instalments);
          changed.push("instalments");
        }
      }
      if (changed.length > 0) {
        const action =
          next.status !== current.status && next.status !== "draft"
            ? next.status === "active"
              ? "sponsor_agreement.activated"
              : "sponsor_agreement.ended"
            : "sponsor_agreement.changed";
        await this.record(tx, action, "sponsor_agreement", agreementId, changed);
        await this.publicChanged(tx, clubId);
      }
      return this.agreementInTx(tx, clubId, agreementId);
    });
  }

  private async agreementInTx(tx: Tx, clubId: string, id: string): Promise<SponsorAgreement> {
    const rows = await repo.agreements(tx, clubId, { agreementId: id });
    return (await this.agreementsOf(tx, clubId, rows))[0]!;
  }

  private async check(
    tx: Tx,
    clubId: string,
    sponsor: repo.SponsorRow,
    a: repo.AgreementValues,
    newGroup: boolean,
  ): Promise<void> {
    if (a.endsOn < a.startsOn) throw new DomainError("sponsor_agreement_dates");
    if (a.status !== "draft" && a.amountMinor === null && a.inKind === null) {
      throw new DomainError("sponsor_agreement_empty");
    }
    if (a.placements.includes("app_group") && !a.groupId) {
      throw new DomainError("sponsor_placement_group");
    }
    if (newGroup && a.groupId && (await repo.groupName(tx, clubId, a.groupId)) === null) {
      throw new DomainError("not_found");
    }
    // What the reading side refuses anyway (decision 4) is said while writing.
    if (!isRestrictedBusiness(sponsor.business)) return;
    if (a.placements.includes("public_page")) throw new DomainError("sponsor_business_public");
    if (a.groupId && a.placements.length > 0 && (await repo.hasChildren(tx, clubId, a.groupId))) {
      throw new DomainError("sponsor_business_children");
    }
  }

  /** Together with what is invoiced they are the amount; none at all: not decided yet. */
  private checkInstalments(
    amountMinor: number | null,
    open: readonly { amountMinor: number }[],
    invoiced: number,
  ): void {
    if (invoiced > (amountMinor ?? 0)) throw new DomainError("sponsor_agreement_invoiced");
    if (open.length === 0 && invoiced === 0) return;
    const sum = open.reduce((total, i) => total + i.amountMinor, invoiced);
    if (sum !== amountMinor) throw new DomainError("sponsor_instalments_sum");
  }

  private instalmentsInTx(
    tx: Tx,
    clubId: string,
    agreementId: string,
    rows: readonly { dueOn: string; amountMinor: number }[],
  ): Promise<void> {
    return repo.replaceInstalments(
      tx,
      clubId,
      agreementId,
      rows.map((r) => ({ ...r, id: uuidv7() })),
    );
  }

  // --- What is to be invoiced ---------------------------------------------------------------

  instalments(
    context: TenantContext,
    query: SponsorInstalmentQuery,
  ): Promise<SponsorInstalmentPage> {
    return this.db.withTenant(context, async (tx) => {
      const { clubId } = context;
      const today = this.today(await repo.club(tx, clubId));
      const rows = await repo.instalments(tx, clubId, {
        handled: query.handled === "true",
        cursor: query.cursor,
        limit: query.limit + 1,
      });
      const items = rows.slice(0, query.limit);
      return {
        items: items.map((r) => ({
          id: r.id,
          dueOn: r.dueOn,
          amountMinor: r.amountMinor,
          handledOn: r.handledOn,
          currency: r.currency,
          state: r.handledOn ? "handled" : r.dueOn <= today ? "due" : "coming",
          agreementId: r.agreementId,
          sponsor: { id: r.sponsorId, name: r.sponsorName },
          group: r.groupId ? { id: r.groupId, name: r.groupName ?? "" } : null,
        })),
        nextCursor: rows.length > query.limit ? items.at(-1)!.id : null,
      };
    });
  }

  /** The treasurer has invoiced it by hand, or takes that back. */
  handleInstalment(context: TenantContext, instalmentId: string, handled: boolean): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const { clubId } = context;
      const day = handled ? this.today(await repo.club(tx, clubId)) : null;
      const row = await repo.handleInstalment(tx, clubId, instalmentId, day);
      if (!row) throw new DomainError("not_found");
      if (!row.changed) return;
      await this.record(
        tx,
        handled ? "sponsor_agreement.instalment_handled" : "sponsor_agreement.instalment_reopened",
        "sponsor_agreement",
        row.agreementId,
      );
    });
  }

  // --- The logo --------------------------------------------------------------------------------

  startLogoUpload(
    context: TenantContext,
    sponsorId: string,
    input: StartSponsorLogoUploadInput,
  ): Promise<SponsorLogoUpload> {
    const data = parseInput(StartSponsorLogoUploadSchema, input);
    const by = actorPersonId(context);
    const { storage } = this.deps;
    if (!storage) throw new DomainError("pictures_storage_unavailable");
    return this.db.withTenant(context, async (tx) => {
      const { clubId } = context;
      // Serialises the count.
      await repo.lockSettings(tx, clubId);
      if (!(await repo.lockSponsor(tx, clubId, sponsorId))) throw new DomainError("not_found");
      const since = new Date(Date.now() - DAY_SECONDS * 1000);
      if ((await repo.logoUploadsSince(tx, clubId, since)) >= SPONSOR_LIMITS.logoUploadsPerDay) {
        throw new DomainError("picture_upload_limit");
      }
      const pictureId = uuidv7();
      await repo.insertLogo(tx, { ...data, id: pictureId, clubId, sponsorId, by });
      return {
        pictureId,
        uploadUrl: storage.presignUpload(pictureUploadKey(pictureId), {
          expiresSeconds: LOGO_UPLOAD_SECONDS,
          size: data.size,
          contentType: data.contentType,
        }),
        headers: { "content-type": data.contentType, "content-length": String(data.size) },
        uploadExpiresAt: new Date(Date.now() + LOGO_UPLOAD_SECONDS * 1000),
      };
    });
  }

  /** The worker checks and resizes it; then it takes the place of the earlier one. */
  logoUploaded(context: TenantContext, sponsorId: string, pictureId: string): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const { clubId } = context;
      const status = await repo.lockLogo(tx, clubId, sponsorId, pictureId);
      if (!status) throw new DomainError("not_found");
      if (status === "processing" || status === "ready") return;
      if (status !== "uploading") throw new DomainError("picture_upload_not_open");
      await repo.logoProcessing(tx, clubId, pictureId);
      await outbox.publish(tx, "public_picture.uploaded", { clubId, pictureId });
    });
  }

  removeLogo(
    context: TenantContext,
    sponsorId: string,
    background: SponsorLogoBackground,
  ): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const { clubId } = context;
      if (!(await repo.lockSponsor(tx, clubId, sponsorId))) throw new DomainError("not_found");
      const pictureIds = await repo.deleteLogos(tx, clubId, sponsorId, background);
      if (pictureIds.length === 0) return;
      await outbox.publish(tx, "public_pictures.deleted", { clubId, pictureIds });
      await this.record(tx, "sponsor.logo_changed", "sponsor", sponsorId, [background]);
      await this.publicChanged(tx, clubId);
    });
  }

  // --- The signed agreement ----------------------------------------------------------------------

  async startDocumentUpload(
    context: TenantContext,
    agreementId: string,
    input: StartSponsorDocumentUploadInput,
  ): Promise<UploadStarted> {
    const data = parseInput(StartSponsorDocumentUploadSchema, input);
    const folderId = await this.db.withTenant(context, async (tx) => {
      const { clubId } = context;
      if (!(await repo.lockAgreement(tx, clubId, agreementId))) throw new DomainError("not_found");
      const { folderId: existing } = await repo.lockSettings(tx, clubId);
      if (existing) return existing;
      const roles = await repo.readerRoles(tx, clubId);
      const id = await this.deps.documents.createReceiptFolderInTx(tx, clubId, {
        name: FOLDER_NAME,
        audience: roles
          .slice(0, AUDIENCE_MAX)
          .map((roleId) => ({ kind: "club_role" as const, roleId })),
        by: null,
      });
      await repo.setFolder(tx, clubId, id);
      return id;
    });
    return this.deps.documents.startReceiptUpload(context, folderId, data);
  }

  /**
   * The file is the agreement's from now on; one it replaces belongs to
   * nothing and goes with documents:unattached_receipts.
   */
  async documentUploaded(
    context: TenantContext,
    agreementId: string,
    file: { documentId: string; versionId: string },
  ): Promise<void> {
    const me = actorPersonId(context);
    const folderId = await this.db.withTenant(context, async (tx) => {
      const { clubId } = context;
      const [agreement] = (await repo.lockAgreement(tx, clubId, agreementId))
        ? await repo.agreements(tx, clubId, { agreementId })
        : [];
      const folder = agreement ? await repo.folder(tx, clubId) : null;
      const [found] = folder
        ? await this.deps.documents.receiptsInTx(tx, folder, [file.documentId])
        : [];
      if (!folder || !agreement || found?.createdBy !== me) throw new DomainError("not_found");
      if (agreement.documentId !== file.documentId) {
        await repo.setDocument(tx, clubId, agreementId, file.documentId);
        await this.record(tx, "sponsor_agreement.file_added", "sponsor_agreement", agreementId);
      }
      return folder;
    });
    await this.deps.documents.receiptUploaded(context, folderId, file.documentId, file.versionId);
  }

  async downloadDocument(
    context: TenantContext,
    agreementId: string,
  ): Promise<{ url: string; expiresAt: Date }> {
    const { folderId, documentId } = await this.db.withTenant(context, async (tx) => {
      const [agreement] = await repo.agreements(tx, context.clubId, { agreementId });
      const folder = await repo.folder(tx, context.clubId);
      if (!agreement?.documentId || !folder) throw new DomainError("not_found");
      return { folderId: folder, documentId: agreement.documentId };
    });
    return this.deps.documents.downloadReceipt(context, folderId, documentId);
  }

  removeDocument(context: TenantContext, agreementId: string): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const { clubId } = context;
      if (!(await repo.lockAgreement(tx, clubId, agreementId))) throw new DomainError("not_found");
      const [agreement] = await repo.agreements(tx, clubId, { agreementId });
      if (!agreement?.documentId) return;
      await repo.setDocument(tx, clubId, agreementId, null);
      await this.record(tx, "sponsor_agreement.file_removed", "sponsor_agreement", agreementId);
    });
  }

  // --- Shown ----------------------------------------------------------------------------------------

  /**
   * The sponsors of the club's page or a group's, for the caller and the
   * person they act for. Without the feature there are none; nothing is
   * deleted, so they are back with it.
   */
  async shown(context: TenantContext, groupId: string | null): Promise<ShownSponsor[]> {
    const people = [
      ...new Set([actorPersonId(context), ...(context.onBehalfOf ? [context.onBehalfOf] : [])]),
    ];
    const has = await this.deps.entitlements.has(context.clubId, "sponsors");
    const rows = await this.db.withTenant(context, (tx) =>
      repo.shownFor(tx, context.clubId, groupId, has ? people : []),
    );
    if (!rows) throw new DomainError("not_found");
    return rows.map((r) => ({ ...r, logo: this.logo(r.logo), darkLogo: this.logo(r.darkLogo) }));
  }
}
