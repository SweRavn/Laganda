// SPDX-License-Identifier: AGPL-3.0-only
// "Webbplats" (P3.11, ADR 0077): the settings of the club's public page are
// four parts with a tab each (components/sections.ts), and beside every one
// of them the page as it will be. The preview is a page of its own in a
// frame: it is fetched when it is looked at, and again when a choice that it
// shows has been changed, so the settings do not carry it (docs/performance.md).
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { getPublicContactSettings, getPublicSiteSettings } from "../../../../../server/data.ts";
import { previewAddress } from "../../../../../server/public-preview.ts";

export default async function PublicSiteSettingsLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ clubId: string }>;
}) {
  const { clubId } = await params;
  // The pages read the same, once for the request; they say who may not.
  const [t, settings, contacts] = await Promise.all([
    getTranslations("publicSiteAdmin.preview"),
    getPublicSiteSettings(clubId),
    getPublicContactSettings(clubId),
  ]);
  const address = previewAddress(settings, contacts.items);
  return (
    <div className="grid items-start gap-6 xl:grid-cols-2">
      {/* The heading across both columns, then the part's settings (its page.tsx). */}
      {children}
      <section
        aria-labelledby="site-preview"
        className="min-w-0 space-y-2 xl:sticky xl:top-4"
        data-testid="site-preview"
      >
        <h2 id="site-preview" className="text-lg font-semibold">
          {t("title")}
        </h2>
        <p className="text-sm text-muted">{t("text")}</p>
        {/* A new frame for new choices, not a new address in the old one: that would be a step
            for the browser's back button. Its height is an attribute: it needs no class. */}
        <iframe
          key={address}
          src={address}
          title={t("title")}
          loading="lazy"
          height={640}
          className="w-full rounded-lg border border-border"
          data-testid="site-preview-frame"
        />
      </section>
    </div>
  );
}
