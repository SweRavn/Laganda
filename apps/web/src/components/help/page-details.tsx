// SPDX-License-Identifier: AGPL-3.0-only
// Around a help page's text (P3.14): what one must be allowed to do, the
// contents, the problems that belong to it (P3.45), what to read next and when it was last changed.
import { helpAddress, type HelpPage, solutionPlace } from "@laganda/help";
import { translate } from "@laganda/i18n";
import { formatDateTime } from "@laganda/ui";
import { RowLink, TextLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { solutionsOfPage } from "../../server/solutions.ts";

/** Contents only where there is something to choose between. */
const CONTENTS_FROM = 3;

export async function HelpPageDetails({ page, children }: { page: HelpPage; children: ReactNode }) {
  const t = await getTranslations();
  const sections = page.blocks.flatMap((b) =>
    b.type === "heading" && b.level === 2 && b.section
      ? [
          {
            id: b.section,
            title: b.children.map((c) => (c.type === "text" ? c.text : "")).join(""),
          },
        ]
      : [],
  );
  // Nothing leads from a page that is unlisted, and no solution belongs to one.
  const problems = solutionsOfPage(page.locale, page.id);
  return (
    <>
      {page.permissions.length > 0 ? (
        <aside
          className="space-y-1 rounded-md border border-border bg-surface px-4 py-3"
          data-testid="help-permissions"
        >
          <p>{t("help.permissions", { count: page.permissions.length })}</p>
          <ul className="list-disc pl-6 font-semibold">
            {page.permissions.map((p) => (
              <li key={p.id}>{p.name}</li>
            ))}
          </ul>
          <p className="text-sm">
            {t("help.permissionsWho", {
              permission: translate(
                page.locale,
                "permissionCatalogue.permissions.club_roles_manage.name",
              ),
            })}
          </p>
        </aside>
      ) : null}
      {sections.length >= CONTENTS_FROM ? (
        <nav aria-labelledby="help-contents" className="print:hidden" data-testid="help-contents">
          <p id="help-contents" className="font-semibold">
            {t("help.contents")}
          </p>
          <ul>
            {sections.map((s) => (
              <li key={s.id}>
                <TextLink href={`#${s.id}`}>{s.title}</TextLink>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
      {children}
      {problems.length > 0 ? (
        <section
          aria-labelledby="help-problems"
          className="space-y-1 border-t border-border pt-4 print:hidden"
          data-testid="help-page-problems"
        >
          <h2 id="help-problems" className="text-lg font-semibold">
            {t("help.problems.common")}
          </h2>
          <ul>
            {problems.map((p) => (
              <li key={p.id}>
                <RowLink href={helpAddress(page.locale, solutionPlace(p.id))}>{p.title}</RowLink>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {page.related.length > 0 ? (
        <section
          aria-labelledby="help-related"
          className="space-y-1 border-t border-border pt-4 print:hidden"
          data-testid="help-related"
        >
          <h2 id="help-related" className="text-lg font-semibold">
            {t("help.related")}
          </h2>
          <ul>
            {page.related.map((r) => (
              <li key={r.id}>
                <RowLink href={helpAddress(page.locale, r.id)}>{r.title}</RowLink>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <p className="text-sm text-muted">
        {t("help.updated", {
          date: formatDateTime(`${page.updated}T00:00:00Z`, {
            locale: page.locale,
            timeZone: "UTC",
            dateStyle: "medium",
          }),
        })}
      </p>
    </>
  );
}
