// SPDX-License-Identifier: AGPL-3.0-only
// The history, the audit log and the vouchers say what happened in words:
// never a job's name, a table's column or a stored value as it is.

import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { catalogues, SUPPORTED_LOCALES } from "@laganda/i18n";
import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";

import { voucherSource } from "./accounting.tsx";
import { fieldNames, jobName, resourceName, type Tr } from "./history-list.tsx";

const ROOT = join(import.meta.dirname, "../../../..");
const sources = globSync("apps/{api,worker}/src/**/*.ts", { cwd: ROOT })
  .filter((file) => !/\.test\.ts$|\/testing\//.test(file))
  .map((file) => readFileSync(join(ROOT, file), "utf8"))
  .join("\n");
const found = (pattern: RegExp) => [...new Set([...sources.matchAll(pattern)].map((m) => m[1]!))];

/** Work in the whole installation, never in one club's history. */
const INSTALLATION =
  /^(app-updates|auth|authz|dev|entitlements|history|hosting|ops|outbox|roles|sessions|shared-content|test_server):/;

describe.each(SUPPORTED_LOCALES)("in %s", (locale) => {
  const t = createTranslator({ locale, messages: catalogues[locale] }) as unknown as Tr;

  it("names what every job in a club works with", () => {
    const jobs = found(/withSystem\(\s*["`]([a-z_-]+:[a-z_-]+)/g);
    expect(jobs).toContain("notifications:response_reminders");
    expect(jobs.filter((job) => !INSTALLATION.test(job) && jobName(t, job) === null)).toEqual([]);
  });

  it("names what made every voucher", () => {
    const made = found(
      /\bsource: "((?:cash_desk|duty_buyout|expense|fee|payment|accounting)[a-z_.]*)"/g,
    );
    expect(made).toContain("fee_invoice_run");
    const other = voucherSource(t, "something_new");
    expect(other).toBe(t("accounting.voucher.sources.other"));
    expect(made.filter((source) => voucherSource(t as never, source) === other)).toEqual([]);
  });

  it("falls back to a word, never to the key", () => {
    expect(jobName(t, "something_new:run")).toBeNull();
    expect(jobName(t, undefined)).toBeNull();
    expect(resourceName(t, "something_new")).toBe(t("history.otherRecord"));
    expect(fieldNames(t, [{ labelKey: null }, { labelKey: "x.y" }])).toEqual([
      t("history.otherField"),
    ]);
  });
});
