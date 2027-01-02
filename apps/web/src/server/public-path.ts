// SPDX-License-Identifier: AGPL-3.0-only
// The addresses of the clubs' public pages (P3.11, ADR 0077), without
// anything the proxy should not load.

/** Set by the proxy only: the page is a public one, a club's or the shared training content's. */
export const PUBLIC_PAGE_HEADER = "x-laganda-public-page";

/** Set by the proxy: the requested path and query, for the server components. */
export const PATH_HEADER = "x-laganda-path";

export const isPublicPagePath = (pathname: string): boolean =>
  pathname === "/c" || pathname.startsWith("/c/") || isPublicTrainingPath(pathname);

/** What clubs share with everyone (P3.13 part D, ADR 0078): one list for the installation. */
export const isPublicTrainingPath = (pathname: string): boolean =>
  pathname === "/training" || pathname.startsWith("/training/");

/** The pages with a form, "Anmäl innehåll" and "Fråga om dina uppgifter": the only ones that may post. */
export const isPublicFormPath = (pathname: string): boolean =>
  /^\/c\/[^/]+\/(report|privacy\/ask)$/.test(pathname);

/** Where a club's page is on this site. The one place that knows (P3.11b gives clubs more). */
export const publicPath = (slug: string, page = ""): string =>
  `/c/${encodeURIComponent(slug)}${page ? `/${page}` : ""}`;

/** An address within the club's pages ("teams/f2017"). */
export type PublicLinks = (page?: string, query?: Record<string, string>) => string;

/**
 * The club's page as it will be, for those who set it up: a page of its own
 * that the settings show in a frame, so that they do not carry it (ADR 0077).
 * The only page that may be framed, and only by this site (security-headers.ts).
 */
export const sitePreviewPath = (clubId: string): string => `/clubs/${clubId}/public-site/preview`;
export const isSitePreviewPath = (pathname: string): boolean =>
  /^\/clubs\/[0-9a-f-]{36}\/public-site\/preview$/.test(pathname);
/** The same as a pattern for next.config.ts, which gives it other headers. */
export const SITE_PREVIEW_SOURCE = "/clubs/:clubId/public-site/preview";
