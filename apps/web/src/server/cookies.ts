// SPDX-License-Identifier: AGPL-3.0-only
// Cookie names and attributes. __Host- cookies are Secure, Path=/ and bound
// to this host (no Domain), so subdomains cannot set or read them.

export const SESSION_COOKIE = "__Host-session";
/** Readable by the page's script, which sends it back as X-CSRF-Token (double submit). */
export const CSRF_COOKIE = "__Host-csrf";
/** Binds a login flow (state) to the browser that started it. */
export const FLOW_COOKIE = "__Host-auth-flow";
/** A login was just started again by itself (2 minutes), so that it happens once. */
export const LOGIN_AGAIN_COOKIE = "__Host-login-again";
/** Adding a second factor on Zitadel's page: where to continue after it (30 minutes). */
export const SECOND_FACTOR_COOKIE = "__Host-second-factor";
/** The one-time link or code of a new invitation, for its page (2 minutes, that path only). */
export const INVITATION_SECRET_COOKIE = "ca-invitation";
/** The URL of a new or regenerated calendar subscription, for /me/calendar (2 minutes, that path only). */
export const CALENDAR_URL_COOKIE = "ca-calendar-feed";

/** The link the other club answers with (P4.1), for the films' page (5 minutes, that path only). */
export const FILM_LINK_COOKIE = "ca-film-link";

/** Links for teams outside to answer about another match time (P3.42 D), for that match's page (5 minutes, that path only). */
export const MATCH_MOVE_LINKS_COOKIE = "ca-match-move-links";

export const sessionCookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "lax",
  path: "/",
} as const;

export const csrfCookieOptions = { ...sessionCookieOptions, httpOnly: false } as const;

/**
 * How long a login may take: a new account waits for its email, and for
 * whoever reads it, perhaps tomorrow (seconds; the cookie, and the flow in
 * Valkey). After that one still gets in, but not to where one was going.
 */
export const LOGIN_FLOW_SECONDS = 24 * 3600;

export const flowCookieOptions = { ...sessionCookieOptions, maxAge: LOGIN_FLOW_SECONDS } as const;

export const loginAgainCookieOptions = { ...sessionCookieOptions, maxAge: 120 } as const;

export const secondFactorCookieOptions = { ...sessionCookieOptions, maxAge: 1800 } as const;
