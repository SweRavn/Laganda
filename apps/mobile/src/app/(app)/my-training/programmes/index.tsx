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
  const { personId: me } = useSession();
  const found = useProgrammes(personId);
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
    text: [
      ...(unsent || (item && item.sessions !== null)
        ? [
            t("trainingProgrammes.sessionCount", {
              count: unsent?.content.sessions.length ?? item?.sessions ?? 0,
            }),
          ]
        : []),
      ...(item?.canOpen ? [lastDone(item.lastDoneAt)] : []),
    ].join(" · "),
    state: !unsent
      ? null
      : unsent.conflict || unsent.refused
        ? t("trainingProgrammes.app.needsYou")
        : t("trainingProgrammes.app.waiting"),
  }));
  const canManage = found.data?.canManage ?? true;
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
              {row.text ? <Muted>{row.text}</Muted> : null}
              {row.state ? <Muted testID="programme-row-state">{row.state}</Muted> : null}
            </Row>
          ))}
        </Section>
      )}
    </Screen>
  );
}
