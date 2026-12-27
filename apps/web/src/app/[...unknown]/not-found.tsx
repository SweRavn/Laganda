// SPDX-License-Identifier: AGPL-3.0-only
// 404 for an address that is no page (page.tsx): with the menu for someone logged in.
import { ErrorPage } from "../../components/error-page.tsx";
import { signedInFrame } from "../../components/signed-in-frame.tsx";
import { errorClub } from "../../server/error-club.ts";

export default async function NotFound() {
  const frame = await signedInFrame();
  return frame ? (
    frame(<ErrorPage framed testId="not-found" club={await errorClub()} />)
  ) : (
    <ErrorPage testId="not-found" />
  );
}
