// SPDX-License-Identifier: AGPL-3.0-only
// What is new in the product (P3.49, ADR 0112): the list for the icon beside
// the bell, and that its reader has seen it. Both are about the logged-in
// person's own account, also when they act for a child.

import type { ActorContext } from "@laganda/db";
import { DEFAULT_LOCALE, localeOf, negotiateLocale } from "@laganda/i18n";
import {
  type NewsList,
  NewsListSchema,
  type NewsSeenInput,
  NewsSeenSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Req } from "@nestjs/common";
import type { FastifyRequest } from "fastify";

import { Endpoint } from "../../platform/http/endpoint.ts";
import { AccountsService } from "../accounts/index.ts";
import { CurrentAuthorization, type RequestAuthorization } from "../authorization/index.ts";
import { NewsService } from "./news.service.ts";

/** The logged-in person themselves, whoever they act for. */
const own = (authz: RequestAuthorization, request: FastifyRequest): ActorContext => ({
  actorKind: "person",
  personId: authz.principal.personId,
  requestId: request.id,
});

@Controller()
export class NewsController {
  private readonly news: NewsService;
  private readonly accounts: AccountsService;

  constructor(news: NewsService, accounts: AccountsService) {
    this.news = news;
    this.accounts = accounts;
  }

  @Endpoint({
    method: "GET",
    path: "news",
    summary: "What is new in the product: the newest ten that concern me (Accept-Language)",
    tags: ["news"],
    access: { authenticated: true },
    response: NewsListSchema,
  })
  async list(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Req() request: FastifyRequest,
  ): Promise<NewsList> {
    const account = await this.accounts.ownNews(own(authz, request));
    // The language of the page or screen that shows them; the account's for a caller that names none.
    const asked = request.headers["accept-language"];
    const locale = asked ? negotiateLocale(asked) : (localeOf(account?.locale) ?? DEFAULT_LOCALE);
    return { items: this.news.list(authz.actor, locale, account), locale };
  }

  @Endpoint({
    method: "POST",
    path: "me/news/seen",
    summary: "I have seen the news up to this number (a lower number changes nothing)",
    tags: ["news"],
    access: { authenticated: true },
    request: { body: NewsSeenSchema },
    response: z.null(),
    status: 204,
  })
  async seen(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: NewsSeenInput,
    @Req() request: FastifyRequest,
  ): Promise<null> {
    // Nobody has seen a news that does not exist yet.
    await this.accounts.markNewsSeen(own(authz, request), Math.min(body.upTo, this.news.latest()));
    return null;
  }
}
