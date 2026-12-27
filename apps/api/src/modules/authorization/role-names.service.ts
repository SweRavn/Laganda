// SPDX-License-Identifier: AGPL-3.0-only
// What a club calls its roles (P3.33 part E): wherever a role is shown it has
// the club's own name, not the built-in one. Only labels: what a role allows
// is its permissions. Cached per club like the picture rules; most clubs have
// renamed few roles or none.

import { type Database, sql } from "@laganda/db";
import type { RoleTexts } from "@laganda/shared";

import type { AuthorizationCache, ClubRoleNames } from "./authorization-cache.ts";

const JOB = "authorization:role-names";

export class RoleNames {
  private readonly db: Database;
  private readonly cache: AuthorizationCache;

  constructor(db: Database, cache: AuthorizationCache) {
    this.db = db;
    this.cache = cache;
  }

  /** The names the club has given its roles. Never inside another transaction. */
  ofClub(clubId: string): Promise<ClubRoleNames> {
    return this.cache.roleNames(clubId, () =>
      this.db.withSystem(JOB, { clubId }, async (tx) => {
        const { rows } = await tx.execute<{
          id: string;
          scope: "club" | "group";
          template_key: string | null;
          names: RoleTexts;
        }>(sql`
          SELECT id, scope, template_key, names FROM public.roles
          WHERE club_id = ${clubId} AND names IS NOT NULL AND archived_at IS NULL`);
        return {
          byId: Object.fromEntries(rows.map((r) => [r.id, r.names])),
          byKey: Object.fromEntries(
            rows.flatMap((r) =>
              r.template_key ? [[`${r.scope}:${r.template_key}`, r.names]] : [],
            ),
          ),
        };
      }),
    );
  }

  /** The names of several clubs' roles, by club. */
  async ofClubs(clubIds: Iterable<string>): Promise<ReadonlyMap<string, ClubRoleNames>> {
    const ids = [...new Set(clubIds)];
    return new Map(await Promise.all(ids.map(async (id) => [id, await this.ofClub(id)] as const)));
  }

  /** After a change of a role's names has been committed. */
  changed(clubId: string): Promise<void> {
    return this.cache.roleNamesChanged(clubId);
  }
}

/**
 * The club's own names beside a list of role keys, in its order (null: the
 * built-in name); left out when the club has named none of them.
 */
export function roleNamesOf(
  names: ClubRoleNames | undefined,
  roleIds: readonly (string | null | undefined)[],
): { roleNames?: (RoleTexts | null)[] } {
  const own = roleIds.map((id) => (id ? (names?.byId[id] ?? null) : null));
  return own.some((n) => n !== null) ? { roleNames: own } : {};
}
