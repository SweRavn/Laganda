// SPDX-License-Identifier: AGPL-3.0-only
// Whom a section's activity is for (P3.39 part B, ADR 0101 decision 7):
// everybody it reaches, the groups below it that are ticked, or only those in
// the section itself. The groups are seen once "Some of the groups" is
// chosen, by the style sheet alone. A section may reach a thousand people, so
// they are not listed here: the call-up is changed on the activity's page.
import type { GroupDetail } from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { getGroupTree } from "../server/data.ts";
import type { FormDraft } from "../server/form-drafts.ts";

const INDENT = ["", "", "pl-4", "pl-8", "pl-12", "pl-16"];

export async function SectionReach({
  group,
  draft,
}: {
  group: Pick<GroupDetail, "id" | "name">;
  /** What was chosen when the form came back. */
  draft?: FormDraft | null | undefined;
}) {
  const [t, tree] = await Promise.all([getTranslations(), getGroupTree(group.id)]);
  const chosen = draft?.get("reach")?.[0] ?? "all";
  const ticked = new Set(draft?.get("sectionGroupId") ?? []);
  const choice = (reach: "all" | "chosen" | "own", label: string, hint?: string) => (
    <label className="flex items-start gap-2">
      <input
        type="radio"
        name="reach"
        value={reach}
        defaultChecked={chosen === reach}
        className="mt-0.5 h-5 w-5 shrink-0"
        data-testid={`reach-${reach}`}
      />
      <span>
        {label}
        {hint ? <span className="block text-sm text-muted">{hint}</span> : null}
      </span>
    </label>
  );
  return (
    <fieldset className="group space-y-2" data-testid="section-reach">
      <legend className="font-medium">{t("sectionActivity.legend")}</legend>
      {choice(
        "all",
        t("sectionActivity.all", { section: group.name }),
        t("sectionActivity.allHint"),
      )}
      {tree.items.length > 0 ? (
        <>
          {choice("chosen", t("sectionActivity.chosen"))}
          <ul
            className="hidden gap-1 pl-7 group-has-[input[value=chosen]:checked]:grid"
            data-testid="section-groups"
          >
            {tree.items.map((g) => (
              <li key={g.id} className={INDENT[g.depth] ?? ""}>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    name="sectionGroupId"
                    value={g.id}
                    defaultChecked={ticked.has(g.id)}
                    className="h-5 w-5 shrink-0"
                  />
                  {g.name}
                </label>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {choice(
        "own",
        t("sectionActivity.own", { section: group.name }),
        t("sectionActivity.ownHint"),
      )}
      <p className="text-sm text-muted">{t("sectionActivity.callUp")}</p>
    </fieldset>
  );
}

/** The same, said where the activity or the series is read. */
export async function SectionAudience({
  section,
  groups,
}: {
  section: { id: string; name: string; reach: "all" | "chosen" | "own" };
  groups: readonly { id: string; name: string }[];
}) {
  const t = await getTranslations();
  return (
    <>
      <dt className="text-muted">{t("sectionActivity.dt")}</dt>
      <dd data-testid="section-audience">
        {section.reach === "chosen"
          ? groups
              .filter((g) => g.id !== section.id)
              .map((g) => g.name)
              .join(", ")
          : t(section.reach === "all" ? "sectionActivity.all" : "sectionActivity.own", {
              section: section.name,
            })}
      </dd>
    </>
  );
}
