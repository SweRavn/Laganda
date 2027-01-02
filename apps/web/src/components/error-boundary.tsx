// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// Unexpected errors inside the app's frame, and on the login page and the
// invitations (the error.tsx files). Every page brings this file along, so what
// it shows (error-view.tsx) is fetched when there is an error; until then, or
// if it cannot be fetched, the title alone.

import { type ComponentType, lazy, Suspense } from "react";

import { useClientTexts } from "./client-texts.tsx";
import type { ErrorViewProps } from "./error-view.tsx";

const Title = () => <h1 role="alert">{useClientTexts().errorTitle}</h1>;
const View = lazy<ComponentType<ErrorViewProps>>(() =>
  import("./error-view.tsx").then(
    (m) => ({ default: m.ErrorView }),
    () => ({ default: Title }),
  ),
);

export function ErrorBoundary(props: ErrorViewProps) {
  return (
    <Suspense fallback={<Title />}>
      <View {...props} />
    </Suspense>
  );
}
