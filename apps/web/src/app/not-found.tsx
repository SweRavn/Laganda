// SPDX-License-Identifier: AGPL-3.0-only
// 404: also what a person sees for another club's pages or a person they
// may not see (the API answers 404, never revealing that it exists).
// Without the app's frame: Next.js sends it along with every page.
import { ErrorPage } from "../components/error-page.tsx";

export default function NotFound() {
  return <ErrorPage testId="not-found" />;
}
