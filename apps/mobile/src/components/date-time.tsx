// SPDX-License-Identifier: AGPL-3.0-only
// A point in time in the club's (or the viewer's) time zone. The zone is
// named, and the viewer's own time added, only when their clocks differ at
// that moment (P3.33), as on the web.

import { type TextStyle } from "react-native";
import { useTimeZone } from "use-intl";

import { useFormatter } from "../i18n/use-formatter.ts";
import { useTheme } from "../theme.ts";
import { Text } from "./text.tsx";

export function DateTime({
  value,
  timeZone,
  style,
}: {
  value: string | Date;
  /** The zone the time belongs to, e.g. the club's; defaults to the viewer's. */
  timeZone?: string;
  style?: TextStyle;
}) {
  const format = useFormatter();
  const viewerZone = useTimeZone() ?? "UTC";
  const theme = useTheme();
  const date = typeof value === "string" ? new Date(value) : value;
  const zone = timeZone ?? viewerZone;
  const at = (timeZone: string) =>
    format.dateTime(date, { dateStyle: "medium", timeStyle: "short", timeZone });
  // Oslo's clock is Stockholm's: nothing to say.
  const differs = at(zone) !== at(viewerZone);
  // The zone's name cannot be combined with timeStyle.
  const withZone = (timeZone: string) =>
    format.dateTime(date, {
      hour: "2-digit",
      minute: "2-digit",
      timeZone,
      timeZoneName: "short",
    });
  const main = differs
    ? `${format.dateTime(date, { dateStyle: "medium", timeZone: zone })} ${withZone(zone)}`
    : at(zone);
  const own = differs ? withZone(viewerZone) : null;
  return (
    <Text style={[{ color: theme.colors.fg }, style]}>
      {main}
      {own ? <Text style={{ color: theme.colors.muted }}>{` (${own})`}</Text> : null}
    </Text>
  );
}
