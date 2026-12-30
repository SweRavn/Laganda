// SPDX-License-Identifier: AGPL-3.0-only
// What the help's search says, on its start page and at the solutions.
import { getTranslations } from "next-intl/server";
import type { ComponentProps } from "react";

import type { HelpSearch } from "./search.tsx";

export async function helpSearchTexts(): Promise<ComponentProps<typeof HelpSearch>["texts"]> {
  const t = await getTranslations();
  return {
    label: t("help.search.label"),
    // One, none and several, so that no message formatting is sent along.
    none: t("help.search.count", { count: 0 }),
    one: t("help.search.count", { count: 1 }),
    other: t("help.search.count", { count: 2 }).replace("2", "#"),
    tryAnother: t("help.search.none"),
    askClub: t("help.search.askClub"),
    askAnyone: t("help.search.askAnyone"),
    failed: t("help.search.failed"),
  };
}
