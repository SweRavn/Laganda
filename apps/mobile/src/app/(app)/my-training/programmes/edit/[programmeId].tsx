// SPDX-License-Identifier: AGPL-3.0-only
// Changing a training programme (P3.38): from how it was when the editor
// opened, also when it is read again meanwhile.
import { router } from "expo-router";
import { useState } from "react";
import { useTranslations } from "use-intl";

import { isCopy } from "../../../../../api/programme-outbox.ts";
import { useProgramme } from "../../../../../api/training-programmes.ts";
import { ErrorView } from "../../../../../components/error-view.tsx";
import { type Origin, ProgrammeEditor } from "../../../../../components/programme-editor.tsx";
import { useIdParam } from "../../../../../components/route-id.ts";
import { Loading, Screen } from "../../../../../components/ui.tsx";
import NotFound from "../../../../+not-found.tsx";

export default function EditProgrammeScreen() {
  const programmeId = useIdParam("programmeId");
  if (!programmeId) return <NotFound />;
  return <Edit id={programmeId} />;
}

function Edit({ id }: { id: string }) {
  const t = useTranslations();
  const found = useProgramme(id);
  // As it was when it opened: what is typed stays, whatever happens to the programme meanwhile.
  const [view, setView] = useState(found.view);
  if (!view && found.view) setView(found.view);
  if (!view) {
    if (found.isError)
      return (
        <Screen>
          <ErrorView error={found.error} onRetry={() => void found.refetch()} />
        </Screen>
      );
    if (found.data === null) return <NotFound />;
    return <Loading label={t("common.loading")} />;
  }
  // Two versions wait for a choice: that comes first.
  if (!view.canManage || view.unsent?.conflict) return <NotFound />;
  // Somebody else's words, under their name.
  if (view.server && isCopy(view.server)) return <NotFound />;
  const start: Origin = {
    key: view.key,
    id: view.unsent?.id ?? view.server?.id ?? null,
    clientId: view.clientId,
    base: view.unsent ? view.unsent.base : (view.server?.revision ?? null),
    from: view.content,
  };
  return (
    <Screen testID="programme-edit-screen">
      <ProgrammeEditor
        start={start}
        personId={view.personId}
        media={(found.view ?? view).server?.media ?? []}
        canAddMedia={view.canAddMedia}
        onSaved={() => router.back()}
      />
    </Screen>
  );
}
