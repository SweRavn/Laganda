// SPDX-License-Identifier: AGPL-3.0-only
// "Webbplats", the contacts (P3.11, ADR 0077): whom a visitor can write to
// or call, by the task somebody has in the club or under a name of their own.
import { getLocale, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../components/action-form.tsx";
import { FormError } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { sectionClass, siteManager } from "../../../../../../components/public-site-settings.tsx";
import { roleName } from "../../../../../../components/roles.ts";
import {
  getClubRolesIfAllowed,
  getPublicContactSettings,
  getPublicSiteSettings,
} from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("publicSiteAdmin.contacts.title") };
}

export default async function PublicSiteContactsPage({ params, searchParams }: Props) {
  const [{ clubId }, query] = await Promise.all([params, searchParams]);
  const [t, tAll, locale] = await Promise.all([
    getTranslations("publicSiteAdmin"),
    getTranslations(),
    getLocale(),
    siteManager(clubId),
  ]);
  const [settings, contacts, roles] = await Promise.all([
    getPublicSiteSettings(clubId),
    getPublicContactSettings(clubId),
    getClubRolesIfAllowed(clubId),
  ]);
  const club = <input type="hidden" name="clubId" value={clubId} />;
  const shownGroups = settings.groups.filter((g) => g.shown);
  const groupName = (id: string | null) => settings.groups.find((g) => g.id === id)?.name ?? null;
  const roleItems = roles?.items ?? [];

  return (
    <>
      {/* Across both columns; below it the settings, and beside them the page as it will be (layout.tsx). */}
      <div className="col-span-full min-w-0 space-y-2">
        <PageHeading helpTopic="public-site.club">{t("title")}</PageHeading>
        <FormError code={query.error} />
      </div>
      <div className="min-w-0 space-y-6">
        <section aria-labelledby="site-contacts" className={sectionClass}>
          <h2 id="site-contacts" className="text-lg font-semibold">
            {t("contacts.title")}
          </h2>
          <p className="text-sm">{t("contacts.text")}</p>
          {contacts.items.length > 0 ? (
            <ul className="divide-y divide-border">
              {contacts.items.map((c) => (
                <li
                  key={c.id}
                  className="flex flex-wrap items-center gap-3 py-2"
                  data-testid="contact-row"
                >
                  <div className="min-w-0 flex-1">
                    <p>
                      {c.label ??
                        (c.role
                          ? roleName(tAll, locale, {
                              scope: c.groupId ? "group" : "club",
                              templateKey: c.role.key,
                              names: c.role.names,
                            })
                          : "")}
                      {groupName(c.groupId) ? (
                        <span className="text-muted"> · {groupName(c.groupId)}</span>
                      ) : null}
                    </p>
                    <p className="text-sm break-words text-muted">
                      {[c.email, c.phone].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <ActionForm action="public-contact-remove">
                    {club}
                    <input type="hidden" name="contactId" value={c.id} />
                    <button type="submit" className={secondaryButtonClass}>
                      {t("contacts.remove")}
                    </button>
                  </ActionForm>
                </li>
              ))}
            </ul>
          ) : null}
          <ActionForm action="public-contact-add" className="space-y-3" testId="contact-add">
            {club}
            <input
              type="hidden"
              name="position"
              value={Math.max(0, ...contacts.items.map((c) => c.position)) + 1}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              {roleItems.length > 0 ? (
                <label className="block space-y-1 text-sm">
                  <span>{t("contacts.role")}</span>
                  <select name="roleId" defaultValue="" className={inputClass}>
                    <option value="">{t("contacts.noRole")}</option>
                    {(["club", "group"] as const).map((scope) => (
                      <optgroup key={scope} label={t(`contacts.scopes.${scope}`)}>
                        {roleItems
                          .filter((r) => r.scope === scope)
                          .map((r) => (
                            <option key={r.id} value={r.id}>
                              {roleName(tAll, locale, r)}
                            </option>
                          ))}
                      </optgroup>
                    ))}
                  </select>
                </label>
              ) : null}
              <label className="block space-y-1 text-sm">
                <span>{t("contacts.label")}</span>
                <input
                  name="label"
                  maxLength={60}
                  className={inputClass}
                  data-testid="contact-label"
                />
              </label>
              <label className="block space-y-1 text-sm">
                <span>{t("contacts.group")}</span>
                <select name="groupId" defaultValue="" className={inputClass}>
                  <option value="">{t("contacts.wholeClub")}</option>
                  {shownGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1 text-sm">
                <span>{t("contacts.email")}</span>
                <input
                  type="email"
                  name="email"
                  maxLength={254}
                  className={inputClass}
                  data-testid="contact-email"
                />
              </label>
              <label className="block space-y-1 text-sm">
                <span>{t("contacts.phone")}</span>
                <input type="tel" name="phone" maxLength={30} className={inputClass} />
              </label>
            </div>
            <button type="submit" className={buttonClass} data-testid="contact-save">
              {t("contacts.add")}
            </button>
          </ActionForm>
        </section>
      </div>
    </>
  );
}
