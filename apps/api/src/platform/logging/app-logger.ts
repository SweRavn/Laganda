// SPDX-License-Identifier: AGPL-3.0-only
// The application's logger for the modules' services (issue 59): provided
// once for the whole app, injected in the module files. A log line holds IDs
// and codes, never an error itself: its message may quote what a person wrote.

import { isDomainError } from "../domain/domain-error.ts";

export const APP_LOGGER = Symbol("APP_LOGGER");

const CODE = /^[A-Za-z0-9_.]{1,64}$/;

/** What may be logged of an error: its code (a domain error's, the database's or Node's), or its kind. */
export function errorCode(error: unknown): string {
  if (isDomainError(error)) return error.code;
  for (let e = error; e instanceof Error; e = e.cause) {
    const code = "code" in e ? e.code : null;
    if (typeof code === "string" && CODE.test(code)) return code;
    if (!(e.cause instanceof Error)) return CODE.test(e.name) ? e.name : "unexpected";
  }
  return "unexpected";
}
