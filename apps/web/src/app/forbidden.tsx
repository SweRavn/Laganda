// SPDX-License-Identifier: AGPL-3.0-only
// 403: the person is related to the club but lacks the permission.
import { ErrorPage } from "../components/error-page.tsx";

export default function Forbidden() {
  return <ErrorPage testId="forbidden" />;
}
