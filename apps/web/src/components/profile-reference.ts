// SPDX-License-Identifier: AGPL-3.0-only
/** A profile as the pages write it in a link and a form: "key:football" or "id:<uuid>". */
export const profileReferenceOf = (profile: { id: string | null; key: string | null }) =>
  profile.id ? `id:${profile.id}` : `key:${profile.key ?? ""}`;
