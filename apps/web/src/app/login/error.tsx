// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// Unexpected errors on the way in. Here and not in src/app, whose file every
// page would bring along: the other pages without a frame have global-error.tsx.
export { ErrorBoundary as default } from "../../components/error-boundary.tsx";
