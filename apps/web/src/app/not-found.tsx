// SPDX-License-Identifier: AGPL-3.0-only
// 404: also what a person sees for another club's pages or a person they
// may not see (the API answers 404, never revealing that it exists).
// Without the app's frame and without a style sheet: Next.js sends it along
// with every page. A part of the app whose pages can answer 404 therefore has
// a not-found.tsx of its own (styles.test.ts).
import { ErrorPage } from "../components/error-page.tsx";

export default function NotFound() {
  return <ErrorPage testId="not-found" />;
}
