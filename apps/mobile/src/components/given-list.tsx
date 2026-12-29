// SPDX-License-Identifier: AGPL-3.0-only
// What leaders have given a team, or what one leader has given single persons
// in it (P3.38 part B, ADR 0100). It never says who has not added a programme
// or that somebody has put one aside. Never on the phone
// (api/given-programmes.ts).
import { personLabel } from "@laganda/shared";
import { router } from "expo-router";
import { useTranslations } from "use-intl";

import { type GivenTo, useGivenList } from "../api/given-programmes.ts";
import { useGroup, useMyPermissions } from "../api/queries.ts";
import NotFound from "../app/+not-found.tsx";
import { useFormatter } from "../i18n/use-formatter.ts";
import { ErrorView } from "./error-view.tsx";
import { useOnline } from "./form.tsx";
import { Added } from "./given-programmes.tsx";
import { useProtectScreen } from "./protect-screen.ts";
import { useIdParam } from "./route-id.ts";
import {
  Body,
  Button,
  EmptyState,
  LinkButton,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "./ui.tsx";

/** What whoever writes for one person should know before they do. */
export function OnePersonRules() {
  const t = useTranslations("givenProgrammes.leader");
  return (
    <>
      <Body>{t("oneIntro")}</Body>
      <Body style={{ fontWeight: "600" }}>{t("noDiagnosis")}</Body>
      <Muted>{t("notRecord")}</Muted>
      <Muted>{t("unanswered")}</Muted>
      <Muted>{t("howLong")}</Muted>
    </>
  );
}

export function GivenListScreen({ to }: { to: GivenTo }) {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <GivenList groupId={groupId} to={to} />;
}

function GivenList({ groupId, to }: { groupId: string; to: GivenTo }) {
  const t = useTranslations();
  const g = useTranslations("givenProgrammes");
  const format = useFormatter();
  const online = useOnline();
  const list = useGivenList(groupId, to);
  const clubId = useGroup(groupId).data?.clubId ?? "";
  const writesForOne = (useMyPermissions(clubId).data?.groups ?? []).some(
    (x) => x.groupId === groupId && x.permissions.includes("group.person_programmes.write"),
  );
  const items = list.data?.pages.flatMap((page) => page.items) ?? [];
  const canGive = list.data?.pages[0]?.canGive;
  useProtectScreen(
    items.some((i) => i.author?.protected || i.person?.protected),
    `given-list-${to}-${groupId}`,
  );
  // One may have been taken back since: without coverage there is nothing to show.
  if (!online)
    return (
      <Screen testID="given-list-offline">
        <Muted>{t("givenProgrammesApp.leaderOnline")}</Muted>
      </Screen>
    );
  if (canGive === undefined)
    return list.isError ? (
      <Screen>
        <ErrorView error={list.error} onRetry={() => void list.refetch()} />
      </Screen>
    ) : (
      <Loading label={t("common.loading")} />
    );
  const day = (at: string) => format.dateTime(new Date(at), { dateStyle: "medium" });
  return (
    <Screen
      testID={`given-list-${to}`}
      refreshing={list.isRefetching}
      onRefresh={() => void list.refetch()}
    >
      {to === "person" ? (
        <OnePersonRules />
      ) : (
        <>
          {canGive ? <Body>{g("leader.groupIntro")}</Body> : null}
          <Muted>{g("leader.groupCount")}</Muted>
        </>
      )}
      {canGive ? (
        <Button
          label={g(to === "team" ? "leader.newGroup" : "leader.newOne")}
          onPress={() =>
            router.push(`/${to === "team" ? "group" : "person"}-programmes/${groupId}/new`)
          }
          testID="given-new"
        />
      ) : to === "person" ? (
        <Muted testID="given-club-off">{g("leader.clubOff")}</Muted>
      ) : null}
      {to === "team" && writesForOne ? (
        <LinkButton
          label={g("leader.toOne")}
          onPress={() => router.push(`/person-programmes/${groupId}`)}
          testID="given-to-one"
        />
      ) : null}
      {items.length > 0 ? (
        <Section>
          {items.map((item, i) => (
            <Row
              key={item.id}
              last={i === items.length - 1}
              onPress={() => router.push(`/my-training/given/${item.id}`)}
              testID="given-row"
            >
              <Body style={{ fontWeight: "600" }}>{item.title}</Body>
              {item.person ? (
                <Muted>{g("leader.forName", { name: personLabel(item.person) })}</Muted>
              ) : null}
              <Muted>
                {[
                  t("trainingProgrammes.sessionCount", { count: item.sessions }),
                  ...(to === "team" && item.author
                    ? [g("author", { name: personLabel(item.author) })]
                    : []),
                  g("givenOn", { date: day(item.givenAt) }),
                  ...(item.changedAt ? [g("changedOn", { date: day(item.changedAt) })] : []),
                ].join(" · ")}
              </Muted>
              <Added item={item} />
            </Row>
          ))}
        </Section>
      ) : canGive || to === "team" ? (
        <EmptyState title={g("leader.none")} />
      ) : null}
      {list.hasNextPage ? (
        <Button
          kind="secondary"
          label={g("more")}
          busy={list.isFetchingNextPage}
          onPress={() => void list.fetchNextPage()}
          testID="given-more"
        />
      ) : null}
    </Screen>
  );
}
