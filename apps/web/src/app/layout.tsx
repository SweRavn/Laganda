// SPDX-License-Identifier: AGPL-3.0-only
import "../i18n/types.ts";

import { buttonClass } from "@laganda/ui/links";
import type { Viewport } from "next";
import { headers } from "next/headers";
import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { ClientTextsProvider } from "../components/client-texts.tsx";
import { EarlySubmits } from "../components/early-submits.tsx";
import { Footer } from "../components/footer.tsx";
import { FrameLater } from "../components/frame-later.tsx";
import { PageSheet } from "../components/page-sheet.tsx";
import { colourPair, isPlainLook, lookClass, lookHref } from "../server/club-look.ts";
import { isTestServer } from "../server/config.ts";
import { getPageLook } from "../server/context.ts";
import { currentPath, getMe, getSession } from "../server/data.ts";
import { isHelpPath } from "../server/help-path.ts";
import { builtSheets, sheetOf } from "../server/page-sheets.ts";
import { isPublicPage } from "../server/public-pages.ts";
import { isSitePreviewPath } from "../server/public-path.ts";

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: { default: t("common.appName"), template: `%s · ${t("common.appName")}` } };
}

/** To the edges of the screen, so that the bar of a phone reaches its bottom (globals.css). */
export const viewport: Viewport = { viewportFit: "cover" };

/** The preview of a club's public page, in a frame inside its settings: the page alone. */
const isFramed = async (): Promise<boolean> =>
  isSitePreviewPath(new URL(await currentPath(), "https://internal.invalid").pathname);

async function theme(): Promise<"light" | "dark" | undefined> {
  // A club's public page (P3.11): its own colours on white, and nobody's session.
  if ((await isPublicPage()) || (await isFramed())) return "light";
  if (!(await getSession())) return undefined;
  try {
    const preference = (await getMe()).preferences.theme;
    return preference === "light" || preference === "dark" ? preference : undefined;
  } catch {
    return undefined;
  }
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const [locale, t, dataTheme, publicPage, framed] = await Promise.all([
    getLocale(),
    getTranslations(),
    theme(),
    isPublicPage(),
    isFramed(),
  ]);
  builtSheets();
  // The framed page has the public page's colours, not the member pages'.
  const look = framed ? null : await getPageLook();
  const colours = look && !isPlainLook(look) ? colourPair(look) : null;
  // Nothing of the frame around a member page: no footer, no cookie, no form.
  const alone = publicPage || framed;
  // The request's own policy, from proxy.ts.
  const nonce = /'nonce-([^']+)'/.exec((await headers()).get("content-security-policy") ?? "")?.[1];
  // Client components get translated texts from the server, never the
  // catalogues (they stay out of the browser bundle).
  const texts = {
    errorTitle: t("errors.generic.title"),
    errorText: t("errors.generic.text"),
    errorReference: t.raw("errors.reference") as string,
    retry: t("common.retry"),
    copyErrorId: t("forms.copyWhat", { what: t("forms.errorId") }),
    copied: t("forms.copied"),
  };
  return (
    <html lang={locale} data-theme={dataTheme} className={colours ? lookClass(colours) : undefined}>
      {/* The club's colours (ADR 0092). In the head, so nothing is painted before they are there. */}
      {colours ? <link rel="stylesheet" href={lookHref(colours)} precedence="club" /> : null}
      <body className="flex min-h-dvh flex-col bg-bg text-fg antialiased">
        <PageSheet name={sheetOf(await currentPath())} />
        {/* A public page has no form that posts (ADR 0077). */}
        {alone ? null : <EarlySubmits nonce={nonce} />}
        {framed ? null : (
          <a
            href="#main"
            className={`${buttonClass} sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50`}
          >
            {t("common.skipToContent")}
          </a>
        )}
        {isTestServer() && !framed ? (
          <p
            className="border-b border-border bg-surface px-4 py-2 text-center text-sm font-semibold"
            data-testid="test-server"
          >
            {t("common.testServer")}
          </p>
        ) : null}
        <ClientTextsProvider texts={texts}>{children}</ClientTextsProvider>
        {/* The public pages have a footer of their own and set no cookie (ADR 0077). */}
        {alone ? null : (
          <>
            <Footer />
            <FrameLater timeZone={!isHelpPath(await currentPath())} />
          </>
        )}
      </body>
    </html>
  );
}
