// SPDX-License-Identifier: AGPL-3.0-only
import { catalogues, SUPPORTED_LOCALES } from "@laganda/i18n";
import { expect, it } from "vitest";

import { GLOBAL_ERROR_TEXTS } from "./global-error-texts.ts";

it.each(SUPPORTED_LOCALES)("the last error page says what the others do: %s", (locale) => {
  const { common, errors } = catalogues[locale] as unknown as Record<
    "common" | "errors",
    Record<"retry" | "reference", string> & { generic: { title: string; text: string } }
  >;
  expect(GLOBAL_ERROR_TEXTS[locale]).toEqual({
    title: errors.generic.title,
    text: errors.generic.text,
    reference: errors.reference,
    retry: common.retry,
  });
});
