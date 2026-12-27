// SPDX-License-Identifier: AGPL-3.0-only
// People in a post's text (P3.11 part B, ADR 0077, decision 9): the rules are
// shared with the app. The form carries which name is whom (hidden
// `m.<person ID>` fields), so it works without a script.
import { isUuid, type MentionLabel } from "@laganda/shared";

export { fromEditable, type MentionLabel, mentionLabels, toEditable } from "@laganda/shared";

/** What the form says `@Name` means, read from its `m.<person ID>` fields. */
export function labelsOf(form: FormData): MentionLabel[] {
  return [...form.entries()].flatMap(([name, value]) => {
    const id = name.startsWith("m.") ? name.slice(2) : "";
    return isUuid(id) && typeof value === "string" && value ? [{ id, label: value }] : [];
  });
}
