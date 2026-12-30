// SPDX-License-Identifier: AGPL-3.0-only
// Choose several in a list: check boxes, never a multi-select, which needs
// Ctrl and cannot be used on a phone (P3.33 part F). With many to choose among
// a field above the list shows those that match; what is ticked stays in view.
// Without JavaScript the whole list is there, without the field.
import { getTranslations } from "next-intl/server";

import { CheckListSearch } from "./check-list-search.tsx";

/** As many as are seen at once: with more, the list scrolls. */
const MANY = 6;

export async function CheckList({
  name,
  legend,
  hint,
  options,
  testId,
}: {
  name: string;
  legend: string;
  hint?: string;
  options: readonly { value: string; label: string; checked?: boolean }[];
  testId?: string;
}) {
  const t = await getTranslations("checkList");
  return (
    <fieldset className="max-w-md space-y-1" data-testid={testId}>
      <legend className="text-sm text-muted">{legend}</legend>
      {hint ? <p className="text-sm text-muted">{hint}</p> : null}
      {options.length > MANY ? <CheckListSearch label={t("search")} none={t("none")} /> : null}
      <ul className="max-h-72 overflow-y-auto rounded-md border border-border">
        {options.map((o) => (
          <li key={o.value}>
            <label className="flex min-h-11 items-center gap-3 px-3 py-1 hover:bg-surface">
              <input type="checkbox" name={name} value={o.value} defaultChecked={o.checked} />
              {o.label}
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}
