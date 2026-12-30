// SPDX-License-Identifier: AGPL-3.0-only
// A team's matches from the federation's system (P3.43 part A, ADR 0105): for
// those who plan the team's activities. The calendar's address comes in with
// the first request and is in no answer.

import {
  type ClubMatchCalendarPage,
  ClubMatchCalendarPageSchema,
  ClubParamsSchema,
  type ConnectMatchCalendarInput,
  ConnectMatchCalendarSchema,
  type DecideMatchEntryInput,
  DecideMatchEntrySchema,
  DisconnectMatchCalendarQuerySchema,
  GroupParamsSchema,
  type MatchCalendar,
  type MatchCalendarList,
  MatchCalendarListSchema,
  MatchCalendarParamsSchema,
  type MatchCalendarPreview,
  MatchCalendarPreviewSchema,
  MatchCalendarSchema,
  MatchEntryParamsSchema,
  PageQuerySchema,
  type PreviewMatchCalendarInput,
  PreviewMatchCalendarSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Param, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  holdsIn,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";
import { MatchCalendarsService } from "./match-calendars.service.ts";

const TAGS = ["match-calendars"];
/** Each of these may fetch from outside (docs/security.md, "Rate limits"). */
const FETCH_LIMIT = { max: 15, timeWindowMs: 60_000 };
const ACCESS = { permission: "group.activities.manage", resource: "group" } as const;
const PATH = "groups/:groupId/match-calendars";

@Controller()
export class MatchCalendarsController {
  private readonly calendars: MatchCalendarsService;

  constructor(calendars: MatchCalendarsService) {
    this.calendars = calendars;
  }

  @Endpoint({
    method: "GET",
    path: PATH,
    summary: "The team's calendar links, with their coming matches and what waits for a leader",
    tags: TAGS,
    access: ACCESS,
    request: { params: GroupParamsSchema },
    response: MatchCalendarListSchema,
  })
  list(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof GroupParamsSchema>,
  ): Promise<MatchCalendarList> {
    const { clubId } = resourceOf(authz, "group");
    return this.calendars.list(tenantContext(authz, clubId), params.groupId);
  }

  @Endpoint({
    method: "POST",
    path: `${PATH}/preview`,
    summary: "The matches a calendar holds, and what would become of each (nothing is stored)",
    tags: TAGS,
    access: ACCESS,
    rateLimit: FETCH_LIMIT,
    request: { params: GroupParamsSchema, body: PreviewMatchCalendarSchema },
    response: MatchCalendarPreviewSchema,
    status: 200,
  })
  preview(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof GroupParamsSchema>,
    @Body() body: PreviewMatchCalendarInput,
  ): Promise<MatchCalendarPreview> {
    const { clubId } = resourceOf(authz, "group");
    return this.calendars.preview(tenantContext(authz, clubId), params.groupId, body);
  }

  @Endpoint({
    method: "POST",
    path: PATH,
    summary: "Take in the matches of a previewed calendar and follow it",
    tags: TAGS,
    access: ACCESS,
    rateLimit: FETCH_LIMIT,
    request: { params: GroupParamsSchema, body: ConnectMatchCalendarSchema },
    response: MatchCalendarSchema,
    status: 201,
  })
  connect(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof GroupParamsSchema>,
    @Body() body: ConnectMatchCalendarInput,
  ): Promise<MatchCalendar> {
    const { clubId } = resourceOf(authz, "group");
    return this.calendars.connect(tenantContext(authz, clubId), params.groupId, body, {
      holds: holdsIn(authz, clubId),
    });
  }

  @Endpoint({
    method: "POST",
    path: `${PATH}/:calendarId/check`,
    summary: "Read the calendar now (at most every five minutes)",
    tags: TAGS,
    access: ACCESS,
    rateLimit: FETCH_LIMIT,
    request: { params: MatchCalendarParamsSchema },
    response: MatchCalendarSchema,
    status: 200,
  })
  check(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof MatchCalendarParamsSchema>,
  ): Promise<MatchCalendar> {
    const { clubId } = resourceOf(authz, "group");
    return this.calendars.checkNow(tenantContext(authz, clubId), params);
  }

  @Endpoint({
    method: "POST",
    path: `${PATH}/:calendarId/entries/:entryId/decision`,
    summary: "Take in, link, leave out, keep or cancel one match",
    tags: TAGS,
    access: ACCESS,
    request: { params: MatchEntryParamsSchema, body: DecideMatchEntrySchema },
    response: MatchCalendarSchema,
    status: 200,
  })
  decide(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof MatchEntryParamsSchema>,
    @Body() body: DecideMatchEntryInput,
  ): Promise<MatchCalendar> {
    const { clubId } = resourceOf(authz, "group");
    return this.calendars.decide(tenantContext(authz, clubId), params, body, {
      holds: holdsIn(authz, clubId),
    });
  }

  @Endpoint({
    method: "DELETE",
    path: `${PATH}/:calendarId`,
    summary: "Take the link away; its coming matches stay as the team's own, or go",
    tags: TAGS,
    access: ACCESS,
    request: { params: MatchCalendarParamsSchema, query: DisconnectMatchCalendarQuerySchema },
    response: z.null(),
    status: 204,
  })
  async disconnect(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof MatchCalendarParamsSchema>,
    @Query() query: z.infer<typeof DisconnectMatchCalendarQuerySchema>,
  ): Promise<null> {
    const { clubId } = resourceOf(authz, "group");
    await this.calendars.disconnect(tenantContext(authz, clubId), params, query.matches);
    return null;
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/match-calendars",
    summary: "The club's teams that follow a calendar, and whether it can be read",
    tags: TAGS,
    access: { permission: "club.activities.read", resource: "club" },
    request: { params: ClubParamsSchema, query: PageQuerySchema },
    response: ClubMatchCalendarPageSchema,
  })
  clubList(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof ClubParamsSchema>,
    @Query() query: z.infer<typeof PageQuerySchema>,
  ): Promise<ClubMatchCalendarPage> {
    return this.calendars.clubList(tenantContext(authz, params.clubId), query);
  }
}
