// SPDX-License-Identifier: AGPL-3.0-only
import { solutionPlace } from "@laganda/help";
import { catalogues, SUPPORTED_LOCALES } from "@laganda/i18n";
import { describe, expect, it } from "vitest";

import { loginErrorText, loginNoticeText } from "./login-message.ts";
import { solution } from "./solutions.ts";

const text = (locale: (typeof SUPPORTED_LOCALES)[number], key: string) =>
  key
    .split(".")
    .reduce<unknown>((at, part) => (at as Record<string, unknown>)[part], catalogues[locale]);

describe("what the login page says", () => {
  it("has a text for every reason, and never shows the reason itself", () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const code of [
        "rate_limited",
        "not_configured",
        "state",
        "expired",
        "token",
        "stale",
        "unavailable",
        "cookies",
        "logout",
        "email_taken",
        "verified_email_required",
        "account_deleted",
      ]) {
        expect(loginErrorText(code), code).not.toBe("login.failed");
        expect(text(locale, loginErrorText(code)), code).toEqual(expect.any(String));
      }
      for (const code of ["confirmed", "done", "stopped"])
        expect(text(locale, loginNoticeText(code)!), code).toEqual(expect.any(String));
      for (const code of ["api_418", "<b>", "constructor", "__proto__"])
        expect(loginErrorText(code)).toBe("login.failed");
      expect(loginNoticeText("constructor")).toBeNull();
    }
  });

  it("leads to a solution that exists", () => {
    expect(solutionPlace("cannot-log-in")).toBe("problems/cannot-log-in");
    for (const locale of SUPPORTED_LOCALES)
      expect(solution(locale, "cannot-log-in")).not.toBeNull();
  });
});
