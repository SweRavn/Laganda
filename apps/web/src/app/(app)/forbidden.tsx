// SPDX-License-Identifier: AGPL-3.0-only
// 403: the person is related to the club but lacks the permission. It says
// the same as a page that does not exist.
// Inside the app's frame: the menu and the chosen club stay.
import { ErrorPage } from "../../components/error-page.tsx";
import { errorClub } from "../../server/error-club.ts";

export default async function Forbidden() {
  return <ErrorPage framed testId="forbidden" club={await errorClub()} />;
}
