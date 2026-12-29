// SPDX-License-Identifier: AGPL-3.0-only
// A new training programme (P3.38), written with or without coverage.
import { isUuid } from "@laganda/shared";
import { router, useLocalSearchParams } from "expo-router";

import { useProgrammeOwner, useProgrammes } from "../../../../api/training-programmes.ts";
import { ProgrammeEditor } from "../../../../components/programme-editor.tsx";
import { Screen } from "../../../../components/ui.tsx";

export default function NewProgrammeScreen() {
  const params = useLocalSearchParams<{ personId?: string }>();
  const personId = useProgrammeOwner(isUuid(params.personId ?? "") ? params.personId! : null);
  const list = useProgrammes(personId).data;
  return (
    <Screen testID="programme-new-screen">
      <ProgrammeEditor
        start={null}
        personId={personId}
        media={[]}
        canAddMedia={list?.canAddMedia}
        onSaved={(key) => router.replace(`/my-training/programmes/${key}`)}
      />
    </Screen>
  );
}
