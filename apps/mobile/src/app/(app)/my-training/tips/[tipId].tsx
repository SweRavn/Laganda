// SPDX-License-Identifier: AGPL-3.0-only
// One tip from a team's leaders (P3.25 part D): what it is, with what was
// taken from the training library, "Starta" and "Inte nu".
import { isUuid } from "@laganda/shared";
import { router, useLocalSearchParams } from "expo-router";
import { useTimeZone, useTranslations } from "use-intl";

import { useMyTraining } from "../../../../api/my-training.ts";
import { usePlanPictures } from "../../../../api/training.ts";
import { useDismissTip, useTrainingTip } from "../../../../api/workout-sharing.ts";
import { ErrorView } from "../../../../components/error-view.tsx";
import { FormError, formErrorsOf } from "../../../../components/form.tsx";
import { PersonName } from "../../../../components/person-name.tsx";
import { useProtectScreen } from "../../../../components/protect-screen.ts";
import { useIdParam } from "../../../../components/route-id.ts";
import { todayDate } from "../../../../components/today.ts";
import { PlanItem } from "../../../../components/training-plan.tsx";
import { TipActions, useTipLabels } from "../../../../components/training-tips.tsx";
import { Body, Heading, Loading, Muted, Screen } from "../../../../components/ui.tsx";
import { useSession } from "../../../../state/session.tsx";
import NotFound from "../../../+not-found.tsx";

export default function TipScreen() {
  const tipId = useIdParam("tipId");
  if (!tipId) return <NotFound />;
  return <Tip tipId={tipId} />;
}

function Tip({ tipId }: { tipId: string }) {
  const t = useTranslations();
  const { viewingAs } = useSession();
  const params = useLocalSearchParams<{ personId?: string }>();
  const ward = isUuid(params.personId ?? "") ? params.personId! : null;
  const personId = viewingAs ? null : ward;
  const found = useTrainingTip(tipId, personId);
  const dismiss = useDismissTip(personId);
  const labels = useTipLabels();
  // A guardian of a child from 13 reads the tip, and does nothing with it.
  const training = useMyTraining("week", todayDate(), useTimeZone() ?? "UTC", personId).data;
  const canManage =
    training?.people.find((p) => p.person.id === training.personId)?.canManage === true;
  const tip = found.data;
  const kept = usePlanPictures(tip?.version ? { items: [{ version: tip.version }] } : undefined);
  useProtectScreen(tip?.author?.protected === true, `tip-${tipId}`);
  if (!tip) {
    return found.isError ? (
      <Screen>
        <ErrorView error={found.error} onRetry={() => void found.refetch()} />
      </Screen>
    ) : (
      <Loading label={t("common.loading")} />
    );
  }
  return (
    <Screen
      testID="tip-screen"
      refreshing={found.isRefetching}
      onRefresh={() => void found.refetch()}
    >
      <Heading>{tip.title}</Heading>
      <Muted>{t("workoutSharing.myTips.from", { group: tip.groupName })}</Muted>
      {tip.author ? <PersonName person={tip.author} avatar="xs" /> : null}
      <Muted>{labels.facts(tip)}</Muted>
      {tip.done ? <Muted>{t("workoutSharing.myTips.done")}</Muted> : null}
      {tip.text ? <Body>{tip.text}</Body> : null}
      {tip.version ? <PlanItem item={{ version: tip.version, note: null }} kept={kept} /> : null}
      {canManage ? (
        <TipActions
          tip={tip}
          query={ward ? `?personId=${ward}` : ""}
          dismiss={dismiss}
          onDismissed={() => router.back()}
        />
      ) : null}
      <FormError errors={formErrorsOf(dismiss.error)} />
    </Screen>
  );
}
