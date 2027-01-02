// SPDX-License-Identifier: AGPL-3.0-only
import shared from "@laganda/config/vitest";
import { mergeConfig } from "vitest/config";

// The editor is tried on thousands of made-up texts: half a second alone, ten
// times that on a machine that builds everything else at the same time.
export default mergeConfig(shared, { test: { testTimeout: 30_000 } });
