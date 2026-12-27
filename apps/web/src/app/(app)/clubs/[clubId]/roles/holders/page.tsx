// SPDX-License-Identifier: AGPL-3.0-only
// Who may do something (P1.15 A2): choose a permission, then the people holding a permission in the
// club, through which roles and in how many groups. Names through the person
// presenter; keyset-paginated.
import { isRolePermission } from "@laganda/shared";
import { PersonName } from "@laganda/ui";
import { LinkButton } from "@laganda/ui/links";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { inputClass, secondaryButtonClass } from "../../../../../../components/action-form.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import {
  byPermissionName,
  permissionDescription,
  permissionName,
  roleName,
} from "../../../../../../components/roles.ts";
import {
  getClub,
  getClubRoles,
  getPermissionCatalogue,
  getPermissionHolders,
} from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("rolesAdmin.whoCan") };
}

/** The choice itself, on its own page: the list is long, and few come to the roles for it. */
async function ChoosePermission({ clubId }: { clubId: string }) {
  const [t, locale, club, catalogue] = await Promise.all([
    getTranslations(),
    getLocale(),
    getClub(clubId),
    getPermissionCatalogue(),
  ]);
  const entries = byPermissionName(
    t,
    locale,
    catalogue.items.filter((e) => e.kind === "role"),
  );
  return (
    <div className="space-y-6" data-testid="permission-choose">
      <PageHeading helpTopic="roles.holders">{t("rolesAdmin.whoCan")}</PageHeading>
      <p>{t("rolesAdmin.whoCanHint")}</p>
      <form
        method="get"
        action={`/clubs/${club.id}/roles/holders`}
        className="flex flex-wrap items-end gap-2"
      >
        <select
          name="permission"
          className={`${inputClass} max-w-md`}
          aria-label={t("rolesAdmin.whoCan")}
        >
          {entries.map((e) => (
            <option key={e.permission} value={e.permission}>
              {permissionName(t, e.permission)}
            </option>
          ))}
        </select>
        <button type="submit" className={secondaryButtonClass}>
          {t("rolesAdmin.whoCanButton")}
        </button>
      </form>
    </div>
  );
}

export default async function PermissionHoldersPage({ params, searchParams }: Props) {
  const [{ clubId }, query] = await Promise.all([params, searchParams]);
  const permission = typeof query.permission === "string" ? query.permission : "";
  if (!permission) return <ChoosePermission clubId={clubId} />;
  if (!isRolePermission(permission)) notFound();
  const cursor = typeof query.cursor === "string" ? query.cursor : null;
  const [t, locale, club, roles, page] = await Promise.all([
    getTranslations(),
    getLocale(),
    getClub(clubId),
    getClubRoles(clubId),
    getPermissionHolders(clubId, permission, cursor),
  ]);
  const byId = new Map(roles.items.map((r) => [r.id, r]));
  return (
    <div className="space-y-6" data-testid="permission-holders">
      <PageHeading helpTopic="roles.holders">
        {t("rolesAdmin.holdersTitle", { permission: permissionName(t, permission) })}
      </PageHeading>
      <p>{permissionDescription(t, permission)}</p>
      {page.items.length === 0 ? (
        <p>{t("rolesAdmin.holdersNone")}</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
          {page.items.map((h) => (
            <li key={h.person.id} className="flex flex-wrap items-center gap-2 px-4 py-3">
              <PersonName
                person={h.person}
                href={`/people/${h.person.id}?clubId=${club.id}`}
                protectedLabel={t("protected.tooltip")}
              />
              <span className="text-sm text-muted">
                {t("rolesAdmin.holdersVia", {
                  roles: h.roleIds
                    .map((id) => byId.get(id))
                    .filter((r) => r !== undefined)
                    .map((r) => roleName(t, locale, r))
                    .join(", "),
                })}
                {h.groupIds.length > 0
                  ? ` · ${t("rolesAdmin.holdersGroups", { count: h.groupIds.length })}`
                  : ""}
              </span>
            </li>
          ))}
        </ul>
      )}
      {page.nextCursor ? (
        <LinkButton
          href={`/clubs/${club.id}/roles/holders?permission=${encodeURIComponent(permission)}&cursor=${page.nextCursor}`}
        >
          {t("rolesAdmin.more")}
        </LinkButton>
      ) : null}
    </div>
  );
}
