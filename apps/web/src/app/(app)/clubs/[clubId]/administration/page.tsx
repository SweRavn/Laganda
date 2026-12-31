// SPDX-License-Identifier: AGPL-3.0-only
// The club's administration in one place (P2.7c): members and roles, the club
// and what it does, activities and places, money, tools, and privacy and logs.
// Each link only for those who hold its permission
// (components/administration.ts); the pages themselves check again. A row has
// a mark only when something there waits to be read (P3.33 part F).
import { LinkRows } from "@laganda/ui/links";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ADMINISTRATION_PERMISSIONS,
  administrationFor,
} from "../../../../../components/administration.ts";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import {
  getEntitlements,
  getMe,
  getMyClubs,
  getWatchUnreadCount,
} from "../../../../../server/data.ts";

type Props = { params: Promise<{ clubId: string }> };

export async function generateMetadata() {
  return { title: (await getTranslations())("administration.title") };
}

export default async function AdministrationPage({ params }: Props) {
  const { clubId } = await params;
  const [t, mine, entitlements, me] = await Promise.all([
    getTranslations(),
    getMyClubs(),
    getEntitlements(clubId),
    getMe(),
  ]);
  const club = mine.clubs.find((c) => c.club.id === clubId);
  const permissions: readonly string[] = club?.permissions ?? [];
  if (!club || !permissions.some((p) => ADMINISTRATION_PERMISSIONS.has(p))) notFound();
  const sections = administrationFor(permissions, (feature) =>
    feature === "billing"
      ? entitlements?.billingEnabled === true
      : feature === "myTraining" || feature === "trainingFriends" || feature === "developmentPlans"
        ? me[feature] === true
        : entitlements?.features[feature] === true,
  );
  // Watches (P3.19): the unread news as a badge on its entry.
  const unreadWatches = permissions.includes("club.watches.read")
    ? await getWatchUnreadCount(clubId)
    : null;
  const badges: Record<string, string | undefined> = unreadWatches
    ? { watches: unreadWatches >= 100 ? t("watches.manyUnread") : String(unreadWatches) }
    : {};

  return (
    <div className="space-y-6" data-testid="administration">
      <PageHeading helpTopic="club.administration">{t("administration.title")}</PageHeading>
      <p className="text-sm text-muted">{t("administration.intro")}</p>
      <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
        {sections.map((section) => (
          <section
            key={section.key}
            aria-labelledby={`admin-${section.key}`}
            className="min-w-0 space-y-2"
            data-testid={`administration-${section.key}`}
          >
            <h2 id={`admin-${section.key}`} className="font-semibold">
              {t(section.title)}
            </h2>
            <LinkRows
              items={section.links.map((l) => ({
                key: l.key,
                href: `/clubs/${clubId}${l.path}`,
                label: t(l.label),
                hint: l.tabs.map((tab) => t(tab)).join(" · "),
                end: badges[l.key] ? (
                  <span
                    className="rounded-full bg-accent px-1.5 text-xs text-accent-fg"
                    aria-label={t("watches.unreadCount", { count: unreadWatches ?? 0 })}
                    data-testid={`administration-badge-${l.key}`}
                  >
                    {badges[l.key]}
                  </span>
                ) : null,
                testId: `administration-link-${l.key}`,
              }))}
            />
          </section>
        ))}
      </div>
    </div>
  );
}
