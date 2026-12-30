// SPDX-License-Identifier: AGPL-3.0-only
// Changing a programme that one has given (P3.38 part B): saved once, since
// those it is for are told. What people have added stays as it is.
import { ChangeGiven } from "../../../components/given-editor.tsx";
import { useIdParam } from "../../../components/route-id.ts";
import NotFound from "../../+not-found.tsx";

export default function EditGivenProgrammeScreen() {
  const id = useIdParam("givenProgrammeId");
  if (!id) return <NotFound />;
  return <ChangeGiven id={id} />;
}
