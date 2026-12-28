// SPDX-License-Identifier: AGPL-3.0-only
// What the club's public page shows of its sponsors (P3.12 part D, ADR 0077).
import { sql } from "@laganda/db";

import type { PublicContentProvider } from "../../platform/domain/public-content.ts";
import { type ShownRow, ShownRowsSchema } from "./sponsors.repository.ts";

export const SPONSORS_PUBLIC_CONTENT: PublicContentProvider<ShownRow[]> = {
  item: "sponsors",
  select: (scope) => sql`app.public_sponsors(${scope.clubId}::uuid)`,
  schema: ShownRowsSchema,
};
