// SPDX-License-Identifier: AGPL-3.0-only
// use-intl's formatter with the product's clock: 24 hours in every language
// (docs/word-list.md, "Dates and times"). English would otherwise say
// "4:30 PM". `date-style.test.ts` stops importing it from use-intl.

import { useMemo } from "react";
import { type DateTimeFormatOptions, useFormatter as useIntlFormatter } from "use-intl";

/** The options with a 24-hour clock where they show a time. */
export const on24Hours = <O extends DateTimeFormatOptions | undefined>(options: O): O =>
  options && (options.timeStyle || options.hour) ? { ...options, hourCycle: "h23" } : options;

export function useFormatter() {
  const format = useIntlFormatter();
  return useMemo(
    () => ({
      ...format,
      dateTime: (value: Date | number, options?: DateTimeFormatOptions) =>
        format.dateTime(value, on24Hours(options)),
    }),
    [format],
  );
}
