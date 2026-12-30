// SPDX-License-Identifier: AGPL-3.0-only
// The type of `@laganda/help/built-solutions`: dist/solutions.json. A file of
// its own, because every page with a "?" or a form reads it, not the whole help.

import type { HelpSolutionsBuild } from "./types.ts";

declare const built: HelpSolutionsBuild;
export default built;
