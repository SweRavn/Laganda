// SPDX-License-Identifier: AGPL-3.0-only
// The page behind a link about moving a match (P3.42 part D, M5): for a leader
// without an account. A link that is wrong, replaced, stopped or over answers
// 404, and nothing tells which. Never who has answered, or what other teams did.

import {
  type AnswerPublicMatchMoveInput,
  AnswerPublicMatchMoveSchema,
  MatchMoveKeyParamsSchema,
  type PublicMatchMove,
  PublicMatchMoveSchema,
} from "@laganda/shared";
import { Body, Controller, Param } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import { MatchMovesService } from "./match-moves.service.ts";
import { leaderOf } from "./presenters/leader.presenter.ts";

const TAGS = ["match-moves"];
const PAGE_LIMIT = { max: 60, timeWindowMs: 60_000 };
const WRITE_LIMIT = { max: 10, timeWindowMs: 60 * 60_000 };
const time = (value: string) => new Date(value).toISOString();

@Controller()
export class PublicMatchMovesController {
  private readonly moves: MatchMovesService;

  constructor(moves: MatchMovesService) {
    this.moves = moves;
  }

  @Endpoint({
    method: "GET",
    path: "public/match-moves/:key",
    summary: "The request about moving a match, by the link the leader sent",
    tags: TAGS,
    access: { public: true },
    request: { params: MatchMoveKeyParamsSchema },
    response: PublicMatchMoveSchema,
    rateLimit: PAGE_LIMIT,
  })
  async read(@Param() params: { key: string }): Promise<PublicMatchMove> {
    const { row, words } = await this.moves.byKey(params.key);
    return {
      ...{ club: row.club, team: row.team ?? row.club, opponent: row.opponent },
      from: { startsAt: time(row.fromStartsAt), endsAt: time(row.fromEndsAt) },
      ...{ timeZone: row.timeZone, expiresAt: time(row.expiresAt), reason: row.reason, words },
      askedBy: leaderOf(row.leader, row.club),
      times: row.times.map((t) => ({
        ...{ id: t.id, startsAt: time(t.startsAt), endsAt: time(t.endsAt), can: t.can },
      })),
      answered: row.answeredAt !== null,
    };
  }

  @Endpoint({
    method: "POST",
    path: "public/match-moves/:key",
    summary: "Answer for the team, with a name and a role; the leader who asked confirms it",
    tags: TAGS,
    access: { public: true },
    request: { params: MatchMoveKeyParamsSchema, body: AnswerPublicMatchMoveSchema },
    response: PublicMatchMoveSchema,
    status: 200,
    rateLimit: WRITE_LIMIT,
  })
  async answer(
    @Param() params: { key: string },
    @Body() body: AnswerPublicMatchMoveInput,
  ): Promise<PublicMatchMove> {
    await this.moves.answerByKey(params.key, body);
    return this.read(params);
  }
}
