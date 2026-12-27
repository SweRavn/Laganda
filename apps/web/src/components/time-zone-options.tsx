// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The select of `TimeZoneSelect` with its 400 zones. The browser makes the
// list itself, as the server did, instead of getting it twice (as HTML and
// in the page's data: 7 KB of the page's 150). The server's HTML is kept as
// it came: their names for a zone may differ a little.

/** The zones by region ("Europe" → ["Europe/Oslo", ...]); UTC under "Etc". */
function zonesByRegion(value: string): Map<string, string[]> {
  const zones = new Set([...Intl.supportedValuesOf("timeZone"), "UTC"]);
  // A saved zone this browser has under another name stays chosen.
  if (value) zones.add(value);
  const regions = new Map<string, string[]>();
  for (const zone of zones) {
    const region = zone.includes("/") ? zone.slice(0, zone.indexOf("/")) : "Etc";
    regions.set(region, [...(regions.get(region) ?? []), zone]);
  }
  return regions;
}

/** "Stockholm (CET)": the city and the zone's short name in the viewer's language. */
function zoneLabel(zone: string, locale: string): string {
  const city = (zone.split("/").pop() ?? zone).replaceAll("_", " ");
  let name: string | undefined;
  try {
    name = new Intl.DateTimeFormat(locale, { timeZone: zone, timeZoneName: "shortGeneric" })
      .formatToParts(new Date())
      .find((p) => p.type === "timeZoneName")?.value;
  } catch {
    // A saved zone this browser does not know: its city will do.
  }
  return name && name !== city ? `${city} (${name})` : city;
}

const escape = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
const option = (value: string, label: string, chosen: string) =>
  `<option value="${escape(value)}"${value === chosen ? " selected" : ""}>${escape(label)}</option>`;

/** The choices as HTML: "The club's time zone" (empty) first, then the zones by region. */
export function timeZoneOptions(props: {
  value: string;
  locale: string;
  clubOption?: string | undefined;
  other: string;
}): string {
  const { value, locale, clubOption, other } = props;
  const first = clubOption ? option("", clubOption, value) : "";
  const groups = [...zonesByRegion(value)].map(([region, zones]) => {
    const label = escape(region === "Etc" ? other : region);
    const options = zones.map((zone) => option(zone, zoneLabel(zone, locale), value)).join("");
    return `<optgroup label="${label}">${options}</optgroup>`;
  });
  return first + groups.join("");
}

export function TimeZoneOptions({
  id,
  name,
  required,
  className,
  testId,
  ...options
}: Parameters<typeof timeZoneOptions>[0] & {
  id: string;
  name: string;
  required?: boolean | undefined;
  className: string;
  testId?: string | undefined;
}) {
  return (
    <select
      id={id}
      name={name}
      required={required}
      className={className}
      data-testid={testId}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: timeZoneOptions(options) }}
    />
  );
}
