// SPDX-License-Identifier: AGPL-3.0-only

/** A help page's address in the app; a solution's place is written the same way. */
export const helpHref = (page: string, section?: string | null) =>
  `/help/${page}${section ? `?section=${section}` : ""}` as const;
