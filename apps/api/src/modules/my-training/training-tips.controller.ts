// SPDX-License-Identifier: AGPL-3.0-only
// Tips from a team's leaders (P3.25 part D): sent to the team or to some of
// it, and shown in "Min träning". Every address answers 404 while
// FEATURE_MY_TRAINING is off.
import {
  GroupParamsSchema,
  GroupTipParamsSchema,
  type MyTrainingTip,
  type MyTrainingTipDetail,
  MyTrainingTipDetailSchema,
  type MyTrainingTips,
  MyTrainingTipsSchema,
  type PageQuery,
  PageQuerySchema,
  type PersonSummary,
  type SendTrainingTipInput,
  SendTrainingTipSchema,
  TipParamsSchema,
  type TrainingSubjectQuery,
  TrainingSubjectQuerySchema,
  TrainingTipCreatedSchema,
  type TrainingTipPage,
  TrainingTipPageSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Param, Query } from "@nestjs/common";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  CurrentAuthorization,
  PersonPresenter,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "../authorization/index.ts";
import { PeopleService } from "../people/index.ts";
import { TrainingNames } from "./training-names.ts";
import { TrainingTipsService } from "./training-tips.service.ts";
import type { MyTipRow } from "./workout-sharing.repository.ts";

const TAGS = ["my-training"];

const toMine = (
  { authorId, ...tip }: MyTipRow,
  nameOf: (clubId: string, personId: string) => PersonSummary | null,
): MyTrainingTip => ({ ...tip, author: nameOf(tip.clubId, authorId) });

@Controller()
export class TrainingTipsController {
  private readonly service: TrainingTipsService;
  private readonly names: TrainingNames;

  constructor(tips: TrainingTipsService, people: PeopleService, presenter: PersonPresenter) {
    this.service = tips;
    this.names = new TrainingNames(people, presenter);
  }

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/training-tips",
    summary: "The tips sent to the team I lead, and how many did each (from five people)",
    tags: TAGS,
    access: { permission: "group.training_tips.send", resource: "group" },
    request: { params: GroupParamsSchema, query: PageQuerySchema },
    response: TrainingTipPageSchema,
  })
  async list(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: PageQuery,
  ): Promise<TrainingTipPage> {
    const group = resourceOf(authz, "group");
    const page = await this.tips.list(tenantContext(authz, group.clubId), group.groupId, query);
    const people = await this.names.inClub(
      authz,
      group.clubId,
      page.items.flatMap((t) => [t.authorId, ...t.personIds]),
      group,
    );
    return {
      ...page,
      items: page.items.map(({ authorId, personIds, createdAt, ...tip }) => ({
        ...tip,
        author: people.get(authorId) ?? null,
        people: personIds.flatMap((id) => people.get(id) ?? []),
        createdAt: createdAt.toISOString(),
      })),
    };
  }

  @Endpoint({
    method: "POST",
    path: "groups/:groupId/training-tips",
    summary: "Send a tip to the team or to some of it, by hand or from the training library",
    tags: TAGS,
    access: { permission: "group.training_tips.send", resource: "group" },
    request: { params: GroupParamsSchema, body: SendTrainingTipSchema },
    response: TrainingTipCreatedSchema,
    status: 201,
  })
  async send(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: SendTrainingTipInput,
  ): Promise<{ id: string }> {
    const group = resourceOf(authz, "group");
    return { id: await this.tips.send(tenantContext(authz, group.clubId), group.groupId, body) };
  }

  @Endpoint({
    method: "DELETE",
    path: "groups/:groupId/training-tips/:tipId",
    summary: "Take a tip back",
    tags: TAGS,
    access: { permission: "group.training_tips.send", resource: "group" },
    request: { params: GroupTipParamsSchema },
    response: z.null(),
    status: 204,
  })
  async remove(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof GroupTipParamsSchema>,
  ): Promise<null> {
    const group = resourceOf(authz, "group");
    await this.tips.remove(tenantContext(authz, group.clubId), group.groupId, params.tipId);
    return null;
  }

  @Endpoint({
    method: "GET",
    path: "me/training/tips",
    summary: "Tips from the leaders of my (or my child's) teams",
    tags: TAGS,
    access: { authenticated: true },
    request: { query: TrainingSubjectQuerySchema },
    response: MyTrainingTipsSchema,
  })
  async mine(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: TrainingSubjectQuery,
  ): Promise<MyTrainingTips> {
    const { personId, items } = await this.tips.mine(authz.context, query.personId);
    const nameOf = await this.names.inClubs(
      authz,
      items.map((t) => ({ clubId: t.clubId, personIds: [t.authorId] })),
    );
    return { personId, items: items.map((t) => toMine(t, nameOf)) };
  }

  @Endpoint({
    method: "GET",
    path: "me/training/tips/:tipId",
    summary: "One tip, with what was taken from the training library",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: TipParamsSchema, query: TrainingSubjectQuerySchema },
    response: MyTrainingTipDetailSchema,
  })
  async one(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof TipParamsSchema>,
    @Query() query: TrainingSubjectQuery,
  ): Promise<MyTrainingTipDetail> {
    const { tip, version } = await this.tips.one(authz.context, params.tipId, query.personId);
    const nameOf = await this.names.inClubs(authz, [
      { clubId: tip.clubId, personIds: [tip.authorId] },
    ]);
    return { ...toMine(tip, nameOf), version };
  }

  @Endpoint({
    method: "POST",
    path: "me/training/tips/:tipId/dismiss",
    summary: "Not now: take a tip off my (or my child's) list; no leader is told",
    tags: TAGS,
    access: { authenticated: true },
    request: { params: TipParamsSchema, query: TrainingSubjectQuerySchema },
    response: z.null(),
    status: 204,
  })
  async dismiss(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: z.infer<typeof TipParamsSchema>,
    @Query() query: TrainingSubjectQuery,
  ): Promise<null> {
    await this.tips.dismiss(authz.context, params.tipId, query.personId);
    return null;
  }

  /** The service while the tool is on; else its addresses do not exist. */
  private get tips(): TrainingTipsService {
    if (!this.service.switchedOn) throw new DomainError("not_found");
    return this.service;
  }
}
