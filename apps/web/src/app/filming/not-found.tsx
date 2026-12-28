// SPDX-License-Identifier: AGPL-3.0-only
// Here and not only in src/app/not-found.tsx, which has no style sheet: Next.js
// sends that one, and any sheet it imports, along with every page.
import { ErrorPage } from "../../components/error-page.tsx";

export default function NotFound() {
  return <ErrorPage framed testId="not-found" />;
}
