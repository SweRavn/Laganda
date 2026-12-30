// SPDX-License-Identifier: AGPL-3.0-only
// The conversation in a plan (P3.41 part B, ADR 0103 decision 7), for those
// who read the plan: newest first. A leader sees it from the day they began to
// lead the team. Nobody is added to it and nobody leaves it.
import { isUuid } from "@laganda/shared";
import { personLabel } from "@laganda/ui";
import { BackLink, LinkButton } from "@laganda/ui/links";

import {
  BeforeWriting,
  developmentLabels,
  planHref,
  PlanReaders,
} from "../../../../../components/development.tsx";
import {
  ConversationClosed,
  conversationHref,
  MessageRow,
  WriteMessage,
} from "../../../../../components/development-conversation.tsx";
import { DevelopmentConversationLive } from "../../../../../components/development-conversation-live.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import {
  getDevelopmentConversation,
  getDevelopmentPlan,
  requireSession,
} from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ planId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await developmentLabels()).t("developmentConversation.open") };
}

export default async function ConversationPage({ params, searchParams }: Props) {
  const [{ planId }, query, { t, date, told }, session] = await Promise.all([
    params,
    searchParams,
    developmentLabels(),
    requireSession(),
  ]);
  const cursor = typeof query.cursor === "string" && isUuid(query.cursor) ? query.cursor : null;
  const [plan, talk] = await Promise.all([
    getDevelopmentPlan(planId),
    getDevelopmentConversation(planId, cursor),
  ]);
  const done = told(query.told);
  const newest = talk.items[0]?.id ?? null;
  return (
    <div className="max-w-3xl space-y-6" data-testid="development-conversation">
      <div className="space-y-3">
        <BackLink href={planHref(planId)}>
          {t("developmentPlans.titleOf", { name: personLabel(plan.person) })}
        </BackLink>
        <PageHeading helpTopic="development.plan">{t("developmentConversation.open")}</PageHeading>
        <p className="text-sm text-muted">{t("developmentConversation.who")}</p>
        <PlanReaders plan={plan} />
      </div>
      {done ? <Notice>{done}</Notice> : null}
      <FormError code={query.error} />
      <ConversationClosed closed={talk.closed} />
      {talk.canWrite ? (
        <>
          <BeforeWriting plan={plan} talk />
          <WriteMessage plan={plan} />
        </>
      ) : null}
      {talk.readsFrom ? (
        <p className="text-sm text-muted" data-testid="conversation-from">
          {t("developmentConversation.from", { date: date(talk.readsFrom) })}
        </p>
      ) : null}
      {talk.items.length > 0 ? (
        <ul className="space-y-4" data-testid="messages">
          {talk.items.map((m) => (
            <MessageRow key={m.id} plan={plan} message={m} canWrite={talk.canWrite} />
          ))}
        </ul>
      ) : cursor ? null : (
        <p className="text-muted">{t("developmentConversation.none")}</p>
      )}
      {cursor || talk.nextCursor ? (
        <nav className="flex flex-wrap gap-3">
          {cursor ? (
            <LinkButton href={conversationHref(planId)}>
              {t("developmentPlans.followups.latest")}
            </LinkButton>
          ) : null}
          {talk.nextCursor ? (
            <LinkButton
              href={`${conversationHref(planId)}?cursor=${talk.nextCursor}`}
              data-testid="messages-older"
            >
              {t("developmentPlans.followups.older")}
            </LinkButton>
          ) : null}
        </nav>
      ) : null}
      {session.record.viewingAs ? null : (
        <DevelopmentConversationLive
          planId={planId}
          csrf={session.record.csrf}
          unread={cursor === null && talk.unread > 0 ? newest : null}
        />
      )}
    </div>
  );
}
