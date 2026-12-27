// SPDX-License-Identifier: AGPL-3.0-only
// 404: also what a person sees for another club's pages or a person they
// may not see (the API answers 404, never revealing that it exists).
// Inside the app's frame: the menu and the chosen club stay.
import { ErrorPage } from "../../components/error-page.tsx";
import { errorClub } from "../../server/error-club.ts";

export default async function NotFound() {
  return <ErrorPage framed testId="not-found" club={await errorClub()} />;
}
