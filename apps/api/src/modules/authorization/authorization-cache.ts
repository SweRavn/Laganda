// SPDX-License-Identifier: AGPL-3.0-only
// Valkey caches of the authorization module, invalidated by version counters
// that the worker bumps on domain events (@laganda/db authorizationCacheHandler).
// One round trip (MGET of version and value) per read. Without Valkey, or
// when it is unavailable, every request loads from the database: never stale.

import {
  AUTHZ_CACHE_TTL_SECONDS,
  AUTHZ_VERSION_TTL_SECONDS,
  pictureRulesKey,
  pictureRulesVersionKey,
  PROTECTED_GLOBAL_VERSION_KEY,
  protectedSetKey,
  protectedVersionKey,
  relationshipSetKey,
  relationshipVersionKey,
  roleNamesKey,
  roleNamesVersionKey,
  type RoleTexts,
} from "@laganda/shared";

import type { ValkeyClient } from "../../platform/infra/valkey.ts";
import type { RelationshipSet } from "./relationship-set.ts";

/**
 * What a club shows of its members' pictures (P3.3, ADR 0061): its own
 * pictures, the common pictures its leaders took away and whether children's
 * pictures are kept from other members. Small: only members with either.
 */
export interface PictureRules {
  hideMinors: boolean;
  /** The country's adult age (children are younger). */
  adultAge: number;
  /** The club's time zone, for its day (missing in rules cached before it was kept). */
  timeZone?: string;
  /** Person ID → the club's own picture. */
  clubPictures: Record<string, string>;
  /** Person ID → the common picture taken away in this club. */
  hidden: Record<string, string>;
}

/** The names a club has given its roles (P3.33), by the role's ID and by `scope:key`. */
export interface ClubRoleNames {
  byId: Record<string, RoleTexts>;
  byKey: Record<string, RoleTexts>;
}

interface Versioned<T> {
  v: string;
  g?: string;
  value: T;
}

const parse = <T>(raw: string | null): Versioned<T> | null => {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Versioned<T>;
  } catch {
    return null;
  }
};

export class AuthorizationCache {
  private readonly valkey: ValkeyClient;

  constructor(valkey: ValkeyClient) {
    this.valkey = valkey;
  }

  private get client() {
    return this.valkey?.status === "ready" ? this.valkey : undefined;
  }

  async relationshipSet(
    personId: string,
    load: () => Promise<RelationshipSet>,
  ): Promise<RelationshipSet> {
    const client = this.client;
    const read = await client
      ?.mget(relationshipVersionKey(personId), relationshipSetKey(personId))
      .catch(() => undefined);
    if (!client || !read) return load();
    const [v, raw] = read;
    const version = v ?? "0";
    const cached = parse<RelationshipSet>(raw ?? null);
    if (cached && cached.v === version) return { ...cached.value, version };
    // Stored under the version read before loading: a change committed while
    // loading bumps the version, so this entry is never served as current.
    const value = await load();
    await client
      .set(
        relationshipSetKey(personId),
        JSON.stringify({ v: version, value } satisfies Versioned<RelationshipSet>),
        "EX",
        AUTHZ_CACHE_TTL_SECONDS,
      )
      .catch(() => undefined);
    return { ...value, version };
  }

  async protectedSet(clubId: string, load: () => Promise<string[]>): Promise<string[]> {
    const client = this.client;
    const read = await client
      ?.mget(protectedVersionKey(clubId), PROTECTED_GLOBAL_VERSION_KEY, protectedSetKey(clubId))
      .catch(() => undefined);
    if (!client || !read) return load();
    const [v, g, raw] = read;
    const version = v ?? "0";
    const global = g ?? "0";
    const cached = parse<string[]>(raw ?? null);
    if (cached && cached.v === version && cached.g === global) return cached.value;
    const value = await load();
    await client
      .set(
        protectedSetKey(clubId),
        JSON.stringify({ v: version, g: global, value } satisfies Versioned<string[]>),
        "EX",
        AUTHZ_CACHE_TTL_SECONDS,
      )
      .catch(() => undefined);
    return value;
  }

  pictureRules(clubId: string, load: () => Promise<PictureRules>): Promise<PictureRules> {
    return this.versioned(pictureRulesVersionKey(clubId), pictureRulesKey(clubId), load);
  }

  roleNames(clubId: string, load: () => Promise<ClubRoleNames>): Promise<ClubRoleNames> {
    return this.versioned(roleNamesVersionKey(clubId), roleNamesKey(clubId), load);
  }

  /** The club has named a role: what is cached, or being loaded, is out of date. */
  async roleNamesChanged(clubId: string): Promise<void> {
    const key = roleNamesVersionKey(clubId);
    await this.client
      ?.multi()
      .incr(key)
      .expire(key, AUTHZ_VERSION_TTL_SECONDS)
      .exec()
      .catch(() => undefined);
  }

  private async versioned<T>(versionKey: string, key: string, load: () => Promise<T>): Promise<T> {
    const client = this.client;
    const read = await client?.mget(versionKey, key).catch(() => undefined);
    if (!client || !read) return load();
    const [v, raw] = read;
    const version = v ?? "0";
    const cached = parse<T>(raw ?? null);
    if (cached && cached.v === version) return cached.value;
    const value = await load();
    await client
      .set(
        key,
        JSON.stringify({ v: version, value } satisfies Versioned<T>),
        "EX",
        AUTHZ_CACHE_TTL_SECONDS,
      )
      .catch(() => undefined);
    return value;
  }
}
