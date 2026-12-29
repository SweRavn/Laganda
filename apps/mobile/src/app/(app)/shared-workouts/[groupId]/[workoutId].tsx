// SPDX-License-Identifier: AGPL-3.0-only
// One workout as the team's leaders get it (P3.25 part D), with the comments.
// Not shared any more, another club's or not there at all is the same: not
// found. Never on the phone (api/workout-sharing.ts).
import { useTranslations } from "use-intl";

import { useLeaderComments, useSharedWorkout } from "../../../../api/workout-sharing.ts";
import { ErrorView } from "../../../../components/error-view.tsx";
import { useOnline } from "../../../../components/form.tsx";
import { PersonName } from "../../../../components/person-name.tsx";
import { useProtectScreen } from "../../../../components/protect-screen.ts";
import { useIdParam } from "../../../../components/route-id.ts";
import { Loading, Muted, Screen, Section } from "../../../../components/ui.tsx";
import { Comments } from "../../../../components/workout-comments.tsx";
import { SharedWorkoutBody } from "../../../../components/workout-sharing.tsx";
import NotFound from "../../../+not-found.tsx";

export default function SharedWorkoutScreen() {
  const groupId = useIdParam("groupId");
  const workoutId = useIdParam("workoutId");
  if (!groupId || !workoutId) return <NotFound />;
  return <SharedWorkout groupId={groupId} workoutId={workoutId} />;
}

function SharedWorkout({ groupId, workoutId }: { groupId: string; workoutId: string }) {
  const t = useTranslations();
  const online = useOnline();
  const found = useSharedWorkout(groupId, workoutId);
  const change = useLeaderComments(groupId, workoutId);
  const { data } = found;
  useProtectScreen(data?.person.protected === true, `shared-workout-${workoutId}`);
  if (!online)
    return (
      <Screen testID="shared-workout-offline">
        <Muted>{t("workoutSharingApp.sharedOnline")}</Muted>
      </Screen>
    );
  if (!data)
    return found.isError ? (
      <Screen>
        <ErrorView error={found.error} onRetry={() => void found.refetch()} />
      </Screen>
    ) : (
      <Loading label={t("common.loading")} />
    );
  return (
    <Screen
      testID="shared-workout-screen"
      refreshing={found.isRefetching}
      onRefresh={() => void found.refetch()}
    >
      <PersonName person={data.person} avatar="xs" />
      <SharedWorkoutBody workout={data} />
      <Muted>{t("workoutSharing.leader.keep")}</Muted>
      <Section title={t("workoutSharing.comments.title")} testID="shared-comments">
        <Comments
          comments={data.comments}
          groupId={groupId}
          change={change}
          canRemove={false}
          write={{
            label: t("workoutSharing.comments.write"),
            readers: `${t("workoutSharing.comments.leaderReads")} ${t(
              "workoutSharing.comments.cannotRemove",
            )}`,
          }}
        />
      </Section>
    </Screen>
  );
}
