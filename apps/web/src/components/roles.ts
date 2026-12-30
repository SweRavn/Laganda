// SPDX-License-Identifier: AGPL-3.0-only
// Club-defined roles (P1.15 A2) in the web app: a role's name in the
// viewer's language (the club's own name, or the catalogue's for a template
// role) and a permission's texts from the message catalogue.
import { enumKey, groupFunctionName, ownRoleName } from "@laganda/i18n";
import {
  type GroupKind,
  type GroupProfile,
  PERMISSION_AREAS,
  PERMISSION_CATALOGUE,
  type RolePermission,
  roleSuits,
} from "@laganda/shared";

/** next-intl's typed translator, or any translator (keys are built here). */
type Translate = (key: never, values?: never) => string;
const tr = (t: Translate, key: string, values?: Record<string, string | number>) =>
  t(key as never, values as never);

export interface NamedRole {
  scope: "club" | "group";
  templateKey: string | null;
  names: { sv?: string | undefined; en?: string | undefined; nb?: string | undefined } | null;
}

export function roleName(t: Translate, locale: string, role: NamedRole): string {
  const own = ownRoleName(locale, role.names);
  if (own) return own;
  if (role.templateKey) {
    return tr(t, enumKey(role.scope === "club" ? "roles" : "functions", role.templateKey));
  }
  return tr(t, "rolesAdmin.ownRole");
}

type GroupRole = Omit<NamedRole, "scope"> & { id: string; guest?: boolean | undefined };

/** The roles one chooses among in a group: those that suit what it does (ADR 0093), with their names there. */
export const groupRoleOptions = (
  t: Translate,
  locale: string,
  profile: GroupProfile | undefined,
  roles: readonly GroupRole[],
  /** One that is chosen already stays in the list. */
  current?: string,
): { id: string; name: string }[] =>
  roles
    .filter((r) => r.id === current || roleSuits(profile, r))
    .map((r) => ({
      id: r.id,
      name:
        r.templateKey && !r.names
          ? groupFunctionName(t as never, profile, r.templateKey)
          : roleName(t, locale, { ...r, scope: "group" }),
    }));

/** A temporary group takes leaders and guests only: its players come with their teams (ADR 0101). */
export const rolesGivenIn = <
  T extends { guest?: boolean | undefined; permissions: readonly string[] },
>(
  kind: GroupKind,
  roles: readonly T[],
): T[] =>
  roles.filter(
    (r) => kind !== "occasion" || r.guest === true || !r.permissions.includes("group.participate"),
  );

const keyOf = (permission: string) => permission.replaceAll(".", "_");

export const permissionName = (t: Translate, permission: string) =>
  tr(t, `permissionCatalogue.permissions.${keyOf(permission)}.name`);
/** Permissions sorted by their name in the viewer's language (P2.7b: "Who can …?"). */
export function byPermissionName<T extends { permission: string }>(
  t: Translate,
  locale: string,
  items: readonly T[],
): T[] {
  const collator = new Intl.Collator(locale, { sensitivity: "base" });
  return items
    .map((item) => ({ item, name: permissionName(t, item.permission) }))
    .sort((a, b) => collator.compare(a.name, b.name))
    .map((x) => x.item);
}

export const permissionDescription = (t: Translate, permission: string) =>
  tr(t, `permissionCatalogue.permissions.${keyOf(permission)}.description`);
export const permissionExample = (t: Translate, permission: string) =>
  tr(t, `permissionCatalogue.permissions.${keyOf(permission)}.example`);

export const isSensitive = (permission: string): boolean => {
  const entry = PERMISSION_CATALOGUE[permission as RolePermission];
  return entry?.kind === "role" && entry.sensitive;
};

/** The role permissions a role of the scope may hold, grouped by area in catalogue order. */
export function permissionsByArea(
  scope: "club" | "group",
): { area: string; permissions: string[] }[] {
  return PERMISSION_AREAS.map((area) => ({
    area,
    permissions: Object.entries(PERMISSION_CATALOGUE)
      .filter(
        ([, e]) =>
          e.kind === "role" && e.area === area && (scope === "club" || e.scope === "group"),
      )
      .map(([p]) => p),
  })).filter((a) => a.permissions.length > 0);
}

/** A role's permissions in one sentence: the first few names, "and N more". */
export function roleSummary(t: Translate, permissions: readonly string[], shown = 3): string {
  if (permissions.length === 0) return tr(t, "rolesAdmin.noPermissions");
  const names = permissions.slice(0, shown).map((p) => permissionName(t, p));
  const rest = permissions.length - shown;
  return rest > 0
    ? `${names.join(", ")} ${tr(t, "rolesAdmin.summaryMore", { count: rest })}`
    : names.join(", ");
}

/** An area's name ("Medlemmar", "Ekonomi", ...). */
export const areaName = (t: Translate, area: string) => tr(t, `permissionCatalogue.areas.${area}`);
