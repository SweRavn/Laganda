// SPDX-License-Identifier: AGPL-3.0-only
// What the login page says about a login that did not get through. The reason
// is a code in the address, and is never shown: one we do not know gets the
// general text.

const ERRORS = {
  rate_limited: "login.rateLimited",
  not_configured: "login.notConfigured",
  // Used, left for too long, or started in another browser.
  stale: "login.errors.stale",
  state: "login.errors.stale",
  expired: "login.errors.stale",
  token: "login.errors.stale",
  unavailable: "login.errors.unavailable",
  cookies: "login.errors.cookies",
  logout: "login.errors.logout",
  email_taken: "login.errors.emailTaken",
  verified_email_required: "login.errors.notConfirmed",
  account_deleted: "login.errors.accountDeleted",
} as const;

const NOTICES = {
  // The address was confirmed, but not in the browser that is waiting for it.
  confirmed: "login.notices.confirmed",
  // Done on the login pages with no login waiting, such as a new password.
  done: "login.notices.done",
  // "Start again" with nothing to go on with.
  stopped: "login.notices.stopped",
} as const;

type Texts<T> = T[keyof T];

export const loginErrorText = (code: string): Texts<typeof ERRORS> | "login.failed" =>
  Object.hasOwn(ERRORS, code) ? ERRORS[code as keyof typeof ERRORS] : "login.failed";

export const loginNoticeText = (code: string): Texts<typeof NOTICES> | null =>
  Object.hasOwn(NOTICES, code) ? NOTICES[code as keyof typeof NOTICES] : null;
