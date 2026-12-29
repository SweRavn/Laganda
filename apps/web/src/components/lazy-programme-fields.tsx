// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The fields of a training programme are the largest form there is: their
// code is fetched beside the page's initial JavaScript, as the roster's
// (lazy-group-roster.tsx). The server sends the whole form either way, and
// what is written before the code has come stays in the fields.
import { type ComponentProps, lazy } from "react";

import type { ProgrammeFields as Fields } from "./programme-fields.tsx";

const Late = lazy(() =>
  import("./programme-fields.tsx").then((m) => ({ default: m.ProgrammeFields })),
);

export function ProgrammeFields(props: ComponentProps<typeof Fields>) {
  return <Late {...props} />;
}
