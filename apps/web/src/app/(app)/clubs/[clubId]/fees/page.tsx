// SPDX-License-Identifier: AGPL-3.0-only
// The club's "Avgifter" (P3.7): the totals of all invoices (overdue, open,
// paid, credited and invoiced) with their counts, each leading to the invoices
// it is made up of (P3.33 part F), and the tabs of the treasurer's pages. For club.fees.read (treasurers, club managers,
// registrars); planning, invoicing and reminders need club.fees.manage.
import { LinkRows } from "@laganda/ui/links";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { money } from "../../../../../components/billing.tsx";
import { FEE_SUMS_SHOWN, feeAccess } from "../../../../../components/fees.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getFeeSummary } from "../../../../../server/data.ts";

type Props = { params: Promise<{ clubId: string }> };

export async function generateMetadata() {
  return { title: (await getTranslations())("fees.clubTitle") };
}

export default async function ClubFeesPage({ params }: Props) {
  const { clubId } = await params;
  const [t, locale, { club, permissions }] = await Promise.all([
    getTranslations(),
    getLocale(),
    feeAccess(clubId),
  ]);
  if (!permissions.includes("club.fees.read")) notFound();
  const summary = await getFeeSummary(club.id);
  const amounts = {
    overdue: summary.overdueMinor,
    open: summary.openMinor,
    paid: summary.paidMinor,
    credited: summary.creditedMinor,
    invoiced: summary.invoicedMinor,
  };
  return (
    <div className="space-y-6" data-testid="club-fees">
      <div>
        <PageHeading helpTopic="fees.overview">{t("fees.clubTitle")}</PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("fees.clubIntro")}</p>
      </div>
      <div className="max-w-xl">
        <LinkRows
          testId="fees-summary"
          items={FEE_SUMS_SHOWN.map((sum) => ({
            key: sum,
            href: `/clubs/${club.id}/fees/invoices?sum=${sum}`,
            label: t(`fees.summary.${sum}`),
            hint: t("fees.summary.invoices", { count: summary.invoices[sum] }),
            end: (
              <span className="font-medium" data-testid={`fees-amount-${sum}`}>
                {money(locale, amounts[sum], summary.currency)}
              </span>
            ),
            testId: `fees-summary-${sum}`,
          }))}
        />
      </div>
    </div>
  );
}
