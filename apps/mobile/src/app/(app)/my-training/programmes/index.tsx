// SPDX-License-Identifier: AGPL-3.0-only
// "Träningsprogram" (P3.38 part A, ADR 0100): one's own, or a child's. From
// the cache at once, with what was written here and is not sent yet. A
// guardian of somebody who decides for themselves (from 13) sees that there
// is one, "Eget program", and nothing else.
import { isUuid } from "@laganda/shared";
import { router, useLocalSearchParams } from "expo-router";
import { useTranslations } from "use-intl";

import {
  useProgrammeOwner,
  useProgrammes,
  useUnsentProgrammes,
} from "../../../../api/training-programmes.ts";
import { DataAge } from "../../../../components/data-age.tsx";
import { ErrorView } from "../../../../components/error-view.tsx";
import { FriendOffers, useFromFriend } from "../../../../components/friend-programmes.tsx";
import { Offers, useFrom } from "../../../../components/given-programmes.tsx";
import { useProtectScreen } from "../../../../components/protect-screen.ts";
import {
  Body,
  Button,
  EmptyState,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../../components/ui.tsx";
import { useFormatter } from "../../../../i18n/use-formatter.ts";
import { useSession } from "../../../../state/session.tsx";

export default function ProgrammesScreen() {
  const t = useTranslations();
  const format = useFormatter();
  const params = useLocalSearchParams<{ personId?: string }>();
  const chosen = isUuid(params.personId ?? "") ? params.personId! : null;
  const personId = useProgrammeOwner(chosen);
  const { personId: me, viewingAs } = useSession();
  const from = useFrom();
  const fromFriend = useFromFriend();
  const found = useProgrammes(personId);
  useProtectScreen(
    found.data?.items.some((i) => i.given?.author?.protected) === true,
    `programmes-${personId}`,
  );
  const waiting = useUnsentProgrammes().filter((p) => p.personId === personId);
  if (!found.data && waiting.length === 0) {
    if (found.isError)
      return (
        <Screen>
          <ErrorView error={found.error} onRetry={() => void found.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  const items = found.data?.items ?? [];
  const canManage = found.data?.canManage ?? true;
  const underReview = found.data?.underReview ?? 0;
  const ward = viewingAs || personId === me ? null : personId;
  // A guardian who writes for a child: under 13 there are no friends.
  const friends = personId === me || !canManage;
  const lastDone = (at: string | null) =>
    at
      ? t("trainingProgrammes.lastDone", {
          date: format.dateTime(new Date(at), { dateStyle: "medium" }),
        })
      : t("trainingProgrammes.notDone");
  const rows = [
    ...waiting
      .filter((p) => !items.some((i) => i.id === p.id))
      .map((p) => ({ key: p.key, item: null, unsent: p })),
    ...items.map((item) => ({
      key: item.id,
      item,
      unsent: waiting.find((p) => p.id === item.id) ?? null,
    })),
  ].map(({ key, item, unsent }) => ({
    key,
    open: item?.canOpen ?? true,
    title: unsent?.content.title ?? item?.title ?? t("trainingProgrammes.own"),
    from: item?.given ? from(item.given) : item?.fromFriend ? fromFriend(item.fromFriend) : null,
    newer: (item?.given ?? item?.fromFriend)?.newer === true,
    text: [
      ...(unsent || (item && item.sessions !== null)
        ? [
            t("trainingProgrammes.sessionCount", {
              count: unsent?.content.sessions.length ?? item?.sessions ?? 0,
            }),
          ]
        : []),
      // When it was done is not a guardian's to know from 13.
      ...(item?.canOpen && canManage ? [lastDone(item.lastDoneAt)] : []),
    ].join(" · "),
    state: !unsent
      ? null
      : unsent.conflict || unsent.refused
        ? t("trainingProgrammes.app.needsYou")
        : t("trainingProgrammes.app.waiting"),
  }));
  return (
    <Screen
      testID="programmes-screen"
      refreshing={found.isRefetching}
      onRefresh={() => void found.refetch()}
    >
      <DataAge updatedAt={found.dataUpdatedAt} />
      <Muted>
        {t(
          personId === me
            ? "trainingProgrammes.app.intro"
            : canManage
              ? "trainingProgrammes.introGuardians"
              : "trainingProgrammes.introLimited",
        )}
      </Muted>
      <Offers personId={ward} state="new" />
      <FriendOffers personId={ward} state="new" enabled={friends} />
      {underReview > 0 ? (
        <Muted testID="programmes-under-review">
          {t("givenProgrammes.mine.underReview", { count: underReview })}
        </Muted>
      ) : null}
      {canManage ? (
        <Button
          label={t("trainingProgrammes.new")}
          onPress={() =>
            router.push(
              `/my-training/programmes/new${personId === me ? "" : `?personId=${personId}`}`,
            )
          }
          testID="programme-new"
        />
      ) : null}
      {rows.length === 0 ? (
        <EmptyState title={t("trainingProgrammes.empty")} />
      ) : (
        <Section>
          {rows.map((row, i) => (
            <Row
              key={row.key}
              last={i === rows.length - 1}
              {...(row.open
                ? { onPress: () => router.push(`/my-training/programmes/${row.key}`) }
                : {})}
              testID="programme-row"
            >
              <Body style={{ fontWeight: "600" }}>{row.title}</Body>
              {row.from ? <Muted testID="programme-row-from">{row.from}</Muted> : null}
              {row.text ? <Muted>{row.text}</Muted> : null}
              {row.newer ? (
                <Muted testID="programme-row-newer">{t("givenProgrammes.newer.title")}</Muted>
              ) : null}
              {row.state ? <Muted testID="programme-row-state">{row.state}</Muted> : null}
            </Row>
          ))}
        </Section>
      )}
      <Offers personId={ward} state="put_aside" />
      <FriendOffers personId={ward} state="put_aside" enabled={friends} />
    </Screen>
  );
}
