// SPDX-License-Identifier: AGPL-3.0-only
// A new programme for everybody in a team (P3.38 part B).
import { WriteGiven } from "../../../../components/given-editor.tsx";
import { useIdParam } from "../../../../components/route-id.ts";
import { Screen } from "../../../../components/ui.tsx";
import NotFound from "../../../+not-found.tsx";

export default function NewGroupProgrammeScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return (
    <Screen testID="group-programme-new-screen">
      <WriteGiven to={{ kind: "team", groupId }} />
    </Screen>
  );
}
