// SPDX-License-Identifier: AGPL-3.0-only
// Films for the team's own learning (P4.1 part A). With FEATURE_FILM off every
// path answers 404. Who may do what is in the policies ("filming"); names go
// through the presenters, and those who "ska inte filmas" are never told apart.

import { getCountryPack, isSupportedCountry } from "@laganda/country-packs";
import { type Locale, negotiateLocale } from "@laganda/i18n";
import {
  type AnswerFilmQuestionInput,
  AnswerFilmQuestionSchema,
  type AskFilmAgreementInput,
  AskFilmAgreementSchema,
  type CloseFilmRequestInput,
  CloseFilmRequestSchema,
  type ClubFilmSettings,
  ClubFilmSettingsSchema,
  ClubParamsSchema,
  type CreateFilmInput,
  type CreateFilmResult,
  CreateFilmResultSchema,
  CreateFilmSchema,
  FilmActivityParamsSchema,
  type FilmAgreement,
  FilmAgreementSchema,
  type FilmList,
  FilmListSchema,
  type FilmObjectionList,
  FilmObjectionListSchema,
  type FilmOpponentList,
  FilmOpponentListSchema,
  type FilmOpponentQuery,
  FilmOpponentQuerySchema,
  FilmParamsSchema,
  type FilmQuestionList,
  FilmQuestionListSchema,
  FilmQuestionParamsSchema,
  type FilmRequestKind,
  type FilmRequestList,
  FilmRequestListSchema,
  FilmRequestParamsSchema,
  type FilmWatch,
  FilmWatchSchema,
  type GroupFilmSettings,
  GroupFilmSettingsSchema,
  GroupParamsSchema,
  type KeepFilmInput,
  type KeepFilmLongerInput,
  KeepFilmLongerSchema,
  KeepFilmSchema,
  type PageQuery,
  PageQuerySchema,
  PersonParamsSchema,
  type PutFilmObjectionInput,
  PutFilmObjectionSchema,
  type ReportFilmInput,
  ReportFilmSchema,
  type UpdateClubFilmSettingsInput,
  UpdateClubFilmSettingsSchema,
  type UpdateGroupFilmSettingsInput,
  UpdateGroupFilmSettingsSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Headers, Param, Query } from "@nestjs/common";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  type FilmingResource,
  leadsFilming,
  looksAtReportedFilm,
  mayFilmThere,
  PersonPresenter,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";
import { RequiresEntitlement } from "../entitlements/index.ts";
import { PeopleService } from "../people/index.ts";
import { PrivacyAssessmentsService } from "../privacy/index.ts";
import { type AgreementView, type FilmCaller, FilmsService } from "./films.service.ts";
import { type RefusingName, refusingNames } from "./presenters/refusing.presenter.ts";

const TAGS = ["films"];
const NONE = { params: FilmParamsSchema } as const;
/** Each asking may start an upload in the storage. */
const SEND_LIMIT = { max: 120, timeWindowMs: 60 * 60_000 };
const SEARCH_LIMIT = { max: 60, timeWindowMs: 60_000 };

const contextOf = (authz: RequestAuthorization, kind: "club" | "group" | "filming") =>
  tenantContext(authz, resourceOf(authz, kind).clubId);

const callerOf = (authz: RequestAuthorization, filming: FilmingResource): FilmCaller => ({
  personId: authz.actor.personId,
  leads: leadsFilming(authz.actor, filming),
  tookPart: !authz.actor.onBehalfOf && filming.tookPart,
  mayFilm: mayFilmThere(authz.actor, filming),
  officer: looksAtReportedFilm(authz.actor, filming),
});

const toAgreement = (
  { row, answeredBy }: AgreementView,
  link: string | null,
  agreed: boolean,
): FilmAgreement => {
  // A yes that does not hold (somebody of theirs "ska inte filmas") is no yes
  // yet: the asking club is told nothing more.
  const state = row.answer === "no" ? "no" : row.answer === "yes" && agreed ? "yes" : "asked";
  return {
    state,
    askedTeam: row.team,
    answeredBy: state === "asked" ? null : answeredBy,
    answeredAt: state === "asked" ? null : (row.answeredAt?.toISOString() ?? null),
    link,
  };
};

const adviceOf = (country: string, locale: Locale) => {
  const { film } = getCountryPack(isSupportedCountry(country) ? country : "SE");
  return {
    learningAge: film.learningAge,
    text: film.advice[locale],
    source: film.source,
  };
};

@Controller()
export class FilmsController {
  private readonly films: FilmsService;
  private readonly people: PeopleService;
  private readonly presenter: PersonPresenter;
  private readonly assessments: PrivacyAssessmentsService;

  constructor(
    films: FilmsService,
    people: PeopleService,
    presenter: PersonPresenter,
    assessments: PrivacyAssessmentsService,
  ) {
    this.films = films;
    this.people = people;
    this.presenter = presenter;
    this.assessments = assessments;
  }

  // --- The club ---------------------------------------------------------------------------

  private async clubView(
    authz: RequestAuthorization,
    language: string | undefined,
  ): Promise<ClubFilmSettings> {
    const context = contextOf(authz, "club");
    const row = await this.films.clubSettings(context);
    const assessment = (await this.assessments.list(context)).find(
      (s) => s.function === "film_learning",
    );
    return {
      learningOn: row.settings.learningOn === true,
      whoMayFilm: row.settings.whoMayFilm,
      keepDays: row.settings.keepDays,
      assessed: assessment?.cleared ?? false,
      hours: row.hours,
      infoUrl: row.infoUrl,
      advice: adviceOf(row.country, negotiateLocale(language)),
    };
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/film-settings",
    summary: "Film for the teams' own learning in the club: on or off, who may film, how long",
    tags: TAGS,
    access: { permission: "club.film.configure", resource: "club" },
    request: { params: ClubParamsSchema },
    response: ClubFilmSettingsSchema,
  })
  @RequiresEntitlement("streaming")
  clubSettings(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Headers("accept-language") language: string | undefined,
  ): Promise<ClubFilmSettings> {
    return this.clubView(authz, language);
  }

  @Endpoint({
    method: "PUT",
    path: "clubs/:clubId/film-settings",
    summary: "Change it; the first time on asks for an assessment, or the reason to go on without",
    tags: TAGS,
    access: { permission: "club.film.configure", resource: "club" },
    request: { params: ClubParamsSchema, body: UpdateClubFilmSettingsSchema },
    response: ClubFilmSettingsSchema,
  })
  @RequiresEntitlement("streaming")
  async updateClubSettings(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Headers("accept-language") language: string | undefined,
    @Body() body: UpdateClubFilmSettingsInput,
  ): Promise<ClubFilmSettings> {
    await this.films.updateClubSettings(contextOf(authz, "club"), body);
    return this.clubView(authz, language);
  }

  /** The managers see requests from outside; reports are for those who handle safeguarding. */
  private kinds(authz: RequestAuthorization): FilmRequestKind[] {
    const { clubId } = resourceOf(authz, "club");
    return [
      ...(authz.actor.holds("club.settings.update", clubId) ? (["removal"] as const) : []),
      ...(authz.actor.holds("club.safeguarding.handle", clubId)
        ? (["removal", "report"] as const)
        : []),
    ];
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/film-requests",
    summary: "Who wants a film taken away, and what was decided, the newest first",
    tags: TAGS,
    access: { permission: "club.film_requests.handle", resource: "club" },
    request: { params: ClubParamsSchema, query: PageQuerySchema },
    response: FilmRequestListSchema,
  })
  async requests(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: PageQuery,
  ): Promise<FilmRequestList> {
    const page = await this.films.requests(contextOf(authz, "club"), this.kinds(authz), {
      cursor: query.cursor ?? null,
      limit: query.limit,
    });
    return {
      items: page.items.map((r) => ({
        ...{ id: r.id, kind: r.kind, about: r.about, contact: r.contact },
        ...{ activityId: r.activityId, filmId: r.filmId, outcome: r.outcome },
        createdAt: r.createdAt.toISOString(),
        closedAt: r.closedAt?.toISOString() ?? null,
      })),
      nextCursor: page.nextCursor,
    };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/film-requests/:requestId/close",
    summary: "Close a request with what was decided; what they wrote is deleted",
    tags: TAGS,
    access: { permission: "club.film_requests.handle", resource: "club" },
    request: { params: FilmRequestParamsSchema, body: CloseFilmRequestSchema },
    response: z.null(),
    status: 204,
  })
  async close(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof FilmRequestParamsSchema>,
    @Body() body: CloseFilmRequestInput,
  ): Promise<null> {
    await this.films.closeRequest(
      contextOf(authz, "club"),
      this.kinds(authz),
      params.requestId,
      body.outcome,
    );
    return null;
  }

  // --- The group --------------------------------------------------------------------------

  private async groupView(
    authz: RequestAuthorization,
    language: string | undefined,
  ): Promise<GroupFilmSettings> {
    const group = resourceOf(authz, "group");
    const context = contextOf(authz, "group");
    const row = await this.films.groupSettings(context, group.groupId);
    return {
      clubOn: row.club?.learningOn === true,
      learningOn: row.own?.learningOn ?? null,
      choiceAbove: row.chain.some((c) => !c.own && c.learningOn !== null),
      whoMayFilm: row.own?.whoMayFilm ?? null,
      keepDays: row.own?.keepDays ?? null,
      underAgeReason: row.underAgeReason,
      underAge: row.underAge,
      applied: row.applied,
      furthest: row.club?.whoMayFilm ?? "everyone",
      chosen:
        row.chosen.length === 0
          ? []
          : await this.presenter.present(
              authz,
              group.clubId,
              await this.people.summaries(context, row.chosen),
              { group },
            ),
      advice: adviceOf(row.country, negotiateLocale(language)),
    };
  }

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/film-settings",
    summary: "Film for the team's own learning in the group, and what applies from above",
    tags: TAGS,
    access: { permission: "group.film.configure", resource: "group" },
    request: { params: GroupParamsSchema },
    response: GroupFilmSettingsSchema,
  })
  @RequiresEntitlement("streaming")
  groupSettings(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Headers("accept-language") language: string | undefined,
  ): Promise<GroupFilmSettings> {
    return this.groupView(authz, language);
  }

  @Endpoint({
    method: "PUT",
    path: "groups/:groupId/film-settings",
    summary: "Turn it on or off, choose who may film and for how long films are kept",
    tags: TAGS,
    access: { permission: "group.film.configure", resource: "group" },
    request: { params: GroupParamsSchema, body: UpdateGroupFilmSettingsSchema },
    response: GroupFilmSettingsSchema,
  })
  @RequiresEntitlement("streaming")
  async updateGroupSettings(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Headers("accept-language") language: string | undefined,
    @Body() body: UpdateGroupFilmSettingsInput,
  ): Promise<GroupFilmSettings> {
    const { groupId } = resourceOf(authz, "group");
    await this.films.updateGroupSettings(contextOf(authz, "group"), groupId, body);
    return this.groupView(authz, language);
  }

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/film-agreements",
    summary: "Other teams that want to film their match against the group",
    tags: TAGS,
    access: { permission: "group.film.configure", resource: "group" },
    request: { params: GroupParamsSchema },
    response: FilmQuestionListSchema,
  })
  async questions(@CurrentAuthorization() authz: RequestAuthorization): Promise<FilmQuestionList> {
    const group = resourceOf(authz, "group");
    const context = contextOf(authz, "group");
    const { questions, refusing } = await this.films.questions(context, group.groupId);
    const names =
      questions.length === 0
        ? new Map<string, RefusingName>()
        : await refusingNames(this.presenter, authz, group.clubId, [group], refusing, (ids) =>
            this.people.summaries(context, ids),
          );
    return {
      items: questions.map((q) => ({
        ...{ id: q.id, club: q.club, team: q.team, timeZone: q.timeZone },
        ...{ keepDays: q.keepDays, answer: q.answer, startsAt: q.startsAt.toISOString() },
        refusing: refusing.map((id) => names.get(id)!),
      })),
    };
  }

  @Endpoint({
    method: "PUT",
    path: "groups/:groupId/film-agreements/:agreementId",
    summary: "Answer another team for ourselves and our players: yes or no",
    tags: TAGS,
    access: { permission: "group.film.configure", resource: "group" },
    request: { params: FilmQuestionParamsSchema, body: AnswerFilmQuestionSchema },
    response: z.null(),
    status: 204,
  })
  async answer(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof FilmQuestionParamsSchema>,
    @Body() body: AnswerFilmQuestionInput,
  ): Promise<null> {
    const { groupId } = resourceOf(authz, "group");
    await this.films.answer(contextOf(authz, "group"), groupId, params.agreementId, body.answer);
    return null;
  }

  // --- "Ska inte filmas" ------------------------------------------------------------------

  private callerFor(authz: RequestAuthorization, personId: string): "self" | "guardian" {
    if (authz.actor.onBehalfOf) throw new DomainError("not_allowed");
    if (authz.actor.isSelf(personId)) return "self";
    if (authz.actor.isFullGuardianOf(personId)) return "guardian";
    throw new DomainError("not_found");
  }

  private async objectionList(
    authz: RequestAuthorization,
    personId: string,
  ): Promise<FilmObjectionList> {
    const items = await this.films.objections(
      authz.context,
      personId,
      this.callerFor(authz, personId),
    );
    return {
      items: items.map(({ clubId, clubName, objected, canChange }) => ({
        ...{ clubId, clubName, objected, canChange },
      })),
    };
  }

  @Endpoint({
    method: "GET",
    path: "me/film-objections/:personId",
    summary: "The clubs that film where I, or my child, am, and whether we have said no",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: PersonParamsSchema },
    response: FilmObjectionListSchema,
  })
  objections(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof PersonParamsSchema>,
  ): Promise<FilmObjectionList> {
    this.films.requireService();
    return this.objectionList(authz, params.personId);
  }

  @Endpoint({
    method: "PUT",
    path: "me/film-objections/:personId",
    summary: "Say no to being filmed in a club, or take it back; nobody is told",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: PersonParamsSchema, body: PutFilmObjectionSchema },
    response: FilmObjectionListSchema,
  })
  async putObjection(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof PersonParamsSchema>,
    @Body() body: PutFilmObjectionInput,
  ): Promise<FilmObjectionList> {
    this.films.requireService();
    const caller = this.callerFor(authz, params.personId);
    await this.films.putObjection(authz.context, params.personId, caller, body);
    return this.objectionList(authz, params.personId);
  }

  // --- An activity's films ----------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "activities/:activityId/films",
    summary: "The films of a training or a match, and whether it can be filmed now",
    tags: TAGS,
    access: { permission: "activity.films.read", resource: "filming" },
    request: { params: FilmActivityParamsSchema },
    response: FilmListSchema,
  })
  async list(@CurrentAuthorization() authz: RequestAuthorization): Promise<FilmList> {
    const filming = resourceOf(authz, "filming");
    const context = contextOf(authz, "filming");
    const { clubId, facts, standing } = filming;
    const view = await this.films.list(context, filming, callerOf(authz, filming));
    const makers = [...new Set(view.films.flatMap((f) => f.row.madeBy ?? []))];
    const shown = new Map(
      makers.length === 0
        ? []
        : (
            await this.presenter.present(
              authz,
              clubId,
              await this.people.summaries(context, makers),
            )
          ).map((p) => [p.id, p]),
    );
    const refusing = [
      ...new Set([
        ...(view.check?.refusing ?? []),
        ...view.films.flatMap((f) => f.look?.refusing ?? []),
      ]),
    ];
    const names = await refusingNames(
      this.presenter,
      authz,
      clubId,
      filming.groups,
      refusing,
      (ids) => this.people.summaries(context, ids),
    );
    return {
      ...{ on: view.on, canFilm: view.canFilm, windowOpen: view.windowOpen },
      kind: facts.kind === "match" ? "match" : "training",
      keepDays: view.keepDays,
      check: view.check
        ? {
            missing: view.check.missing,
            refusing: view.check.refusing.map((id) => names.get(id)!),
            learningAge: filming.learningAge,
          }
        : null,
      agreement: view.agreement
        ? toAgreement(view.agreement, null, standing.opponentAgreed === true)
        : null,
      items: view.films.map((f) => ({
        ...{ id: f.row.id, mine: f.mine, state: f.state, seconds: f.row.seconds },
        madeBy: (f.row.madeBy && shown.get(f.row.madeBy)) || null,
        createdAt: f.row.createdAt.toISOString(),
        hasSound: f.row.hasSound,
        keepUntil: f.row.keepUntil,
        ...{ stillUrl: f.stillUrl, canWatch: f.canWatch, canTakeDown: f.canTakeDown },
        look: f.look && { ...f.look, refusing: f.look.refusing.map((id) => names.get(id)!) },
      })),
    };
  }

  @Endpoint({
    method: "POST",
    path: "activities/:activityId/films",
    summary: "Send a film in parts, or go on with one: the parts missing, each with its address",
    tags: TAGS,
    access: { permission: "group.film.make", resource: "filming" },
    request: { params: FilmActivityParamsSchema, body: CreateFilmSchema },
    response: CreateFilmResultSchema,
    rateLimit: SEND_LIMIT,
  })
  @RequiresEntitlement("streaming")
  create(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: CreateFilmInput,
  ): Promise<CreateFilmResult> {
    const { activityId } = resourceOf(authz, "filming");
    return this.films.create(contextOf(authz, "filming"), activityId, body);
  }

  @Endpoint({
    method: "PUT",
    path: "activities/:activityId/film-agreement",
    summary: "Ask the other club whether the match may be filmed: its team, or a link to send",
    tags: TAGS,
    access: { permission: "activity.film_agreement.ask", resource: "filming" },
    request: { params: FilmActivityParamsSchema, body: AskFilmAgreementSchema },
    response: FilmAgreementSchema,
  })
  @RequiresEntitlement("streaming")
  async ask(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: AskFilmAgreementInput,
  ): Promise<FilmAgreement> {
    const filming = resourceOf(authz, "filming");
    const { agreement, link } = await this.films.ask(contextOf(authz, "filming"), filming, body);
    return toAgreement(agreement, link, false);
  }

  @Endpoint({
    method: "GET",
    path: "activities/:activityId/film-opponents",
    summary: "Teams of other clubs in the service, by the start of the club's name",
    tags: TAGS,
    access: { permission: "activity.film_agreement.ask", resource: "filming" },
    request: { params: FilmActivityParamsSchema, query: FilmOpponentQuerySchema },
    response: FilmOpponentListSchema,
    rateLimit: SEARCH_LIMIT,
  })
  async opponents(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: FilmOpponentQuery,
  ): Promise<FilmOpponentList> {
    return { items: await this.films.opponents(contextOf(authz, "filming"), query.q) };
  }

  // --- One film ---------------------------------------------------------------------------

  @Endpoint({
    method: "POST",
    path: "films/:filmId/complete",
    summary: "Every part is sent: the film is looked at before anybody else can see it",
    tags: TAGS,
    access: { permission: "film.send", resource: "filming" },
    request: NONE,
    response: z.null(),
    status: 204,
  })
  async complete(@CurrentAuthorization() authz: RequestAuthorization): Promise<null> {
    const { film } = resourceOf(authz, "filming");
    await this.films.complete(contextOf(authz, "filming"), film!.id);
    return null;
  }

  @Endpoint({
    method: "GET",
    path: "films/:filmId/watch",
    summary: "An address to the film for five minutes, for one who may see it now",
    tags: TAGS,
    access: { permission: "film.watch", resource: "filming" },
    request: NONE,
    response: FilmWatchSchema,
  })
  @RequiresEntitlement("streaming")
  watch(@CurrentAuthorization() authz: RequestAuthorization): Promise<FilmWatch> {
    const filming = resourceOf(authz, "filming");
    const context = contextOf(authz, "filming");
    return this.films.watch(context, filming, filming.film!.id, callerOf(authz, filming));
  }

  @Endpoint({
    method: "POST",
    path: "films/:filmId/take-down",
    summary: "Take the film away: gone at once, deleted within a day",
    tags: TAGS,
    access: { permission: "film.take_down", resource: "filming" },
    request: NONE,
    response: z.null(),
    status: 204,
  })
  async takeDown(@CurrentAuthorization() authz: RequestAuthorization): Promise<null> {
    await this.films.takeDown(contextOf(authz, "filming"), resourceOf(authz, "filming").film!.id);
    return null;
  }

  @Endpoint({
    method: "POST",
    path: "films/:filmId/keep",
    summary: "I have looked: nobody the film waits for is in the picture",
    tags: TAGS,
    access: { permission: "film.keep", resource: "filming" },
    request: { params: FilmParamsSchema, body: KeepFilmSchema },
    response: z.null(),
    status: 204,
  })
  async keep(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: KeepFilmInput,
  ): Promise<null> {
    const filming = resourceOf(authz, "filming");
    await this.films.keep(contextOf(authz, "filming"), filming, filming.film!.id, body);
    return null;
  }

  @Endpoint({
    method: "PUT",
    path: "films/:filmId/keep-until",
    summary: "Keep one film longer than the others, until a day",
    tags: TAGS,
    access: { permission: "film.keep", resource: "filming" },
    request: { params: FilmParamsSchema, body: KeepFilmLongerSchema },
    response: z.null(),
    status: 204,
  })
  async keepLonger(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: KeepFilmLongerInput,
  ): Promise<null> {
    const filming = resourceOf(authz, "filming");
    await this.films.keepLonger(contextOf(authz, "filming"), filming, filming.film!.id, body);
    return null;
  }

  @Endpoint({
    method: "POST",
    path: "films/:filmId/report",
    summary: "Report a film to those who handle safeguarding in the club",
    tags: TAGS,
    access: { permission: "film.watch", resource: "filming" },
    request: { params: FilmParamsSchema, body: ReportFilmSchema },
    response: z.null(),
    status: 204,
    rateLimit: { max: 10, timeWindowMs: 60 * 60_000 },
  })
  async report(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: ReportFilmInput,
  ): Promise<null> {
    const filming = resourceOf(authz, "filming");
    await this.films.report(contextOf(authz, "filming"), filming, filming.film!.id, body);
    return null;
  }
}
