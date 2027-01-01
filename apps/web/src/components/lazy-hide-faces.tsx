// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// Boxes over faces are used on few of the pages where a post is changed, and
// only in a section that is closed at first: their code is fetched beside the
// page's initial JavaScript, as the roster's (lazy-group-roster.tsx).
import { type ComponentProps, lazy } from "react";

import type { HideFaces as Boxes } from "./hide-faces.tsx";

const Late = lazy(() => import("./hide-faces.tsx").then((m) => ({ default: m.HideFaces })));

export function HideFaces(props: ComponentProps<typeof Boxes>) {
  return <Late {...props} />;
}
