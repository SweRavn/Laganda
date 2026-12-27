// SPDX-License-Identifier: AGPL-3.0-only
// What the family's pages say after an action (`?invited=1`): the overview
// and each child's own page.
import { getTranslations } from "next-intl/server";

import { FormError, Notice } from "./form-error.tsx";
import { UndeliveredEmails } from "./undelivered-emails.tsx";

const NOTICES = [
  "added",
  "invited",
  "linked",
  "resent",
  "updated",
  "ended",
  "accepted",
  "ownLogin",
  "merged",
  "undone",
  "saved",
] as const;

export async function FamilyNotices({
  query,
}: {
  query: Record<string, string | string[] | undefined>;
}) {
  const t = await getTranslations();
  const notice = NOTICES.find((key) => typeof query[key] === "string");
  return (
    <>
      <FormError code={query.error} />
      {/* An email that is not sent says so instead of "sent" (ADR 0075). */}
      <UndeliveredEmails flag={query.undelivered} />
      {notice && !query.undelivered ? (
        <Notice>
          {notice === "accepted" && query.accepted === "protected"
            ? t("family.notices.acceptedProtected")
            : t(`family.notices.${notice}`)}
        </Notice>
      ) : null}
      {query.protection === "on" ? <Notice>{t("protection.turnedOn")}</Notice> : null}
      {query.protection === "off" ? <Notice>{t("protection.turnedOff")}</Notice> : null}
      {query.picture === "processing" ? <Notice>{t("pictures.uploaded")}</Notice> : null}
      {query.picture === "removed" ? <Notice>{t("pictures.removed")}</Notice> : null}
    </>
  );
}
