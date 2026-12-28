// SPDX-License-Identifier: AGPL-3.0-only
// What somebody without an account reaches about filming (P4.1): the other
// club's answer by a link, the page behind the sign's QR code, and asking for
// a film to be taken away. No film and no name is ever here.

import {
  type AnswerPublicFilmAgreementInput,
  AnswerPublicFilmAgreementSchema,
  type CreateFilmRemovalInput,
  CreateFilmRemovalSchema,
  FilmKeyParamsSchema,
  type FilmRemovalReceipt,
  FilmRemovalReceiptSchema,
  type PublicFilmAgreement,
  PublicFilmAgreementSchema,
  type PublicFilmInfo,
  PublicFilmInfoSchema,
  PublicSiteParamsSchema,
} from "@laganda/shared";
import { Body, Controller, Param } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import { FilmsService, type KeyRow } from "./films.service.ts";

const TAGS = ["films"];
const PAGE_LIMIT = { max: 60, timeWindowMs: 60_000 };
const WRITE_LIMIT = { max: 10, timeWindowMs: 60 * 60_000 };

const toPublic = (row: KeyRow & { open: boolean }): PublicFilmAgreement => ({
  ...{ club: row.club, team: row.team, opponent: row.opponent, timeZone: row.timeZone },
  ...{ keepDays: row.keepDays, answer: row.answer, open: row.open },
  startsAt: row.startsAt.toISOString(),
});

@Controller()
export class PublicFilmsController {
  private readonly films: FilmsService;

  constructor(films: FilmsService) {
    this.films = films;
  }

  @Endpoint({
    method: "GET",
    path: "public/film-agreements/:key",
    summary: "The question about filming a match, by the link the other club got",
    tags: TAGS,
    access: { public: true },
    request: { params: FilmKeyParamsSchema },
    response: PublicFilmAgreementSchema,
    rateLimit: PAGE_LIMIT,
  })
  async agreement(@Param() params: { key: string }): Promise<PublicFilmAgreement> {
    return toPublic(await this.films.agreementByKey(params.key));
  }

  @Endpoint({
    method: "POST",
    path: "public/film-agreements/:key",
    summary: "Answer yes or no, with a name and a role, until the match has ended",
    tags: TAGS,
    access: { public: true },
    request: { params: FilmKeyParamsSchema, body: AnswerPublicFilmAgreementSchema },
    response: PublicFilmAgreementSchema,
    rateLimit: WRITE_LIMIT,
  })
  async answer(
    @Param() params: { key: string },
    @Body() body: AnswerPublicFilmAgreementInput,
  ): Promise<PublicFilmAgreement> {
    await this.films.answerByKey(params.key, body);
    return toPublic(await this.films.agreementByKey(params.key));
  }

  @Endpoint({
    method: "GET",
    path: "public/clubs/:slug/filming",
    summary: "How the club films for its teams' own learning (the sign's QR code)",
    tags: TAGS,
    access: { public: true },
    request: { params: PublicSiteParamsSchema },
    response: PublicFilmInfoSchema,
    rateLimit: PAGE_LIMIT,
  })
  async info(@Param() params: { slug: string }): Promise<PublicFilmInfo> {
    const { club, keepDays, contactEmail } = await this.films.info(params.slug);
    return { club, slug: params.slug, keepDays, contactEmail };
  }

  @Endpoint({
    method: "POST",
    path: "public/film-removals",
    summary: "Ask a club to take a film away, without an account",
    tags: TAGS,
    access: { public: true },
    request: { body: CreateFilmRemovalSchema },
    response: FilmRemovalReceiptSchema,
    status: 201,
    rateLimit: WRITE_LIMIT,
    challenge: true,
  })
  async removal(@Body() body: CreateFilmRemovalInput): Promise<FilmRemovalReceipt> {
    const id = await this.films.requestRemoval(body);
    return { reference: id.slice(-8).toUpperCase() };
  }
}
