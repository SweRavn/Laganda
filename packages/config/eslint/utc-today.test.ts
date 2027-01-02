// SPDX-License-Identifier: AGPL-3.0-only
import { RuleTester } from "eslint";
import { describe, it } from "vitest";

import { noUtcToday } from "./utc-today.js";

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const ruleTester = new RuleTester({ languageOptions: { ecmaVersion: 2023, sourceType: "module" } });
const errors = [{ messageId: "today" }];

ruleTester.run("no-utc-today", noUtcToday, {
  valid: [
    "const today = localDate(this.now(), club.timeZone);",
    "const today = defaultToday();",
    // Arithmetic on what is already a day.
    "const next = new Date(Date.parse(`${day}T00:00:00Z`) + DAY).toISOString().slice(0, 10);",
    "const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); d.toISOString().slice(0, 10);",
    "const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();",
    // An instant, whole.
    "const at = new Date().toISOString();",
    "const stamp = now.toISOString().slice(11, 16);",
    // A stored instant's day is another question (whose day it was).
    "const on = row.createdAt.toISOString().slice(0, 10);",
  ],
  invalid: [
    { code: "const today = new Date().toISOString().slice(0, 10);", errors },
    { code: "const today = now.toISOString().slice(0, 10);", errors },
    { code: "const today = this.now().toISOString().slice(0, 10);", errors },
    { code: "const today = new Date(Date.now()).toISOString().slice(0, 10);", errors },
    { code: "const today = new Date(now).toISOString().split('T')[0];", errors },
    { code: "const soon = new Date(Date.now() + 7 * DAY).toISOString().slice(0, 10);", errors },
    { code: "const soon = new Date(now.getTime() + 7 * DAY).toISOString().slice(0, 10);", errors },
    { code: "const month = new Date().toISOString().slice(0, 7);", errors },
    { code: "const year = new Date().getUTCFullYear();", errors },
    { code: "const year = now.getUTCFullYear() - 18;", errors },
    { code: "const first = now.getUTCDate() === 1;", errors },
    { code: "const year = new Date().getFullYear();", errors },
    { code: "const age = today.getUTCFullYear() - born;", errors },
  ],
});
