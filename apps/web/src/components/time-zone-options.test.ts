// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { timeZoneOptions } from "./time-zone-options.tsx";

const base = { locale: "sv", other: "Annat" };

describe("the time zones to choose from", () => {
  it("are grouped by region, with the saved one chosen", () => {
    const html = timeZoneOptions({ ...base, value: "Europe/Stockholm" });
    expect(html).toContain('<optgroup label="Europe">');
    expect(html).toContain('<optgroup label="Annat"><option value="UTC"');
    expect(html.match(/ selected>[^<]*/g)).toEqual([expect.stringContaining("Stockholm")]);
  });

  it("start with the club's time zone, chosen when nothing is saved", () => {
    const html = timeZoneOptions({ ...base, value: "", clubOption: 'A "club" <b>' });
    expect(html).toMatch(/^<option value="" selected>A &quot;club&quot; &lt;b><\/option>/);
    expect(html.match(/ selected>/g)).toHaveLength(1);
  });

  it("keep a saved zone the browser does not list", () => {
    const html = timeZoneOptions({ ...base, value: "Europe/Nowhere_Else" });
    expect(html).toContain('<option value="Europe/Nowhere_Else" selected>Nowhere Else</option>');
  });
});
