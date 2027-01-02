// SPDX-License-Identifier: AGPL-3.0-only
// What the parts of "Webbplats" share (P3.11, ADR 0077): the settings of the
// club's public page are four pages with a tab each (sections.ts), and each
// reads only what it shows.
import type { AssessedFunction, AssessmentStatus } from "@laganda/shared";
import { TextLink } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { getMyPermissions } from "../server/data.ts";

export const sectionClass = "space-y-3 rounded-lg border border-border bg-raised p-4";

/** What the viewer may do in the club; only for those who manage its public page. */
export async function siteManager(clubId: string): Promise<(permission: string) => boolean> {
  const { permissions } = await getMyPermissions(clubId);
  const has = (p: string) => (permissions as readonly string[]).includes(p);
  if (!has("club.public_pages.manage")) forbidden();
  return has;
}

/** Assessments (P3.31 part B): asked for before more is shown, never in the way. */
export async function AskedToWrite({
  clubId,
  fn,
  assessments,
}: {
  clubId: string;
  fn: AssessedFunction | null;
  assessments: readonly AssessmentStatus[];
}) {
  if (!fn || !assessments.find((a) => a.function === fn)?.asked) return null;
  const t = await getTranslations("dataProtection.assessments");
  return (
    <p className="text-sm" data-testid={`asked-${fn}`}>
      {t("askedWhat")}{" "}
      <TextLink href={`/clubs/${clubId}/data-protection/assessments/${fn}`}>{t("write")}</TextLink>
    </p>
  );
}
