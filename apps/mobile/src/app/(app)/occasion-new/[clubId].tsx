// SPDX-License-Identifier: AGPL-3.0-only
// A new temporary group (P3.39 part C, ADR 0101): its name, its last day and
// the teams in it. From the club's groups, or from a team (?groupId, chosen).
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { useTranslations } from "use-intl";

import { useCreateOccasion } from "../../../api/occasions.ts";
import { useClubGroups } from "../../../api/queries.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import {
  DateTimeField,
  FormError,
  formErrorsOf,
  mergeErrors,
  TextField,
  useOnline,
} from "../../../components/form.tsx";
import { TeamChoice, useTeamsToAsk } from "../../../components/occasions.tsx";
import { useIdParam } from "../../../components/route-id.ts";
import { ActionError } from "../../../components/step-up.tsx";
import { Button, Loading, Muted, Screen } from "../../../components/ui.tsx";
import NotFound from "../../+not-found.tsx";

const NONE: ReadonlySet<string> = new Set();

export default function NewOccasionScreen() {
  const clubId = useIdParam("clubId");
  if (!clubId) return <NotFound />;
  return <NewOccasion clubId={clubId} />;
}

function NewOccasion({ clubId }: { clubId: string }) {
  const t = useTranslations();
  const online = useOnline();
  const { groupId } = useLocalSearchParams<{ groupId?: string }>();
  const groups = useClubGroups(clubId);
  const teams = useTeamsToAsk(clubId, NONE);
  const create = useCreateOccasion(clubId);
  const [name, setName] = useState("");
  const [lastDay, setLastDay] = useState("");
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set(groupId ? [groupId] : []));
  const [local, setLocal] = useState<Record<string, string>>({});
  if (!teams) {
    return groups.isError ? (
      <Screen>
        <ErrorView error={groups.error} onRetry={() => void groups.refetch()} />
      </Screen>
    ) : (
      <Loading label={t("common.loading")} />
    );
  }
  const errors = mergeErrors(local, formErrorsOf(create.error));
  const save = () => {
    const missing = {
      ...(name.trim() ? {} : { name: "required" }),
      ...(lastDay ? {} : { lastDay: "required" }),
    };
    setLocal(missing);
    if (Object.keys(missing).length > 0) return;
    const known = new Set(teams.map((g) => g.id));
    create.mutate(
      { name: name.trim(), lastDay, groupIds: [...chosen].filter((id) => known.has(id)) },
      { onSuccess: (made) => router.replace(`/groups/${made.groupId}`) },
    );
  };
  return (
    <Screen testID="new-occasion-screen">
      <Stack.Screen options={{ title: t("occasions.new") }} />
      <Muted>{t("occasions.hint")}</Muted>
      <TextField
        label={t("occasions.name")}
        value={name}
        onChange={setName}
        name="occasion-name"
        error={errors.fields.name}
        maxLength={100}
      />
      <DateTimeField
        label={t("occasions.lastDay")}
        hint={t("occasions.lastDayHint")}
        mode="date"
        value={lastDay}
        onChange={setLastDay}
        name="occasion-last-day"
        error={errors.fields.lastDay}
      />
      <TeamChoice teams={teams} chosen={chosen} onChange={setChosen} />
      {online ? null : <Muted>{t("mobile.needsConnection")}</Muted>}
      <ActionError error={create.error} retry={save}>
        <FormError errors={errors} />
      </ActionError>
      <Button
        label={t("occasions.create")}
        disabled={!online}
        busy={create.isPending}
        onPress={save}
        testID="occasion-create"
      />
    </Screen>
  );
}
