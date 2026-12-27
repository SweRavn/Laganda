// SPDX-License-Identifier: AGPL-3.0-only
// A role's name where the server writes the text (emails, exports,
// automations): the club's own name, else the catalogue's.

import { catalogues, type Locale } from "./messages.ts";
import { ownRoleName } from "./profiles.ts";

export function roleDisplayName(
  locale: Locale,
  role: { names: Record<string, string> | null; templateKey: string | null; scope: string },
): string {
  const own = ownRoleName(locale, role.names);
  if (own) return own;
  if (!role.templateKey) return "";
  const texts = catalogues[locale][role.scope === "club" ? "roles" : "functions"];
  const text = typeof texts === "object" ? texts[role.templateKey] : undefined;
  return typeof text === "string" ? text : role.templateKey;
}
