// SPDX-License-Identifier: AGPL-3.0-only
// One programme that a leader gave (P3.38 part B, ADR 0100), for everybody who
// opens it: whom it is for, a child's guardians, and the leaders. One that is
// taken back, reported or for somebody else is not found, and nothing says
// which. Never on the phone (api/given-programmes.ts): whoever adds it has a
// copy that is.
import { personLabel } from "@laganda/shared";
import { router, useLocalSearchParams } from "expo-router";
import { Alert } from "react-native";
import { useTranslations } from "use-intl";

import { useGivenProgramme, useTakeBack } from "../../../../api/given-programmes.ts";
import { ErrorView } from "../../../../components/error-view.tsx";
import { FormError, formErrorsOf, useOnline } from "../../../../components/form.tsx";
import {
  AboutGiven,
  Added,
  GivenAnswers,
  ReportGiven,
  useFrom,
} from "../../../../components/given-programmes.tsx";
import { Markdown } from "../../../../components/markdown.tsx";
import { ProgrammeSessions } from "../../../../components/programme-sessions.tsx";
import { useProtectScreen } from "../../../../components/protect-screen.ts";
import { useIdParam } from "../../../../components/route-id.ts";
import { Body, Button, Heading, Loading, Muted, Screen } from "../../../../components/ui.tsx";
import NotFound from "../../../+not-found.tsx";

export default function GivenProgrammeScreen() {
  const id = useIdParam("givenProgrammeId");
  if (!id) return <NotFound />;
  return <Given id={id} />;
}

function Given({ id }: { id: string }) {
  const t = useTranslations("givenProgrammes");
  const app = useTranslations("givenProgrammesApp");
  const common = useTranslations("common");
  const mobile = useTranslations("mobile");
  const online = useOnline();
  const from = useFrom();
  const { done } = useLocalSearchParams<{ done?: string }>();
  const found = useGivenProgramme(id);
  const takeBack = useTakeBack();
  const { data, offer, fresh } = found;
  useProtectScreen(data?.person?.protected === true, `given-${id}`);
  if (data === null) return <NotFound />;
  const forMe = (data?.people.length ?? 0) > 0;
  // It may have been taken back since: a leader reads it while there is an answer.
  if (!data || (!online && !forMe)) {
    if (online && !found.isError && !offer) return <Loading label={common("loading")} />;
    return (
      <Screen testID="given-waiting">
        {offer ? (
          <>
            <Heading>{offer.title}</Heading>
            <Muted>{from(offer)}</Muted>
            <AboutGiven origin={offer} givenAt={offer.givenAt} changedAt={offer.changedAt} />
          </>
        ) : null}
        {!online ? (
          <Muted testID="given-offline">{app(offer ? "onlineOnly" : "leaderOnline")}</Muted>
        ) : found.isError ? (
          <ErrorView error={found.error} onRetry={() => void found.refetch()} />
        ) : (
          <Muted>{common("loading")}</Muted>
        )}
      </Screen>
    );
  }
  const { content, toOne, person, canChange, canTakeBack } = data;
  const ask = () =>
    Alert.alert(t("leader.takeBack"), t("leader.takeBackText"), [
      { text: mobile("cancelAction"), style: "cancel" },
      {
        text: t("leader.takeBack"),
        style: "destructive",
        onPress: () => takeBack.mutate(id, { onSuccess: () => router.back() }),
      },
    ]);
  return (
    <Screen
      testID="given-screen"
      refreshing={found.isRefetching}
      onRefresh={() => void found.refetch()}
    >
      {done === "given" || done === "changed" ? (
        <Body style={{ fontWeight: "600" }} testID="given-done">
          {t(`leader.${done}`)}
        </Body>
      ) : null}
      <Heading>{content.title}</Heading>
      {data.canReport ? <Muted>{from(data)}</Muted> : null}
      <AboutGiven origin={data} givenAt={data.givenAt} changedAt={data.changedAt} />
      {person ? (
        <Muted testID="given-person">{t("leader.forName", { name: personLabel(person) })}</Muted>
      ) : toOne ? null : (
        <Muted>{t("toGroup", { group: data.groupName })}</Muted>
      )}
      <Added item={data} />
      <GivenAnswers programme={data} />
      {content.text ? <Markdown source={content.text} testID="programme-text" /> : null}
      <ProgrammeSessions content={content} media={data.media} fresh={fresh} />
      {canChange ? (
        <Button
          kind="secondary"
          label={t("leader.change")}
          onPress={() => router.push(`/given-programme-edit/${id}`)}
          testID="given-change"
        />
      ) : null}
      {canTakeBack ? (
        <>
          <Button
            kind="danger"
            label={t("leader.takeBack")}
            disabled={!online}
            busy={takeBack.isPending}
            onPress={ask}
            testID="given-take-back"
          />
          <FormError errors={formErrorsOf(takeBack.error)} />
        </>
      ) : null}
      {data.canReport ? (
        <ReportGiven givenId={id} copyId={null} onSent={() => router.back()} />
      ) : null}
    </Screen>
  );
}
