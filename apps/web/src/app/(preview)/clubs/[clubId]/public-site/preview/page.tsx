// SPDX-License-Identifier: AGPL-3.0-only
// The club's public home page as it will be with what is chosen now, also
// while the page is off (P3.11, ADR 0077): from the same code as the page
// itself. The settings show it in a frame (public-site/layout.tsx), so that
// they do not carry it, and it is fetched when it is looked at. Only for those
// who manage the page; search engines are told to stay away, and nothing but
// this site may frame it (server/security-headers.ts).
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { PublicFrame, PublicHome } from "../../../../../../components/public-site.tsx";
import {
  getMyClubs,
  getMyPermissions,
  getPublicSitePreview,
  getPublicSiteSettings,
  requireSession,
} from "../../../../../../server/data.ts";
import { publicPath } from "../../../../../../server/public-path.ts";

type Props = { params: Promise<{ clubId: string }> };

export async function generateMetadata() {
  return {
    title: (await getTranslations())("publicSiteAdmin.preview.title"),
    robots: { index: false, follow: false },
  };
}

export default async function PublicSitePreviewPage({ params }: Props) {
  const { clubId } = await params;
  await requireSession();
  const permissions = await getMyPermissions(clubId);
  if (!(permissions.permissions as readonly string[]).includes("club.public_pages.manage"))
    forbidden();
  const [t, settings, preview, clubs] = await Promise.all([
    getTranslations("publicSiteAdmin"),
    getPublicSiteSettings(clubId),
    getPublicSitePreview(clubId),
    getMyClubs(),
  ]);
  if (!preview) return <p className="p-4 text-sm text-muted">{t("preview.none")}</p>;
  const links = (page?: string) => publicPath(settings.slug, page);
  const look = clubs.clubs.find((c) => c.club.id === clubId)?.club.look;
  return (
    // Read, not used: its links lead to a page that may be off.
    <div inert className="flex flex-1 flex-col">
      <PublicFrame
        site={preview}
        links={links}
        logoUrl={settings.logoUrl}
        headerUrl={look?.headerPicture?.large}
        preview
      >
        <PublicHome site={preview} links={links} />
      </PublicFrame>
    </div>
  );
}
