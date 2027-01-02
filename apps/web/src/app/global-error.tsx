// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// For the pages that have no error.tsx of their own, and when the root layout
// itself fails: nothing around it is left, no texts from the server and no
// style sheet. What it shows is fetched then (every page
// brings this file along).
import { type ComponentType, lazy, Suspense } from "react";

import type { GlobalErrorProps } from "../components/global-error-view.tsx";

const View = lazy<ComponentType<GlobalErrorProps>>(() =>
  import("../components/global-error-view.tsx").then(
    (m) => ({ default: m.GlobalErrorView }),
    () => ({ default: () => null }),
  ),
);

export default function GlobalError({ error }: GlobalErrorProps) {
  return (
    <html>
      <body>
        <Suspense>
          <View error={error} />
        </Suspense>
      </body>
    </html>
  );
}
