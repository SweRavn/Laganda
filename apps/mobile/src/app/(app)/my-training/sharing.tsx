// SPDX-License-Identifier: AGPL-3.0-only
// "Dela med ledarna" (P3.25 part D): team by team what the leaders get of
// one's workouts, and who they are now. Mine or my child's; a guardian of a
// child from 13 only reads. Read from the cache without coverage; a choice
// needs the network.
import { isUuid, personLabel } from "@laganda/shared";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { useTimeZone, useTranslations } from "use-intl";

import { useExampleWorkout, useMyTraining } from "../../../api/my-training.ts";
import { useTrainingShares } from "../../../api/workout-sharing.ts";
import { DataAge } from "../../../components/data-age.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import { Choice } from "../../../components/form.tsx";
import { useProtectScreen } from "../../../components/protect-screen.ts";
import { todayDate } from "../../../components/today.ts";
import { Body, LinkButton, Loading, Muted, Screen } from "../../../components/ui.tsx";
import { TeamShare } from "../../../components/workout-sharing.tsx";
import { useSession } from "../../../state/session.tsx";

export default function SharingScreen() {
  const t = useTranslations();
  const { viewingAs } = useSession();
  const timeZone = useTimeZone() ?? "UTC";
  const params = useLocalSearchParams<{ personId?: string }>();
  const [chosen, setChosen] = useState(isUuid(params.personId ?? "") ? params.personId! : null);
  // While viewing as a child, the request itself says whose.
  const personId = viewingAs ? null : chosen;
  const shares = useTrainingShares(personId);
  const training = useMyTraining("week", todayDate(), timeZone, personId);
  const exampleId = useExampleWorkout(personId, timeZone, todayDate());
  const { data } = shares;
  const people = training.data?.people ?? [];
  const person = people.find((p) => p.person.id === data?.personId);
  useProtectScreen(
    data?.items.some((i) => i.leaders.some((l) => l.protected)) === true ||
      people.some((p) => p.person.protected),
    "workout-sharing",
  );
  const failed = shares.isError && !data ? shares : training;
  if (!data || !person) {
    return failed.isError ? (
      <Screen>
        <ErrorView error={failed.error} onRetry={() => void failed.refetch()} />
      </Screen>
    ) : (
      <Loading label={t("common.loading")} />
    );
  }
  const name = personLabel(person.person);
  const { canChoose, items } = data;
  return (
    <Screen
      testID="workout-sharing-screen"
      refreshing={shares.isRefetching}
      onRefresh={() => void shares.refetch()}
    >
      <DataAge updatedAt={shares.dataUpdatedAt} />
      {people.length > 1 && !viewingAs ? (
        <Choice<string>
          label={t("myTraining.people")}
          name="sharing-person"
          value={person.person.id}
          onChange={setChosen}
          options={people.map((p) => ({ value: p.person.id, label: personLabel(p.person) }))}
        />
      ) : null}
      {canChoose ? (
        <>
          <Body style={{ fontWeight: "600" }} testID="sharing-free">
            {t(person.self ? "workoutSharing.free" : "workoutSharing.freeWard")}
          </Body>
          <Body>{t("workoutSharing.intro")}</Body>
          {person.self && person.audience !== "self" ? (
            <Muted>{t("workoutSharing.guardiansSee")}</Muted>
          ) : null}
        </>
      ) : (
        <Body testID="sharing-read-only">
          {person.self
            ? t("workoutSharing.guardianChooses")
            : t("workoutSharing.readOnly", { name })}
        </Body>
      )}
      {!person.consentedAt ? (
        <>
          <Body testID="sharing-need-consent">{t("workoutSharing.needConsent")}</Body>
          <LinkButton label={t("myTraining.title")} onPress={() => router.push("/my-training")} />
        </>
      ) : items.length === 0 ? (
        <Muted testID="sharing-none">
          {t(canChoose ? "workoutSharing.noTeams" : "workoutSharing.noTeamsRead")}
        </Muted>
      ) : null}
      {items.map((share) => (
        <TeamShare
          key={`${data.personId}.${share.groupId}`}
          share={share}
          personId={data.personId}
          wardName={person.self ? null : name}
          canChoose={canChoose}
          exampleId={exampleId}
        />
      ))}
    </Screen>
  );
}
