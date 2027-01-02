// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from "vitest";

import { linkAddress } from "./links.ts";

it.each([
  ["example.org/regler", "https://example.org/regler"],
  ["http://example.org", "https://example.org/"],
  [" https://example.org/a ", "https://example.org/a"],
  ["a@example.org", "mailto:a@example.org"],
  ["mailto:a@example.org", "mailto:a@example.org"],
])("reads %s as an address", (typed, href) => expect(linkAddress(typed)).toBe(href));

it.each(["", "inte en adress", "javascript:alert(1)", "file:///etc/passwd", "data:text/html,x"])(
  "has no link for %s",
  (typed) => expect(linkAddress(typed)).toBeNull(),
);
