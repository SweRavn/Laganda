// SPDX-License-Identifier: AGPL-3.0-only
// Read-only queries of the authorization module. ADR 0006: relationships are
// read straight from the core tables (the only module that reads other
// modules' tables), in one query, through the own-relationships policies
// (ADR 0023). Resource loaders read the minimal scope a policy needs.

import { sql, type Tx } from "@laganda/db";
import type {
  FilmFactsRow,
  ForumStop,
  FriendShareFacts,
  FriendshipFacts,
  GivenProgrammeFacts,
  GroupFunction,
  GroupKind,
  MembershipStatus,
  MembershipType,
  OperatorCapability,
  PostReach,
  ShareFacts,
  ShareKind,
  StoredChatKind,
} from "@laganda/shared";

import type { RelationshipSet } from "./relationship-set.ts";

/** A uuid[] parameter (the IDs come from our own data or validated input). */
export const uuidArray = (ids: readonly string[]) =>
  sql`string_to_array(${ids.join(",")}, ',')::uuid[]`;

/**
 * The person's relationship set in one statement. Runs as the person
 * (withActor): RLS exposes exactly their own rows and their wards'.
 */
export async function loadRelationshipSet(tx: Tx, personId: string): Promise<RelationshipSet> {
  const { rows } = await tx.execute<{
    set: Omit<RelationshipSet, "personId" | "operator" | "operatorCapabilities"> & {
      operatorCapabilities: OperatorCapability[] | null;
    };
  }>(relationshipSetQuery(personId));
  const { operatorCapabilities, ...set } = rows[0]!.set;
  return {
    personId,
    ...set,
    operator: operatorCapabilities !== null,
    operatorCapabilities: operatorCapabilities ?? [],
  };
}

/**
 * The permissions of an assignment's role (P1.15): the role's rows by its
 * unique (role_id, permission) index, read through the own_roles policy.
 */
const rolePermissions = (alias: "r" | "gm") =>
  sql.raw(`coalesce((SELECT jsonb_agg(rp.permission) FROM public.role_permissions rp
    WHERE rp.role_id = ${alias}.role_id), '[]')`);

/** The statement of loadRelationshipSet (each part uses a person_id index; query-plans test). */
export function relationshipSetQuery(personId: string) {
  return sql`
    WITH wards AS (
      SELECT g.ward_person_id AS person_id, g.kind, g.rights FROM public.guardianships g
      WHERE g.guardian_person_id = ${personId} AND g.status = 'active' AND g.valid_to IS NULL
    )
    SELECT jsonb_build_object(
      -- Null for everyone but operators; one lookup for both answers.
      'operatorCapabilities', (
        SELECT coalesce((
          SELECT jsonb_agg(oc.capability) FROM public.platform_operator_capabilities oc
          WHERE oc.person_id = ${personId} AND oc.valid_to IS NULL
        ), '[]') FROM public.platform_operators o WHERE o.person_id = ${personId} AND o.valid_to IS NULL
      ),
      'memberships', coalesce((
        SELECT jsonb_agg(jsonb_build_object('clubId', m.club_id, 'status', m.status, 'membershipType', m.membership_type))
        FROM public.club_memberships m WHERE m.person_id = ${personId} AND m.valid_to IS NULL
      ), '[]'),
      'roles', coalesce((
        SELECT jsonb_agg(jsonb_build_object('clubId', r.club_id, 'roleId', r.role_id, 'role', r.role,
          'permissions', ${rolePermissions("r")})
          ORDER BY r.role)
        FROM public.club_role_assignments r WHERE r.person_id = ${personId} AND r.valid_to IS NULL
      ), '[]'),
      'groups', coalesce((
        SELECT jsonb_agg(jsonb_build_object('clubId', gm.club_id, 'groupId', gm.group_id, 'roleId', gm.role_id,
          'function', gm.function, 'permissions', ${rolePermissions("gm")}, 'guest', gm.guest,
          'since', gm.valid_from)
          ORDER BY gm.function)
        FROM public.group_memberships gm WHERE gm.person_id = ${personId} AND gm.valid_to IS NULL
      ), '[]'),
      'ownedGroups', coalesce((
        SELECT jsonb_agg(jsonb_build_object('clubId', o.club_id, 'groupId', o.group_id))
        FROM public.group_owners o WHERE o.person_id = ${personId} AND o.valid_to IS NULL
      ), '[]'),
      -- Only for those who are in some group or own one.
      'occasions', (SELECT CASE WHEN c.ids IS NULL THEN '[]' ELSE app.open_occasions(c.ids) END FROM (
        SELECT array_agg(DISTINCT x.club_id) AS ids FROM (
          SELECT gm.club_id FROM public.group_memberships gm
          WHERE gm.person_id = ${personId} AND gm.valid_to IS NULL
          UNION ALL
          SELECT o.club_id FROM public.group_owners o
          WHERE o.person_id = ${personId} AND o.valid_to IS NULL) x) c),
      'employments', coalesce((
        SELECT jsonb_agg(jsonb_build_object('clubId', e.club_id, 'startsOn', e.starts_on, 'endsOn', e.ends_on,
          'timeZone', (SELECT c.time_zone FROM public.clubs c WHERE c.id = e.club_id)))
        -- A day's margin: the last day ends at the club's midnight, which the reader counts.
        FROM public.employments e WHERE e.person_id = ${personId} AND (e.ends_on IS NULL OR e.ends_on >= current_date - 1)
      ), '[]'),
      'wards', coalesce((
        SELECT jsonb_agg(jsonb_build_object('personId', w.person_id, 'kind', w.kind, 'rights', w.rights)) FROM wards w
      ), '[]'),
      'guardians', coalesce((
        SELECT jsonb_agg(jsonb_build_object('personId', g.guardian_person_id, 'kind', g.kind))
        FROM public.guardianships g
        WHERE g.ward_person_id = ${personId} AND g.status = 'active' AND g.valid_to IS NULL
      ), '[]'),
      'wardMemberships', coalesce((
        SELECT jsonb_agg(jsonb_build_object('personId', m.person_id, 'clubId', m.club_id, 'status', m.status, 'membershipType', m.membership_type))
        FROM public.club_memberships m JOIN wards w ON w.person_id = m.person_id WHERE m.valid_to IS NULL
      ), '[]'),
      'wardGroups', coalesce((
        SELECT jsonb_agg(jsonb_build_object('personId', gm.person_id, 'clubId', gm.club_id, 'groupId', gm.group_id,
          'roleId', gm.role_id, 'function', gm.function, 'permissions', ${rolePermissions("gm")}, 'guest', gm.guest))
        FROM public.group_memberships gm JOIN wards w ON w.person_id = gm.person_id WHERE gm.valid_to IS NULL
      ), '[]')
    ) AS set`;
}

export interface GroupScopeRow {
  clubId: string;
  /** Ancestors, nearest first. */
  ancestorIds: string[];
  /** The ancestors that are sections: their leaders lead this group (P3.20, ADR 0069). */
  leadingAncestorIds: string[];
  groupKind: GroupKind;
  archived: boolean;
  ownersCanAppointCoOwners: boolean;
  /** A group for one occasion: the groups in it and below those (ADR 0101). */
  includes?: IncludedGroupRow[];
}

interface IncludedGroupRow {
  clubId: string;
  groupId: string;
  ancestorIds: string[];
  leadingAncestorIds: string[];
}

/**
 * The groups that take part in a group for one occasion, with what is above
 * each. Only asked for that kind: every other group pays nothing.
 */
const includedGroups = sql.raw(`CASE WHEN s.kind = 'occasion' THEN (
        SELECT coalesce(jsonb_agg(jsonb_build_object('clubId', s.club_id, 'groupId', y.group_id,
          'ancestorIds', y.ancestors, 'leadingAncestorIds', y.leading)), '[]')
        FROM (
          -- One pass over the ancestors: a subquery per group runs the row policies for each.
          SELECT x.group_id,
            coalesce(array_agg(u.ancestor_id ORDER BY u.depth)
              FILTER (WHERE u.ancestor_id IS NOT NULL), '{}') AS ancestors,
            coalesce(array_agg(u.ancestor_id ORDER BY u.depth)
              FILTER (WHERE ug.kind = 'section'), '{}') AS leading
          FROM (SELECT DISTINCT ga.group_id FROM public.group_occasion_groups o
            JOIN public.group_ancestors ga ON ga.club_id = o.club_id AND ga.ancestor_id = o.group_id
            WHERE o.occasion_id = s.id AND o.status = 'in') x
          LEFT JOIN public.group_ancestors u ON u.group_id = x.group_id AND u.depth > 0
          LEFT JOIN public.groups ug ON ug.id = u.ancestor_id
          GROUP BY x.group_id) y) END AS includes`);

/**
 * The group above, by its key. LIMIT 1 keeps PostgreSQL from joining the whole
 * groups table instead, which it does when it guesses that `up` has many rows;
 * these queries run for every request about a group.
 */
const parentGroup = sql.raw(`CROSS JOIN LATERAL (
        SELECT g.id, g.club_id, g.parent_group_id, g.archived_at, g.kind
        FROM public.groups g WHERE g.id = up.parent_group_id LIMIT 1) p`);

/**
 * A group's club and ancestor chain, as visible to the actor (groups of clubs
 * the actor has no relationship with are invisible: null).
 */
export async function loadGroupScope(tx: Tx, groupId: string): Promise<GroupScopeRow | null> {
  const { rows } = await tx.execute<{
    club_id: string;
    kind: GroupKind;
    ancestor_ids: string[];
    leading_ids: string[];
    archived: boolean;
    owners_can_appoint: boolean | null;
    includes: IncludedGroupRow[] | null;
  }>(sql`
    WITH RECURSIVE up AS (
      SELECT g.id, g.club_id, g.parent_group_id, g.archived_at, g.kind, 0 AS depth FROM public.groups g WHERE g.id = ${groupId}
      UNION ALL
      SELECT p.id, p.club_id, p.parent_group_id, p.archived_at, p.kind, up.depth + 1
      FROM up ${parentGroup}
    )
    SELECT s.club_id, s.kind, s.archived_at IS NOT NULL AS archived,
      coalesce((SELECT array_agg(a.id ORDER BY a.depth) FROM up a WHERE a.depth > 0), '{}') AS ancestor_ids,
      coalesce((SELECT array_agg(a.id ORDER BY a.depth) FROM up a
                WHERE a.depth > 0 AND a.kind = 'section'), '{}') AS leading_ids,
      (SELECT c.owners_can_appoint_co_owners FROM public.clubs c WHERE c.id = s.club_id) AS owners_can_appoint,
      ${includedGroups}
    FROM up s WHERE s.depth = 0`);
  const row = rows[0];
  if (!row) return null;
  return {
    clubId: row.club_id,
    ancestorIds: row.ancestor_ids,
    leadingAncestorIds: row.leading_ids,
    groupKind: row.kind,
    archived: row.archived,
    ownersCanAppointCoOwners: row.owners_can_appoint === true,
    ...(row.includes ? { includes: row.includes } : {}),
  };
}

/**
 * Several groups' scopes in one statement (invitations to up to 50 groups,
 * P1.15 A4); groups the actor cannot see are left out.
 */
export async function loadGroupScopes(
  tx: Tx,
  groupIds: readonly string[],
): Promise<Map<string, GroupScopeRow>> {
  if (groupIds.length === 0) return new Map();
  const { rows } = await tx.execute<{
    group_id: string;
    club_id: string;
    kind: GroupKind;
    ancestor_ids: string[];
    leading_ids: string[];
    archived: boolean;
    owners_can_appoint: boolean | null;
    includes: IncludedGroupRow[] | null;
  }>(sql`
    WITH RECURSIVE up AS (
      SELECT g.id AS start_id, g.id, g.club_id, g.parent_group_id, g.archived_at, g.kind, 0 AS depth
      FROM public.groups g WHERE g.id = ANY(${uuidArray(groupIds)})
      UNION ALL
      SELECT up.start_id, p.id, p.club_id, p.parent_group_id, p.archived_at, p.kind, up.depth + 1
      FROM up ${parentGroup}
    )
    SELECT s.id AS group_id, s.club_id, s.kind, s.archived_at IS NOT NULL AS archived,
      coalesce((SELECT array_agg(a.id ORDER BY a.depth) FROM up a
                WHERE a.start_id = s.start_id AND a.depth > 0), '{}') AS ancestor_ids,
      coalesce((SELECT array_agg(a.id ORDER BY a.depth) FROM up a
                WHERE a.start_id = s.start_id AND a.depth > 0 AND a.kind = 'section'), '{}') AS leading_ids,
      (SELECT c.owners_can_appoint_co_owners FROM public.clubs c WHERE c.id = s.club_id) AS owners_can_appoint,
      ${includedGroups}
    FROM up s WHERE s.depth = 0`);
  return new Map(
    rows.map((row) => [
      row.group_id,
      {
        clubId: row.club_id,
        ancestorIds: row.ancestor_ids,
        leadingAncestorIds: row.leading_ids,
        groupKind: row.kind,
        archived: row.archived,
        ownersCanAppointCoOwners: row.owners_can_appoint === true,
        ...(row.includes ? { includes: row.includes } : {}),
      },
    ]),
  );
}

export interface PersonGroupRow {
  personId: string;
  groupId: string;
  function: GroupFunction;
  roleId?: string;
  ancestorIds: string[];
  /** The ancestors that are sections (P3.20). */
  leadingAncestorIds?: string[];
}

/**
 * Open group memberships of the people in the transaction's club, with each
 * group's ancestors. Not in a group for one occasion: being called up there
 * together gives nobody access to a profile (ADR 0101 decision 12).
 */
export async function loadGroupsOfPeople(
  tx: Tx,
  clubId: string,
  personIds: readonly string[],
): Promise<PersonGroupRow[]> {
  if (personIds.length === 0) return [];
  const { rows } = await tx.execute<{
    person_id: string;
    group_id: string;
    function: GroupFunction;
    role_id: string;
    ancestor_ids: string[];
    leading_ids: string[];
  }>(sql`
    WITH RECURSIVE m AS (
      SELECT gm.person_id, gm.group_id, gm.function, gm.role_id FROM public.group_memberships gm
      WHERE gm.club_id = ${clubId} AND gm.valid_to IS NULL AND gm.person_id = ANY (${uuidArray(personIds)})
        AND NOT EXISTS (SELECT 1 FROM public.groups o WHERE o.id = gm.group_id AND o.kind = 'occasion')
    ), up AS (
      SELECT g.id AS start_id, g.parent_group_id AS next_id, NULL::uuid AS id, NULL::text AS kind
      FROM public.groups g
      WHERE g.id IN (SELECT group_id FROM m)
      UNION
      SELECT up.start_id, p.parent_group_id, p.id, p.kind FROM up JOIN public.groups p ON p.id = up.next_id
    )
    SELECT m.person_id, m.group_id, m.function, m.role_id,
      coalesce((SELECT array_agg(up.id) FROM up WHERE up.start_id = m.group_id AND up.id IS NOT NULL), '{}') AS ancestor_ids,
      coalesce((SELECT array_agg(up.id) FROM up
                WHERE up.start_id = m.group_id AND up.kind = 'section'), '{}') AS leading_ids
    FROM m`);
  return rows.map((r) => ({
    personId: r.person_id,
    groupId: r.group_id,
    function: r.function,
    roleId: r.role_id,
    ancestorIds: r.ancestor_ids,
    leadingAncestorIds: r.leading_ids,
  }));
}

export interface PersonInClubRow {
  memberNumber: number;
  sharedFields: string[];
  protected: boolean;
  membership: { status: MembershipStatus; membershipType: MembershipType } | null;
  /** Open contact consents in the club (P1.8a): who else may see the shared phone. */
  contactConsents?: ("contacts_group" | "contacts_club")[];
}

/** The person's profile in the transaction's club (null if they never were a member). */
export async function loadPersonInClub(
  tx: Tx,
  clubId: string,
  personId: string,
): Promise<PersonInClubRow | null> {
  const { rows } = await tx.execute<{
    member_number: number;
    shared_fields: string[];
    protected: boolean;
    membership: PersonInClubRow["membership"];
    contact_consents: ("contacts_group" | "contacts_club")[];
  }>(sql`
    SELECT cp.member_number, cp.shared_fields,
      ARRAY(SELECT k.purpose FROM public.consents k
            WHERE k.club_id = cp.club_id AND k.person_id = cp.person_id AND k.revoked_at IS NULL
              AND k.purpose IN ('contacts_group', 'contacts_club')
            ORDER BY k.purpose) AS contact_consents,
      cp.protected_identity_club OR coalesce(p.protected_identity, false) AS protected,
      (SELECT jsonb_build_object('status', m.status, 'membershipType', m.membership_type)
       FROM public.club_memberships m
       WHERE m.club_id = cp.club_id AND m.person_id = cp.person_id AND m.valid_to IS NULL) AS membership
    FROM public.club_profiles cp
    LEFT JOIN public.people p ON p.id = cp.person_id
    WHERE cp.club_id = ${clubId} AND cp.person_id = ${personId}`);
  const row = rows[0];
  if (!row) return null;
  return {
    memberNumber: row.member_number,
    sharedFields: row.shared_fields,
    protected: row.protected,
    membership: row.membership,
    contactConsents: row.contact_consents,
  };
}

/**
 * People with protected identity in the club (ADR 0022): the club flag, and
 * the global flag of members (anyone with a profile), guardians of members
 * and join applicants: everyone the club can reach.
 */
export async function loadProtectedSet(tx: Tx, clubId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ id: string }>(protectedSetQuery(clubId));
  return rows.map((r) => r.id);
}

/**
 * A club's picture rules (P3.3, ADR 0061): the setting and country, and the
 * members with a club picture or a hidden common one (a partial index).
 */
export async function loadPictureRules(
  tx: Tx,
  clubId: string,
): Promise<{
  hideMinors: boolean;
  country: string;
  timeZone: string;
  rows: { personId: string; pictureId: string | null; hiddenPictureId: string | null }[];
}> {
  const { rows: clubs } = await tx.execute<{
    hide_minor_pictures: boolean;
    country: string;
    time_zone: string;
  }>(sql`
    SELECT hide_minor_pictures, country, time_zone FROM public.clubs WHERE id = ${clubId}`);
  const { rows } = await tx.execute<{
    person_id: string;
    picture_id: string | null;
    hidden_picture_id: string | null;
  }>(sql`
    SELECT cp.person_id, cp.picture_id, cp.hidden_picture_id FROM public.club_profiles cp
    WHERE cp.club_id = ${clubId} AND (cp.picture_id IS NOT NULL OR cp.hidden_picture_id IS NOT NULL)`);
  return {
    hideMinors: clubs[0]?.hide_minor_pictures === true,
    country: clubs[0]?.country ?? "",
    timeZone: clubs[0]?.time_zone ?? "UTC",
    rows: rows.map((r) => ({
      personId: r.person_id,
      pictureId: r.picture_id,
      hiddenPictureId: r.hidden_picture_id,
    })),
  };
}

/** The statement of loadProtectedSet (partial indexes on the protected flags). */
export function protectedSetQuery(clubId: string) {
  return sql`
    SELECT cp.person_id AS id FROM public.club_profiles cp
    WHERE cp.club_id = ${clubId} AND cp.protected_identity_club
    UNION
    SELECT p.id FROM public.people p
    WHERE p.protected_identity AND (
      EXISTS (SELECT 1 FROM public.club_profiles cp WHERE cp.club_id = ${clubId} AND cp.person_id = p.id)
      OR EXISTS (
        SELECT 1 FROM public.guardianships g
        JOIN public.club_profiles cp ON cp.club_id = ${clubId} AND cp.person_id = g.ward_person_id
        WHERE g.guardian_person_id = p.id AND g.status = 'active' AND g.valid_to IS NULL
      )
      OR EXISTS (
        SELECT 1 FROM public.join_requests jr
        WHERE jr.club_id = ${clubId} AND p.id IN (jr.person_id, jr.requested_by_person_id)
      )
    )`;
}

export async function loadHandoverScope(
  tx: Tx,
  handoverId: string,
): Promise<{ clubId: string; fromPersonId: string; toPersonId: string } | null> {
  const { rows } = await tx.execute<{
    club_id: string;
    from_person_id: string;
    to_person_id: string;
  }>(
    sql`SELECT club_id, from_person_id, to_person_id FROM public.club_manager_handovers WHERE id = ${handoverId}`,
  );
  const row = rows[0];
  return row
    ? { clubId: row.club_id, fromPersonId: row.from_person_id, toPersonId: row.to_person_id }
    : null;
}

/**
 * An administrator suspension request (P1.15 A3) and the club's number of
 * administrators who count, read as a system job in the club's context (the
 * confirmer may be an operator without access to the club).
 */
export async function loadSuspensionScope(
  tx: Tx,
  clubId: string,
  suspensionId: string,
): Promise<{
  targetPersonId: string;
  requestedByPersonId: string;
  administrators: number;
} | null> {
  const { rows } = await tx.execute<{
    target_person_id: string;
    requested_by_person_id: string;
    administrators: number;
  }>(sql`
    SELECT s.target_person_id, s.requested_by_person_id,
      (SELECT count(*) FILTER (WHERE a.counts) FROM app.club_administrators(s.club_id) a)::int
        AS administrators
    FROM public.administrator_suspensions s
    WHERE s.id = ${suspensionId} AND s.club_id = ${clubId}`);
  const row = rows[0];
  return row
    ? {
        targetPersonId: row.target_person_id,
        requestedByPersonId: row.requested_by_person_id,
        administrators: row.administrators,
      }
    : null;
}

/**
 * The person a family resource is about, as visible to the actor (P1.3): the
 * ward of a guardianship or guardian invitation, the kept person of a merge.
 */
export async function loadFamilyResourcePerson(
  tx: Tx,
  kind: "guardianship" | "invitation" | "merge",
  id: string,
): Promise<string | null> {
  const query =
    kind === "guardianship"
      ? sql`SELECT ward_person_id AS person_id FROM public.guardianships WHERE id = ${id}`
      : kind === "invitation"
        ? sql`SELECT ward_person_id AS person_id FROM public.guardian_invitations WHERE id = ${id}`
        : sql`SELECT kept_person_id AS person_id FROM public.people_merges WHERE id = ${id}`;
  const { rows } = await tx.execute<{ person_id: string }>(query);
  return rows[0]?.person_id ?? null;
}

/** The club and groups of an activity or series (app.activity_scope; insider_read outside a club). */
export async function loadEventScope(
  tx: Tx,
  eventId: string,
): Promise<{
  clubId: string;
  audience: "groups" | "club";
  status: string;
  groupIds: string[];
} | null> {
  const { rows } = await tx.execute<{
    club_id: string;
    audience: "groups" | "club";
    status: string;
    group_ids: string[];
  }>(sql`SELECT club_id, audience, status, group_ids FROM app.event_scope(${eventId}::uuid)`);
  const row = rows[0];
  return row
    ? { clubId: row.club_id, audience: row.audience, status: row.status, groupIds: row.group_ids }
    : null;
}

export async function loadActivityScope(
  tx: Tx,
  ids: { activityId?: string; seriesId?: string },
): Promise<{
  clubId: string;
  groupIds: string[];
  reachedIds: string[];
  calledUp: string[];
} | null> {
  const activityId = ids.activityId ?? null;
  // In the same statement (P2.10): of the actor and their wards, those called
  // up to the activity or whose call-up was taken back (own_read policies).
  const { rows } = await tx.execute<{
    club_id: string;
    group_ids: string[];
    reached_ids: string[];
    called_up: string[];
  }>(sql`
    SELECT s.club_id, s.group_ids, s.reached_ids,
      CASE WHEN ${activityId}::uuid IS NULL THEN '{}'::uuid[] ELSE ARRAY(
        SELECT i.person_id FROM public.activity_invitees i WHERE i.activity_id = ${activityId}::uuid
          AND i.person_id = ANY ((SELECT app.self_and_wards())::uuid[])
        UNION
        SELECT r.person_id FROM public.activity_callup_revocations r
        WHERE r.activity_id = ${activityId}::uuid
          AND r.person_id = ANY ((SELECT app.self_and_wards())::uuid[])) END AS called_up
    FROM app.activity_scope(${activityId}::uuid, ${ids.seriesId ?? null}::uuid) s`);
  const row = rows[0];
  return row
    ? {
        clubId: row.club_id,
        groupIds: row.group_ids,
        reachedIds: row.reached_ids,
        calledUp: row.called_up,
      }
    : null;
}

/**
 * A folder or file of the archive for its policies (P2.2): its group and
 * whether the audience that applies includes the person (or a ward); for a
 * file also through a notice it is attached to (part B). Read in
 * the club as a system read; deleted ones do not exist. IDs only.
 */
export async function loadDocumentScope(
  tx: Tx,
  ids: { folderId: string } | { documentId: string },
  personId: string,
): Promise<{ folderId: string; groupId: string | null; inAudience: boolean } | null> {
  const { rows } = await tx.execute<{
    folder_id: string;
    group_id: string | null;
    in_audience: boolean;
  }>(
    "folderId" in ids
      ? sql`
          SELECT f.id AS folder_id, f.group_id,
            app.audience_includes(app.folder_audience(f.id), ${personId}::uuid) AS in_audience
          FROM public.document_folders f
          WHERE f.id = ${ids.folderId}::uuid AND f.deleted_at IS NULL`
      : sql`
          SELECT d.folder_id, d.group_id,
            app.document_readable(d.id, ${personId}::uuid) AS in_audience
          FROM public.documents d
          WHERE d.id = ${ids.documentId}::uuid AND d.deleted_at IS NULL`,
  );
  const row = rows[0];
  return row
    ? { folderId: row.folder_id, groupId: row.group_id, inAudience: row.in_audience }
    : null;
}

/**
 * An announcement for its policies (P2.3): its group, writer, and whether
 * the person (or a ward whose link receives messages) reads it. System read
 * in the club.
 */
export async function loadAnnouncementScope(
  tx: Tx,
  announcementId: string,
  personId: string,
): Promise<{
  groupId: string | null;
  inAudience: boolean;
  createdByPersonId: string | null;
} | null> {
  const { rows } = await tx.execute<{
    group_id: string | null;
    in_audience: boolean;
    created_by_person_id: string | null;
  }>(sql`
    SELECT a.group_id, a.created_by_person_id,
      app.announcement_readable(a.id, ${personId}::uuid) AS in_audience
    FROM public.announcements a WHERE a.id = ${announcementId}::uuid`);
  const row = rows[0];
  return row
    ? {
        groupId: row.group_id,
        inAudience: row.in_audience,
        createdByPersonId: row.created_by_person_id,
      }
    : null;
}

/**
 * A chat for its policies (P2.1): kind, visibility, state, groups, whether
 * children are active members, and which of the given people (the actor and
 * their wards) are members. Read in the chat's club as a system read; IDs only.
 */
export async function loadChatScope(
  tx: Tx,
  chatId: string,
  personIds: readonly string[],
): Promise<{
  chatKind: "channel" | "direct";
  visibility: "open" | "closed" | null;
  archived: boolean;
  createdByPersonId: string | null;
  defaultForGroupId: string | null;
  leadersOfGroupId: string | null;
  groupIds: string[];
  hasChildren: boolean;
  members: { personId: string; status: "active" | "offered" }[];
} | null> {
  const { rows } = await tx.execute<{
    kind: StoredChatKind;
    visibility: "open" | "closed" | null;
    archived: boolean;
    created_by_person_id: string | null;
    default_for_group_id: string | null;
    leaders_of_group_id: string | null;
    group_ids: string[];
    has_children: boolean;
    members: { personId: string; status: "active" | "offered" }[] | null;
  }>(sql`
    SELECT s.kind, s.visibility, s.archived, s.created_by_person_id, s.default_for_group_id,
      s.group_ids, s.has_children,
      (SELECT c.leaders_of_group_id FROM public.chats c WHERE c.id = ${chatId}) AS leaders_of_group_id,
      (SELECT jsonb_agg(jsonb_build_object('personId', cm.person_id, 'status', cm.status))
       FROM public.chat_members cm
       WHERE cm.chat_id = ${chatId} AND cm.status <> 'left'
         AND cm.person_id = ANY(${uuidArray(personIds)})) AS members
    FROM app.chat_scope(${chatId}::uuid) s`);
  const row = rows[0];
  // A development plan's conversation has its own addresses: here there is none (P3.41).
  if (!row || row.kind === "development") return null;
  return {
    chatKind: row.kind,
    visibility: row.visibility,
    archived: row.archived,
    createdByPersonId: row.created_by_person_id,
    defaultForGroupId: row.default_for_group_id,
    leadersOfGroupId: row.leaders_of_group_id,
    groupIds: row.group_ids,
    hasChildren: row.has_children,
    members: row.members ?? [],
  };
}

/** A programme's groups (P2.9), or null when it is not in the current club. */
export async function loadProgrammeScope(tx: Tx, programmeId: string): Promise<string[] | null> {
  const { rows } = await tx.execute<{ group_ids: string[] }>(sql`
    SELECT coalesce(array_agg(g.group_id ORDER BY g.group_id)
      FILTER (WHERE g.group_id IS NOT NULL), '{}') AS group_ids
    FROM public.programmes p LEFT JOIN public.programme_groups g ON g.programme_id = p.id
    WHERE p.id = ${programmeId}::uuid
    GROUP BY p.id`);
  return rows[0]?.group_ids ?? null;
}

/** A programme template's group (P2.9), or null when it is not in the current club. */
export async function loadProgrammeTemplateScope(
  tx: Tx,
  templateId: string,
): Promise<{ groupId: string | null } | null> {
  const { rows } = await tx.execute<{ group_id: string | null }>(sql`
    SELECT group_id FROM public.programme_templates WHERE id = ${templateId}::uuid`);
  return rows[0] ? { groupId: rows[0].group_id } : null;
}

/** A payment request's people (P3.6), or null when it is not in the club. */
export async function loadPaymentRequestScope(
  tx: Tx,
  clubId: string,
  requestId: string,
): Promise<{ personId: string; payerPersonId: string | null } | null> {
  const { rows } = await tx.execute<{ person_id: string; payer_person_id: string | null }>(sql`
    SELECT person_id, payer_person_id FROM public.payment_requests
    WHERE id = ${requestId}::uuid AND club_id = ${clubId}::uuid`);
  return rows[0] ? { personId: rows[0].person_id, payerPersonId: rows[0].payer_person_id } : null;
}

/** Who asked a question about personal data and who gets it now (P3.31), or null when it is not in the club. */
export async function loadPrivacyCaseScope(
  tx: Tx,
  clubId: string,
  caseId: string,
): Promise<{
  askedByPersonId: string | null;
  subjectPersonId: string | null;
  handlers: string[];
} | null> {
  const { rows } = await tx.execute<{
    asked_by_person_id: string | null;
    subject_person_id: string | null;
    handlers: string[];
  }>(sql`
    SELECT c.asked_by_person_id, c.subject_person_id,
      app.privacy_case_handlers(c.handled_by, c.asked_by_person_id, c.subject_person_id,
        d.contacts, d.managers, d.chairs) AS handlers
    FROM public.privacy_cases c, app.privacy_case_duty(${clubId}::uuid) d
    WHERE c.id = ${caseId}::uuid AND c.club_id = ${clubId}::uuid`);
  const row = rows[0];
  return row
    ? {
        askedByPersonId: row.asked_by_person_id,
        subjectPersonId: row.subject_person_id,
        handlers: row.handlers,
      }
    : null;
}

/** An invoice's payer and the people on its lines (P3.7), or null when it is not in the club. */
export async function loadInvoiceScope(
  tx: Tx,
  clubId: string,
  invoiceId: string,
): Promise<{ payerPersonId: string; personIds: string[] } | null> {
  const { rows } = await tx.execute<{ payer_person_id: string; person_ids: string[] | null }>(sql`
    SELECT i.payer_person_id,
      (SELECT array_agg(DISTINCT l.person_id) FROM public.fee_invoice_lines l
        WHERE l.invoice_id = i.id) AS person_ids
    FROM public.fee_invoices i
    WHERE i.id = ${invoiceId}::uuid AND i.club_id = ${clubId}::uuid`);
  const row = rows[0];
  return row ? { payerPersonId: row.payer_person_id, personIds: row.person_ids ?? [] } : null;
}

/** A team cash desk by ID or by its group (P3.8), with the group's ancestors. */
export async function loadCashDeskScope(
  tx: Tx,
  clubId: string,
  by: { deskId: string } | { groupId: string },
): Promise<{
  deskId: string;
  group: { clubId: string; groupId: string; ancestorIds: string[]; leadingAncestorIds: string[] };
  sharesSummary: boolean;
  receiptFolderId: string | null;
  status: "active" | "closed";
} | null> {
  const { rows } = await tx.execute<{
    id: string;
    group_id: string;
    shares_summary: boolean;
    receipt_folder_id: string | null;
    status: "active" | "closed";
    ancestor_ids: string[];
    leading_ids: string[];
  }>(sql`
    WITH RECURSIVE desk AS (
      SELECT d.id, d.group_id, d.shares_summary, d.receipt_folder_id, d.status
      FROM public.cash_desks d
      WHERE d.club_id = ${clubId}::uuid
        AND ${"deskId" in by ? sql`d.id = ${by.deskId}::uuid` : sql`d.group_id = ${by.groupId}::uuid`}),
    up AS (
      SELECT g.id, g.parent_group_id, g.kind, 0 AS depth FROM public.groups g
      WHERE g.id = (SELECT group_id FROM desk)
      UNION ALL
      SELECT p.id, p.parent_group_id, p.kind, up.depth + 1
      FROM up JOIN public.groups p ON p.id = up.parent_group_id WHERE up.depth < 20)
    SELECT d.id, d.group_id, d.shares_summary, d.receipt_folder_id, d.status,
      coalesce((SELECT array_agg(a.id::text ORDER BY a.depth) FROM up a WHERE a.depth > 0),
        '{}'::text[]) AS ancestor_ids,
      coalesce((SELECT array_agg(a.id::text ORDER BY a.depth) FROM up a
                WHERE a.depth > 0 AND a.kind = 'section'), '{}'::text[]) AS leading_ids
    FROM desk d`);
  const row = rows[0];
  if (!row) return null;
  return {
    deskId: row.id,
    group: {
      clubId,
      groupId: row.group_id,
      ancestorIds: row.ancestor_ids,
      leadingAncestorIds: row.leading_ids,
    },
    sharesSummary: row.shares_summary,
    receiptFolderId: row.receipt_folder_id,
    status: row.status,
  };
}

/** A booking request's club and renter (P3.15) by its ID or one of its bookings, or null. */
export async function loadBookingRequestScope(
  tx: Tx,
  by: { requestId: string } | { bookingId: string },
): Promise<{
  requestId: string;
  clubId: string;
  groupId: string | null;
  renterPersonId: string | null;
} | null> {
  const { rows } = await tx.execute<{
    id: string;
    club_id: string;
    group_id: string | null;
    renter_person_id: string | null;
  }>(sql`
    SELECT id, club_id, group_id, renter_person_id FROM public.booking_requests
    WHERE id = ${
      "requestId" in by
        ? sql`${by.requestId}::uuid`
        : sql`(SELECT request_id FROM public.bookings WHERE id = ${by.bookingId}::uuid)`
    }`);
  const row = rows[0];
  return row
    ? {
        requestId: row.id,
        clubId: row.club_id,
        groupId: row.group_id,
        renterPersonId: row.renter_person_id,
      }
    : null;
}

/** A post on the public page (P3.11 part B): its club, team and writer. */
export async function loadPublicPostScope(
  tx: Tx,
  postId: string,
): Promise<{
  clubId: string;
  groupId: string | null;
  authorPersonId: string | null;
  reach: PostReach;
  sectionId: string | null;
  readable: boolean;
  reported: boolean;
} | null> {
  const { rows } = await tx.execute<{
    club_id: string;
    group_id: string | null;
    author_person_id: string | null;
    reach: PostReach;
    section_id: string | null;
    readable: boolean;
    reported: boolean;
  }>(sql`SELECT * FROM app.post_access(${postId}::uuid)`);
  const row = rows[0];
  return row
    ? {
        clubId: row.club_id,
        groupId: row.group_id,
        authorPersonId: row.author_person_id,
        reach: row.reach,
        sectionId: row.section_id,
        readable: row.readable,
        reported: row.reported,
      }
    : null;
}

/** A forum, and that of a thread or a post, to the caller (P3.42 part B): app.forum_facts. */
export interface ForumScope {
  forumId: string;
  threadId: string | null;
  kind: "product" | "subject";
  birthDate: string | null;
  reached: boolean;
  seen: boolean;
  open: boolean;
  moderates: boolean;
  mine: boolean;
  stop: ForumStop | null;
  /** Only of a forum on another subject, and only to its members. */
  chat?: "off" | "on" | "joined" | null;
}
export async function loadForumScope(
  tx: Tx,
  ids: Record<"forumId" | "threadId" | "postId", string | undefined>,
): Promise<ForumScope | null> {
  const { rows } = await tx.execute<{ scope: ForumScope | null }>(sql`
    SELECT app.forum_facts(${ids.forumId ?? null}::uuid, ${ids.threadId ?? null}::uuid,
      ${ids.postId ?? null}::uuid) AS scope`);
  return rows[0]?.scope ?? null;
}

/** An activity's or a film's facts for the caller (P4.1): app.film_scope. */
export interface FilmScopeRow {
  clubId: string;
  activityId: string;
  calledUp: string[];
  facts: FilmFactsRow | null;
  birthDate: string | null;
  /** The activity's groups the caller is in now, guests left out. */
  memberOf: string[];
  film: { id: string; mine: boolean; reported: boolean } | null;
}
export async function loadFilmScope(
  tx: Tx,
  ids: { activityId: string } | { filmId: string },
): Promise<FilmScopeRow | null> {
  const activityId = "activityId" in ids ? ids.activityId : null;
  const filmId = "filmId" in ids ? ids.filmId : null;
  const { rows } = await tx.execute<{ scope: FilmScopeRow | null }>(
    sql`SELECT app.film_scope(${activityId}::uuid, ${filmId}::uuid) AS scope`,
  );
  return rows[0]?.scope ?? null;
}

/** A payment's request and people (P3.6), or null when it is not in the club. */
export async function loadPaymentScope(
  tx: Tx,
  clubId: string,
  paymentId: string,
): Promise<{ requestId: string; personId: string; payerPersonId: string | null } | null> {
  const { rows } = await tx.execute<{
    request_id: string;
    person_id: string;
    payer_person_id: string | null;
  }>(sql`
    SELECT p.request_id, r.person_id, r.payer_person_id
    FROM public.payments p JOIN public.payment_requests r ON r.id = p.request_id
    WHERE p.id = ${paymentId}::uuid AND p.club_id = ${clubId}::uuid`);
  const row = rows[0];
  return row
    ? { requestId: row.request_id, personId: row.person_id, payerPersonId: row.payer_person_id }
    : null;
}

const OWN_TRAINING = {
  workout: sql`public.workouts`,
  programme: sql`public.training_programmes`,
  // One that its owner has deleted and a report between friends keeps is not there.
  media: sql`(SELECT * FROM public.training_media WHERE gone_at IS NULL)`,
};

/** A copy of what a leader or a friend gave (P3.38), and whether a report hides it. */
const GIVEN_TRAINING = {
  workout: sql`false AS given, false AS hidden`,
  programme: sql`(w.given_origin_id IS NOT NULL OR w.friend_origin_id IS NOT NULL) AS given,
    coalesce(coalesce(w.given_origin_id, w.friend_origin_id)
      = ANY (app.given_origins_held()), false) AS hidden`,
  media: sql`false AS given, w.id = ANY (app.training_media_held()) AS hidden`,
};

/**
 * Whose workout, programme, or picture or film for one it is, their birth
 * date and their parents and legal guardians now (P3.25, P3.38).
 */
export async function loadTrainingScope(
  tx: Tx,
  what: keyof typeof OWN_TRAINING,
  id: string,
): Promise<{
  personId: string;
  birthDate: string | null;
  guardianIds: string[];
  given: boolean;
  hidden: boolean;
} | null> {
  const { rows } = await tx.execute<{
    given: boolean;
    hidden: boolean;
    person_id: string;
    birth_date: string | null;
    guardian_ids: string[];
  }>(sql`
    SELECT w.person_id, p.birth_date::text AS birth_date, ARRAY(
      SELECT g.guardian_person_id FROM public.guardianships g
      WHERE g.ward_person_id = w.person_id AND g.status = 'active' AND g.valid_to IS NULL
        AND g.kind IN ('parent', 'legal_guardian')) AS guardian_ids, ${GIVEN_TRAINING[what]}
    FROM ${OWN_TRAINING[what]} w JOIN public.people p ON p.id = w.person_id
    WHERE w.id = ${id}::uuid`);
  const row = rows[0];
  return row
    ? {
        personId: row.person_id,
        birthDate: row.birth_date,
        guardianIds: row.guardian_ids,
        given: row.given,
        hidden: row.hidden,
      }
    : null;
}

/** What decides who reads a plan (P3.41); null: there is none. */
export async function loadDevelopmentPlanScope(
  tx: Tx,
  planId: string,
): Promise<{
  clubId: string;
  personId: string;
  birthDate: string | null;
  ended: boolean;
  closed: boolean;
  personYes: boolean;
  guardianYes: boolean;
  guardianIds: string[];
  chatId: string | null;
  teams: { groupId: string; chosenAt: string; on: boolean; participates: boolean }[];
} | null> {
  const { rows } = await tx.execute<{
    facts: Awaited<ReturnType<typeof loadDevelopmentPlanScope>>;
  }>(sql`SELECT app.development_plan_facts(${planId}::uuid) AS facts`);
  return rows[0]?.facts ?? null;
}

/** What a person has chosen for a team and one of their workouts (P3.25 part D). */
export interface SharedWorkoutScopeRow {
  clubId: string;
  personId: string;
  birthDate: string | null;
  teamOpen: boolean;
  participates: boolean;
  facts: Omit<ShareFacts, "guardianDecides">;
}

/** Null: they share nothing with the team, or there is no such workout. */
export async function loadSharedWorkoutScope(
  tx: Tx,
  groupId: string,
  workoutId: string,
): Promise<SharedWorkoutScopeRow | null> {
  type Choice = { kinds: ShareKind[]; byGuardian: boolean };
  const { rows } = await tx.execute<{
    facts:
      | (Omit<SharedWorkoutScopeRow, "facts"> & {
          startedAt: string;
          otherClub: boolean;
          share: Choice & { scope: "chosen" | "all"; since: string | null };
          choice: (Omit<Choice, "kinds"> & { shared: boolean; kinds: ShareKind[] | null }) | null;
        })
      | null;
  }>(sql`SELECT app.shared_workout_facts(${groupId}::uuid, ${workoutId}::uuid) AS facts`);
  const found = rows[0]?.facts;
  if (!found) return null;
  const { startedAt, otherClub, share, choice, ...rest } = found;
  return {
    ...rest,
    facts: {
      startedAt: new Date(startedAt),
      otherClub,
      share: { ...share, since: share.since === null ? null : new Date(share.since) },
      choice,
    },
  };
}

/** A friend's workout and the two friends, as they are now (P3.25 part E). */
export interface FriendWorkoutScopeRow {
  friendId: string;
  readerBirthDate: string | null;
  friendBirthDate: string | null;
  guardianIds: string[];
  young: boolean;
  friendship: Omit<FriendshipFacts, "ages">;
  share: FriendShareFacts;
}

/** Null: the two are not friends, or there is no such workout. */
export async function loadFriendWorkoutScope(
  tx: Tx,
  readerId: string,
  workoutId: string,
): Promise<FriendWorkoutScopeRow | null> {
  const { rows } = await tx.execute<{
    facts:
      | (Omit<FriendWorkoutScopeRow, "friendship" | "share"> &
          Omit<FriendshipFacts, "ages"> &
          Omit<FriendShareFacts, "since" | "startedAt"> & {
            since: string | null;
            startedAt: string;
          })
      | null;
  }>(sql`SELECT app.friend_workout_facts(${readerId}::uuid, ${workoutId}::uuid) AS facts`);
  const found = rows[0]?.facts;
  if (!found) return null;
  const { friendId, readerBirthDate, friendBirthDate, guardianIds, young } = found;
  return {
    friendId,
    readerBirthDate,
    friendBirthDate,
    guardianIds,
    young,
    friendship: {
      protectedIdentity: found.protectedIdentity,
      byCode: found.byCode,
      teamInCommon: found.teamInCommon,
      bothAgreed: found.bothAgreed,
    },
    share: {
      scope: found.scope,
      since: found.since === null ? null : new Date(found.since),
      choice: found.choice,
      startedAt: new Date(found.startedAt),
      clubSession: found.clubSession,
    },
  };
}

/** A programme that a leader gave, and whom of the viewer and their children it is for (P3.38 part B). */
export interface GivenProgrammeScopeRow extends GivenProgrammeFacts {
  clubId: string;
  groupId: string;
  authorId: string;
  people: { personId: string; birthDate: string | null }[];
}

export async function loadGivenProgrammeScope(
  tx: Tx,
  id: string,
  viewerId: string,
): Promise<GivenProgrammeScopeRow | null> {
  const { rows } = await tx.execute<{ facts: GivenProgrammeScopeRow | null }>(
    sql`SELECT app.given_programme_facts(${id}::uuid, ${viewerId}::uuid) AS facts`,
  );
  return rows[0]?.facts ?? null;
}

/** Whose names the leaders of these groups for one occasion no longer get, with the groups they left through. */
export async function loadWithheld(
  tx: Tx,
  occasionIds: readonly string[],
): Promise<{ personId: string; groupIds: string[] }[]> {
  const { rows } = await tx.execute<{ person_id: string; group_ids: string[] }>(sql`
    SELECT person_id, group_ids FROM app.occasion_withheld(${uuidArray(occasionIds)})`);
  return rows.map((r) => ({ personId: r.person_id, groupIds: r.group_ids }));
}

/** A programme between friends and the two, as they are now (P3.38 part C). */
export interface FriendProgrammeScopeRow extends Omit<FriendshipFacts, "ages"> {
  giver: { personId: string; birthDate: string | null; guardianIds: string[] };
  friend: { personId: string; birthDate: string | null; guardianIds: string[] };
  young: boolean;
  takenBack: boolean;
  offered: boolean;
  hidden: boolean;
  copied: boolean;
}
/** Null: there is none, or the two are not friends. */
export async function loadFriendProgrammeScope(
  tx: Tx,
  id: string,
): Promise<FriendProgrammeScopeRow | null> {
  const { rows } = await tx.execute<{ facts: FriendProgrammeScopeRow | null }>(
    sql`SELECT app.friend_programme_facts(${id}::uuid) AS facts`,
  );
  return rows[0]?.facts ?? null;
}
