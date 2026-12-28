// SPDX-License-Identifier: AGPL-3.0-only
// Sponsors (P3.12): the register and its agreements for those who read or
// manage them, what is to be invoiced, and the sponsors that are shown. The
// `sponsors` feature; without it the register is closed and nothing is
// shown, and nothing is deleted. No answer has a person in it.

import {
  ClubLogoUploadSchema,
  ClubParamsSchema,
  type CreateSponsorAgreementInput,
  CreateSponsorAgreementSchema,
  type CreateSponsorInput,
  CreateSponsorSchema,
  DocumentDownloadSchema,
  type HandleSponsorInstalmentInput,
  HandleSponsorInstalmentSchema,
  type ShownSponsors,
  type ShownSponsorsQuery,
  ShownSponsorsQuerySchema,
  ShownSponsorsSchema,
  type Sponsor,
  type SponsorAgreement,
  SponsorAgreementParamsSchema,
  SponsorAgreementSchema,
  SponsorDocumentUploadedSchema,
  type SponsorInstalmentPage,
  SponsorInstalmentPageSchema,
  SponsorInstalmentParamsSchema,
  type SponsorInstalmentQuery,
  SponsorInstalmentQuerySchema,
  type SponsorLevelNames,
  SponsorLevelNamesSchema,
  SponsorLogoQuerySchema,
  SponsorLogoUploadedSchema,
  type SponsorPage,
  SponsorPageSchema,
  SponsorParamsSchema,
  type SponsorQuery,
  SponsorQuerySchema,
  SponsorSchema,
  type StartSponsorDocumentUploadInput,
  StartSponsorDocumentUploadSchema,
  type StartSponsorLogoUploadInput,
  StartSponsorLogoUploadSchema,
  type UpdateSponsorAgreementInput,
  UpdateSponsorAgreementSchema,
  type UpdateSponsorInput,
  UpdateSponsorSchema,
  UploadStartedSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Param, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";
import { RequiresEntitlement } from "../entitlements/index.ts";
import { SponsorsService } from "./sponsors.service.ts";

const TAGS = ["sponsors"];
const READ = { permission: "club.sponsors.read", resource: "club" } as const;
const MANAGE = { permission: "club.sponsors.manage", resource: "club" } as const;

const contextOf = (authz: RequestAuthorization) =>
  tenantContext(authz, resourceOf(authz, "club").clubId);

@Controller("clubs/:clubId")
export class SponsorsController {
  private readonly sponsors: SponsorsService;

  constructor(sponsors: SponsorsService) {
    this.sponsors = sponsors;
  }

  @Endpoint({
    method: "GET",
    path: "sponsors",
    summary: "The club's sponsors by name, each with its present agreement",
    tags: TAGS,
    access: READ,
    request: { params: ClubParamsSchema, query: SponsorQuerySchema },
    response: SponsorPageSchema,
  })
  @RequiresEntitlement("sponsors")
  list(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: SponsorQuery,
  ): Promise<SponsorPage> {
    return this.sponsors.list(contextOf(authz), query);
  }

  @Endpoint({
    method: "POST",
    path: "sponsors",
    summary: "Add a sponsor: a company, or a private donor",
    tags: TAGS,
    access: MANAGE,
    request: { params: ClubParamsSchema, body: CreateSponsorSchema },
    response: SponsorSchema,
    status: 201,
  })
  @RequiresEntitlement("sponsors")
  create(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: CreateSponsorInput,
  ): Promise<Sponsor> {
    return this.sponsors.create(contextOf(authz), body);
  }

  // Before `sponsors/:sponsorId`, which it would otherwise be.
  @Endpoint({
    method: "GET",
    path: "sponsors/shown",
    summary:
      "The sponsors shown on the club's page, or a group's: none for a child, an unknown age, or whoever acts for a child",
    tags: TAGS,
    access: { permission: "club.read", resource: "club" },
    request: { params: ClubParamsSchema, query: ShownSponsorsQuerySchema },
    response: ShownSponsorsSchema,
  })
  async shown(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: ShownSponsorsQuery,
  ): Promise<ShownSponsors> {
    return { items: await this.sponsors.shown(contextOf(authz), query.groupId ?? null) };
  }

  @Endpoint({
    method: "PUT",
    path: "sponsor-levels",
    summary: "The club's own names for the levels of sponsors",
    tags: TAGS,
    access: MANAGE,
    request: { params: ClubParamsSchema, body: SponsorLevelNamesSchema },
    response: SponsorLevelNamesSchema,
  })
  @RequiresEntitlement("sponsors")
  setLevelNames(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: SponsorLevelNames,
  ): Promise<SponsorLevelNames> {
    return this.sponsors.setLevelNames(contextOf(authz), body);
  }

  @Endpoint({
    method: "GET",
    path: "sponsors/:sponsorId",
    summary: "A sponsor with its agreements",
    tags: TAGS,
    access: READ,
    request: { params: SponsorParamsSchema },
    response: SponsorSchema,
  })
  @RequiresEntitlement("sponsors")
  get(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() { sponsorId }: z.infer<typeof SponsorParamsSchema>,
  ): Promise<Sponsor> {
    return this.sponsors.get(contextOf(authz), sponsorId);
  }

  @Endpoint({
    method: "PATCH",
    path: "sponsors/:sponsorId",
    summary: "Change, archive or restore a sponsor",
    tags: TAGS,
    access: MANAGE,
    request: { params: SponsorParamsSchema, body: UpdateSponsorSchema },
    response: SponsorSchema,
  })
  @RequiresEntitlement("sponsors")
  update(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() { sponsorId }: z.infer<typeof SponsorParamsSchema>,
    @Body() body: UpdateSponsorInput,
  ): Promise<Sponsor> {
    return this.sponsors.update(contextOf(authz), sponsorId, body);
  }

  @Endpoint({
    method: "POST",
    path: "sponsors/:sponsorId/logo",
    summary: "Start uploading a sponsor's logo (a short-lived pre-signed link)",
    tags: TAGS,
    access: MANAGE,
    request: { params: SponsorParamsSchema, body: StartSponsorLogoUploadSchema },
    response: ClubLogoUploadSchema,
    status: 201,
  })
  @RequiresEntitlement("sponsors")
  async startLogo(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() { sponsorId }: z.infer<typeof SponsorParamsSchema>,
    @Body() body: StartSponsorLogoUploadInput,
  ): Promise<z.infer<typeof ClubLogoUploadSchema>> {
    const { uploadExpiresAt, ...upload } = await this.sponsors.startLogoUpload(
      contextOf(authz),
      sponsorId,
      body,
    );
    return { ...upload, uploadExpiresAt: uploadExpiresAt.toISOString() };
  }

  @Endpoint({
    method: "POST",
    path: "sponsors/:sponsorId/logo/uploaded",
    summary: "The logo is uploaded: it is checked and resized, then shown",
    tags: TAGS,
    access: MANAGE,
    request: { params: SponsorParamsSchema, body: SponsorLogoUploadedSchema },
    response: z.null(),
    status: 204,
  })
  @RequiresEntitlement("sponsors")
  async logoUploaded(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() { sponsorId }: z.infer<typeof SponsorParamsSchema>,
    @Body() body: z.infer<typeof SponsorLogoUploadedSchema>,
  ): Promise<null> {
    await this.sponsors.logoUploaded(contextOf(authz), sponsorId, body.pictureId);
    return null;
  }

  @Endpoint({
    method: "DELETE",
    path: "sponsors/:sponsorId/logo",
    summary: "Remove a sponsor's logo for a light or a dark background",
    tags: TAGS,
    access: MANAGE,
    request: { params: SponsorParamsSchema, query: SponsorLogoQuerySchema },
    response: z.null(),
    status: 204,
  })
  @RequiresEntitlement("sponsors")
  async removeLogo(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() { sponsorId }: z.infer<typeof SponsorParamsSchema>,
    @Query() query: z.infer<typeof SponsorLogoQuerySchema>,
  ): Promise<null> {
    await this.sponsors.removeLogo(contextOf(authz), sponsorId, query.background);
    return null;
  }

  @Endpoint({
    method: "POST",
    path: "sponsor-agreements",
    summary: "Add an agreement with a sponsor, for the club or a group",
    tags: TAGS,
    access: MANAGE,
    request: { params: ClubParamsSchema, body: CreateSponsorAgreementSchema },
    response: SponsorAgreementSchema,
    status: 201,
  })
  @RequiresEntitlement("sponsors")
  createAgreement(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: CreateSponsorAgreementInput,
  ): Promise<SponsorAgreement> {
    return this.sponsors.createAgreement(contextOf(authz), body);
  }

  @Endpoint({
    method: "PATCH",
    path: "sponsor-agreements/:agreementId",
    summary: "Change, start or end an agreement; what is invoiced stays",
    tags: TAGS,
    access: MANAGE,
    request: { params: SponsorAgreementParamsSchema, body: UpdateSponsorAgreementSchema },
    response: SponsorAgreementSchema,
  })
  @RequiresEntitlement("sponsors")
  updateAgreement(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() { agreementId }: z.infer<typeof SponsorAgreementParamsSchema>,
    @Body() body: UpdateSponsorAgreementInput,
  ): Promise<SponsorAgreement> {
    return this.sponsors.updateAgreement(contextOf(authz), agreementId, body);
  }

  @Endpoint({
    method: "POST",
    path: "sponsor-agreements/:agreementId/document",
    summary: "Start uploading the signed agreement (a short-lived pre-signed link)",
    tags: TAGS,
    access: MANAGE,
    request: { params: SponsorAgreementParamsSchema, body: StartSponsorDocumentUploadSchema },
    response: UploadStartedSchema,
    status: 201,
  })
  @RequiresEntitlement("sponsors")
  async startDocument(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() { agreementId }: z.infer<typeof SponsorAgreementParamsSchema>,
    @Body() body: StartSponsorDocumentUploadInput,
  ): Promise<z.infer<typeof UploadStartedSchema>> {
    const upload = await this.sponsors.startDocumentUpload(contextOf(authz), agreementId, body);
    return { ...upload, uploadExpiresAt: upload.uploadExpiresAt.toISOString() };
  }

  @Endpoint({
    method: "POST",
    path: "sponsor-agreements/:agreementId/document/uploaded",
    summary: "The signed agreement is uploaded: it is scanned before it can be read",
    tags: TAGS,
    access: MANAGE,
    request: { params: SponsorAgreementParamsSchema, body: SponsorDocumentUploadedSchema },
    response: z.null(),
    status: 204,
  })
  @RequiresEntitlement("sponsors")
  async documentUploaded(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() { agreementId }: z.infer<typeof SponsorAgreementParamsSchema>,
    @Body() body: z.infer<typeof SponsorDocumentUploadedSchema>,
  ): Promise<null> {
    await this.sponsors.documentUploaded(contextOf(authz), agreementId, body);
    return null;
  }

  @Endpoint({
    method: "GET",
    path: "sponsor-agreements/:agreementId/document",
    summary: "A short-lived link to the signed agreement",
    tags: TAGS,
    access: READ,
    request: { params: SponsorAgreementParamsSchema },
    response: DocumentDownloadSchema,
  })
  @RequiresEntitlement("sponsors")
  async document(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() { agreementId }: z.infer<typeof SponsorAgreementParamsSchema>,
  ): Promise<z.infer<typeof DocumentDownloadSchema>> {
    const link = await this.sponsors.downloadDocument(contextOf(authz), agreementId);
    return { url: link.url, expiresAt: link.expiresAt.toISOString() };
  }

  @Endpoint({
    method: "DELETE",
    path: "sponsor-agreements/:agreementId/document",
    summary: "Take the signed agreement away",
    tags: TAGS,
    access: MANAGE,
    request: { params: SponsorAgreementParamsSchema },
    response: z.null(),
    status: 204,
  })
  @RequiresEntitlement("sponsors")
  async removeDocument(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() { agreementId }: z.infer<typeof SponsorAgreementParamsSchema>,
  ): Promise<null> {
    await this.sponsors.removeDocument(contextOf(authz), agreementId);
    return null;
  }

  @Endpoint({
    method: "GET",
    path: "sponsor-instalments",
    summary: "What is to be invoiced to sponsors by its day, or what is invoiced",
    tags: TAGS,
    access: READ,
    request: { params: ClubParamsSchema, query: SponsorInstalmentQuerySchema },
    response: SponsorInstalmentPageSchema,
  })
  @RequiresEntitlement("sponsors")
  instalments(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: SponsorInstalmentQuery,
  ): Promise<SponsorInstalmentPage> {
    return this.sponsors.instalments(contextOf(authz), query);
  }

  @Endpoint({
    method: "PATCH",
    path: "sponsor-instalments/:instalmentId",
    summary: "Say that an instalment is invoiced, by hand, or take that back",
    tags: TAGS,
    access: { permission: "club.fees.manage", resource: "club" },
    request: { params: SponsorInstalmentParamsSchema, body: HandleSponsorInstalmentSchema },
    response: z.null(),
    status: 204,
  })
  @RequiresEntitlement("sponsors")
  async handleInstalment(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof SponsorInstalmentParamsSchema>,
    @Body() body: HandleSponsorInstalmentInput,
  ): Promise<null> {
    await this.sponsors.handleInstalment(contextOf(authz), params.instalmentId, body.handled);
    return null;
  }
}
