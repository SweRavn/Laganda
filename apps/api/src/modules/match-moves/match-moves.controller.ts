// SPDX-License-Identifier: AGPL-3.0-only
// Moving a match between clubs (P3.42 part D, ADR 0104): asking, for those who
// may plan the activity, and answering, for those who plan the asked team's.
// Another club's leader is a name or "a leader of the team", and never more.

import {
  ActivityParamsSchema,
  type AnswerMatchMoveInput,
  AnswerMatchMoveSchema,
  type AskedMatchMove,
  type AskedMatchMoveList,
  AskedMatchMoveListSchema,
  AskedMatchMoveParamsSchema,
  type AskedMatchMoveQuery,
  AskedMatchMoveQuerySchema,
  AskedMatchMoveSchema,
  type AskMatchMoveInput,
  AskMatchMoveSchema,
  type ChangeMatchMoveWordsInput,
  ChangeMatchMoveWordsSchema,
  type CheckMatchMoveTimesInput,
  CheckMatchMoveTimesSchema,
  type ChooseMatchMoveTimeInput,
  ChooseMatchMoveTimeSchema,
  type ConfirmMatchMoveAnswerInput,
  ConfirmMatchMoveAnswerSchema,
  GroupParamsSchema,
  type InTheWay,
  type MatchMoveOpponentList,
  MatchMoveOpponentListSchema,
  type MatchMoveOpponentQuery,
  MatchMoveOpponentQuerySchema,
  MatchMoveParamsSchema,
  type MatchMoveStatus,
  MatchMoveStatusSchema,
  type MatchMoveTeam,
  MatchMoveTeamParamsSchema,
  type MatchMoveTimesCheck,
  MatchMoveTimesCheckSchema,
  type PersonSummary,
  z,
} from "@laganda/shared";
import { Body, Controller, Param, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  holdsIn,
  PersonPresenter,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";
import { PeopleService } from "../people/index.ts";
import type { AskedRow } from "./match-moves.repository.ts";
import { MatchMovesService, type StatusView, type TeamView } from "./match-moves.service.ts";
import { leaderOf } from "./presenters/leader.presenter.ts";

const TAGS = ["match-moves"];
const ASKING = { permission: "activity.manage", resource: "activity" } as const;
const ANSWERING = { permission: "group.activities.manage", resource: "group" } as const;
const MOVE = "activities/:activityId/moves/:moveId";
const ASKED = "groups/:groupId/match-moves";
/** docs/security.md, "Rate limits". */
const SEARCH_LIMIT = { max: 60, timeWindowMs: 60_000 };
const ASK_LIMIT = { max: 20, timeWindowMs: 60 * 60_000 };
const LINK_LIMIT = { max: 30, timeWindowMs: 60 * 60_000 };

type ActivityParams = z.infer<typeof ActivityParamsSchema>;
type MoveParams = z.infer<typeof MatchMoveParamsSchema>;
type TeamParams = z.infer<typeof MatchMoveTeamParamsSchema>;
type AskedParams = z.infer<typeof AskedMatchMoveParamsSchema>;

const contextOf = (authz: RequestAuthorization, kind: "activity" | "group") =>
  tenantContext(authz, resourceOf(authz, kind).clubId);
const span = (t: { startsAt: Date; endsAt: Date }) => ({
  startsAt: t.startsAt.toISOString(),
  endsAt: t.endsAt.toISOString(),
});
const time = (value: string) => new Date(value).toISOString();
const timeOrNull = (value: string | null) => value && time(value);

type Overlapping = NonNullable<StatusView["move"]>["times"][number]["inTheWay"][number];
const inTheWay = (a: Overlapping): InTheWay => ({
  ...{ activityId: a.id, title: a.title, kind: a.kind, allDay: a.allDay },
  ...span(a),
});

const toTeam = (team: TeamView, link: string | null): MatchMoveTeam => ({
  id: team.row.id,
  kind: team.row.otherGroupId ? "team" : "link",
  ...{ club: team.club, name: team.name, gone: team.gone, removed: team.row.removed },
  answeredAt: team.row.answeredAt?.toISOString() ?? null,
  answeredBy: team.linkAnswer ?? withoutRole(leaderOf(team.leader, team.club ?? "")),
  ...{ counts: team.counts, answers: team.row.answers, link },
});
const withoutRole = (leader: { name: string } | null) => leader && { ...leader, role: null };

const toAsked = (row: AskedRow) => ({
  ...{ id: row.askId, state: row.state, club: row.club, team: row.team ?? row.club },
  ...{ opponent: row.opponent, timeZone: row.timeZone },
  from: { startsAt: time(row.fromStartsAt), endsAt: time(row.fromEndsAt) },
  ...{ askedAt: time(row.askedAt), expiresAt: time(row.expiresAt) },
  answeredAt: timeOrNull(row.answeredAt),
  ...{ chosenTimeId: row.chosenTimeId, outcome: row.outcome },
  times: row.times.map((t) => ({
    ...{ id: t.id, can: t.can },
    ...{ startsAt: time(t.startsAt), endsAt: time(t.endsAt) },
  })),
});

@Controller()
export class MatchMovesController {
  private readonly moves: MatchMovesService;
  private readonly people: PeopleService;
  private readonly presenter: PersonPresenter;

  constructor(moves: MatchMovesService, people: PeopleService, presenter: PersonPresenter) {
    this.moves = moves;
    this.people = people;
    this.presenter = presenter;
  }

  /** One of the caller's own club, or null. */
  private async person(
    authz: RequestAuthorization,
    clubId: string,
    personId: string | null,
  ): Promise<PersonSummary | null> {
    if (!personId) return null;
    const rows = await this.people.summaries(tenantContext(authz, clubId), [personId]);
    return (await this.presenter.present(authz, clubId, rows))[0] ?? null;
  }

  private async toStatus(
    authz: RequestAuthorization,
    { move, ...view }: StatusView,
  ): Promise<MatchMoveStatus> {
    const { clubId } = resourceOf(authz, "activity");
    return {
      canAsk: view.obstacle === null,
      obstacle: view.obstacle,
      applyIn: view.applyIn,
      move: move && {
        ...{ id: move.row.id, state: move.state, from: span(move.row.from) },
        ...{ timeZone: view.timeZone, reason: move.row.reason, words: move.words },
        askedBy: await this.person(authz, clubId, move.row.askedById),
        askedAt: move.row.askedAt.toISOString(),
        expiresAt: move.row.expiresAt.toISOString(),
        times: move.times.map((t) => ({
          ...{ id: t.id, ...span(t), agreed: t.agreed, inTheWay: t.inTheWay.map(inTheWay) },
        })),
        teams: move.teams.map((t) => toTeam(t, view.links.get(t.row.id) ?? null)),
        chosenTimeId: move.row.chosenTimeId,
      },
      ...(view.placeBooking === undefined ? {} : { placeBooking: view.placeBooking }),
    };
  }

  // --- Asking ------------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "activities/:activityId/move",
    summary: "Whether other teams can be asked about another time, and the request there is",
    tags: TAGS,
    access: ASKING,
    request: { params: ActivityParamsSchema },
    response: MatchMoveStatusSchema,
  })
  async status(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: ActivityParams,
  ): Promise<MatchMoveStatus> {
    return this.toStatus(
      authz,
      await this.moves.status(contextOf(authz, "activity"), params.activityId),
    );
  }

  @Endpoint({
    method: "POST",
    path: "activities/:activityId/move/check",
    summary: "What is in the way in the team's own calendar at these times (nothing is stored)",
    tags: TAGS,
    access: ASKING,
    rateLimit: SEARCH_LIMIT,
    request: { params: ActivityParamsSchema, body: CheckMatchMoveTimesSchema },
    response: MatchMoveTimesCheckSchema,
    status: 200,
  })
  async check(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: ActivityParams,
    @Body() body: CheckMatchMoveTimesInput,
  ): Promise<MatchMoveTimesCheck> {
    const { timeZone, items } = await this.moves.checkTimes(
      contextOf(authz, "activity"),
      params.activityId,
      body,
    );
    return {
      timeZone,
      items: items.map((t) => ({ ...span(t), inTheWay: t.inTheWay.map(inTheWay) })),
    };
  }

  @Endpoint({
    method: "GET",
    path: "activities/:activityId/move-teams",
    summary: "Teams of other clubs to ask, by the start of the club's name",
    tags: TAGS,
    access: ASKING,
    rateLimit: SEARCH_LIMIT,
    request: { params: ActivityParamsSchema, query: MatchMoveOpponentQuerySchema },
    response: MatchMoveOpponentListSchema,
  })
  async opponents(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: MatchMoveOpponentQuery,
  ): Promise<MatchMoveOpponentList> {
    return { items: await this.moves.opponents(contextOf(authz, "activity"), query.q) };
  }

  @Endpoint({
    method: "POST",
    path: "activities/:activityId/move",
    summary: "Ask the other teams about another time; links are shown in this answer only",
    tags: TAGS,
    access: ASKING,
    rateLimit: ASK_LIMIT,
    request: { params: ActivityParamsSchema, body: AskMatchMoveSchema },
    response: MatchMoveStatusSchema,
    status: 201,
  })
  async ask(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: ActivityParams,
    @Body() body: AskMatchMoveInput,
  ): Promise<MatchMoveStatus> {
    return this.toStatus(
      authz,
      await this.moves.ask(contextOf(authz, "activity"), params.activityId, body),
    );
  }

  @Endpoint({
    method: "PUT",
    path: `${MOVE}/words`,
    summary: "Change the leader's own words, or take them away, while the request is open",
    tags: TAGS,
    access: ASKING,
    request: { params: MatchMoveParamsSchema, body: ChangeMatchMoveWordsSchema },
    response: MatchMoveStatusSchema,
  })
  async words(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: MoveParams,
    @Body() body: ChangeMatchMoveWordsInput,
  ): Promise<MatchMoveStatus> {
    return this.toStatus(
      authz,
      await this.moves.changeWords(contextOf(authz, "activity"), params, body),
    );
  }

  @Endpoint({
    method: "POST",
    path: `${MOVE}/withdraw`,
    summary: "Take the request back: links end, and the asked teams are told",
    tags: TAGS,
    access: ASKING,
    request: { params: MatchMoveParamsSchema },
    response: MatchMoveStatusSchema,
    status: 200,
  })
  async withdraw(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: MoveParams,
  ): Promise<MatchMoveStatus> {
    return this.toStatus(authz, await this.moves.withdraw(contextOf(authz, "activity"), params));
  }

  @Endpoint({
    method: "POST",
    path: `${MOVE}/teams/:askId/confirm`,
    summary: "The right person answered by the link: the answer counts",
    tags: TAGS,
    access: ASKING,
    request: { params: MatchMoveTeamParamsSchema, body: ConfirmMatchMoveAnswerSchema },
    response: MatchMoveStatusSchema,
    status: 200,
  })
  async confirm(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: TeamParams,
    @Body() body: ConfirmMatchMoveAnswerInput,
  ): Promise<MatchMoveStatus> {
    return this.toStatus(
      authz,
      await this.moves.confirmAnswer(contextOf(authz, "activity"), params, body.answeredAt),
    );
  }

  @Endpoint({
    method: "POST",
    path: `${MOVE}/teams/:askId/link`,
    summary: "Another link for the team, shown in this answer only; the old one ends",
    tags: TAGS,
    access: ASKING,
    rateLimit: LINK_LIMIT,
    request: { params: MatchMoveTeamParamsSchema },
    response: MatchMoveStatusSchema,
    status: 200,
  })
  async replaceLink(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: TeamParams,
  ): Promise<MatchMoveStatus> {
    return this.toStatus(authz, await this.moves.replaceLink(contextOf(authz, "activity"), params));
  }

  @Endpoint({
    method: "DELETE",
    path: `${MOVE}/teams/:askId`,
    summary: "Ask this team no more: its link ends",
    tags: TAGS,
    access: ASKING,
    request: { params: MatchMoveTeamParamsSchema },
    response: MatchMoveStatusSchema,
  })
  async removeTeam(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: TeamParams,
  ): Promise<MatchMoveStatus> {
    return this.toStatus(authz, await this.moves.removeTeam(contextOf(authz, "activity"), params));
  }

  @Endpoint({
    method: "POST",
    path: `${MOVE}/choose`,
    summary: "Choose a time that every team can: the match moves, or the move is applied for",
    tags: TAGS,
    access: ASKING,
    request: { params: MatchMoveParamsSchema, body: ChooseMatchMoveTimeSchema },
    response: MatchMoveStatusSchema,
    status: 200,
  })
  async choose(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: MoveParams,
    @Body() body: ChooseMatchMoveTimeInput,
  ): Promise<MatchMoveStatus> {
    const context = contextOf(authz, "activity");
    return this.toStatus(
      authz,
      await this.moves.choose(context, params, body.timeId, {
        holds: holdsIn(authz, context.clubId),
      }),
    );
  }

  // --- Being asked -------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: ASKED,
    summary: "What other clubs ask the team about moving matches, the newest first",
    tags: TAGS,
    access: ANSWERING,
    request: { params: GroupParamsSchema, query: AskedMatchMoveQuerySchema },
    response: AskedMatchMoveListSchema,
  })
  async asked(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof GroupParamsSchema>,
    @Query() page: AskedMatchMoveQuery,
  ): Promise<AskedMatchMoveList> {
    const rows = await this.moves.askedPage(contextOf(authz, "group"), params.groupId, {
      ...{ cursor: page.cursor, limit: page.limit + 1 },
    });
    const items = rows.slice(0, page.limit).map(toAsked);
    return { items, nextCursor: rows.length > page.limit ? items.at(-1)!.id : null };
  }

  @Endpoint({
    method: "GET",
    path: `${ASKED}/:askId`,
    summary: "One of them, with the reason and what is in the way in the team's own calendar",
    tags: TAGS,
    access: ANSWERING,
    request: { params: AskedMatchMoveParamsSchema },
    response: AskedMatchMoveSchema,
  })
  async askedOne(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: AskedParams,
  ): Promise<AskedMatchMove> {
    const context = contextOf(authz, "group");
    const { row, words, candidates, ...view } = await this.moves.asked(
      context,
      params.groupId,
      params.askId,
    );
    const asked = toAsked(row);
    return {
      ...asked,
      ...{ reason: row.reason, words, askedBy: leaderOf(row.leader, row.club) },
      otherTeams: row.otherTeams,
      times: asked.times.map((t) => ({
        ...t,
        inTheWay: (view.inTheWay.get(t.id) ?? []).map(inTheWay),
      })),
      answeredBy: await this.person(authz, context.clubId, row.answeredById),
      ...{ calendar: row.calendar, activityId: row.activityId },
      candidates: candidates.map((a) => ({ ...inTheWay(a), opponent: a.opponent })),
    };
  }

  @Endpoint({
    method: "PUT",
    path: `${ASKED}/:askId/answer`,
    summary: "Answer for the team, for every time, and point out the match in its own calendar",
    tags: TAGS,
    access: ANSWERING,
    request: { params: AskedMatchMoveParamsSchema, body: AnswerMatchMoveSchema },
    response: AskedMatchMoveSchema,
  })
  async answer(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: AskedParams,
    @Body() body: AnswerMatchMoveInput,
  ): Promise<AskedMatchMove> {
    await this.moves.answer(contextOf(authz, "group"), params.groupId, params.askId, body);
    return this.askedOne(authz, params);
  }
}
