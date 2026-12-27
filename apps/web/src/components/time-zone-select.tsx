// SPDX-License-Identifier: AGPL-3.0-only
// A time zone select (P1.6b): the IANA zones as Intl lists them, grouped by
// region, with the city in the viewer's language where Intl names it, and
// optionally "The club's time zone" (empty value) first. A native select:
// typing jumps to a zone.
import { getLocale, getTranslations } from "next-intl/server";

import { inputClass } from "./action-form.tsx";
import { TimeZoneOptions } from "./time-zone-options.tsx";

export async function TimeZoneSelect({
  value,
  ...props
}: {
  id: string;
  name: string;
  value: string | null;
  /** The label of the empty choice ("The club's time zone"); none when required. */
  clubOption?: string;
  required?: boolean;
  testId?: string;
}) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  return (
    <TimeZoneOptions
      {...props}
      value={value ?? ""}
      locale={locale}
      other={t("timeZones.other")}
      className={inputClass}
    />
  );
}
