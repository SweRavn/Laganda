// SPDX-License-Identifier: AGPL-3.0-only
// "Att fakturera" (P3.12): the instalments that are not invoiced, by their
// day, for whoever invoices; they say when they have done it (club.fees.manage)
// and can take that back. ?handled=1: what is invoiced.
import { BackLink, LinkButton, TextLink } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";

import { ActionForm, secondaryButtonClass } from "../../../../../../components/action-form.tsx";
import { money } from "../../../../../../components/billing.tsx";
import { date } from "../../../../../../components/fees.tsx";
import { FormError } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { sponsorAccess } from "../../../../../../components/sponsors.tsx";
import { getSponsorInstalments } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("sponsors.toInvoice.title") };
}

export default async function SponsorInvoicingPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations("sponsors"),
    getLocale(),
  ]);
  const handled = query.handled === "1";
  const cursor = typeof query.cursor === "string" ? query.cursor : null;
  const [{ club, canInvoice }, page] = await Promise.all([
    sponsorAccess(clubId),
    getSponsorInstalments(clubId, { handled, cursor }),
  ]);
  const path = `/clubs/${club.id}/sponsors`;
  return (
    <div className="space-y-6" data-testid="sponsor-invoicing">
      <div className="space-y-2">
        <BackLink href={path}>{t("title")}</BackLink>
        <PageHeading helpTopic="sponsors.invoicing">
          {t(handled ? "toInvoice.doneTitle" : "toInvoice.title")}
        </PageHeading>
        <p className="max-w-prose text-muted">{t("toInvoice.intro")}</p>
        <LinkButton href={`${path}/invoicing${handled ? "" : "?handled=1"}`}>
          {t(handled ? "toInvoice.showOpen" : "toInvoice.showDone")}
        </LinkButton>
      </div>
      <FormError code={query.error} />
      {page.items.length === 0 ? (
        <p className="text-muted">{t(handled ? "toInvoice.noneDone" : "toInvoice.none")}</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
          {page.items.map((i) => (
            <li
              key={i.id}
              className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3"
              data-testid="instalment"
              data-state={i.state}
            >
              <div className="min-w-0 flex-1">
                <TextLink href={`${path}/${i.sponsor.id}`} className="break-words">
                  {i.sponsor.name}
                </TextLink>
                <p className="text-sm text-muted">
                  {[
                    i.group?.name,
                    i.handledOn
                      ? t("invoicedOn", { date: date(locale, i.handledOn) })
                      : t(i.state === "due" ? "toInvoice.due" : "toInvoice.coming", {
                          date: date(locale, i.dueOn),
                        }),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <span className="font-medium">{money(locale, i.amountMinor, i.currency)}</span>
              {canInvoice ? (
                <ActionForm
                  action="sponsor-instalment-handled"
                  back={`${path}/invoicing${handled ? "?handled=1" : ""}`}
                >
                  <input type="hidden" name="clubId" value={club.id} />
                  <input type="hidden" name="instalmentId" value={i.id} />
                  <button
                    type="submit"
                    name="handled"
                    value={handled ? "false" : "true"}
                    aria-label={`${t(handled ? "toInvoice.undo" : "toInvoice.mark")}: ${i.sponsor.name}, ${date(locale, i.dueOn)}`}
                    className={secondaryButtonClass}
                    data-testid="instalment-handled"
                  >
                    {t(handled ? "toInvoice.undo" : "toInvoice.mark")}
                  </button>
                </ActionForm>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {page.nextCursor ? (
        <LinkButton
          href={`${path}/invoicing?${handled ? "handled=1&" : ""}cursor=${page.nextCursor}`}
        >
          {t("more")}
        </LinkButton>
      ) : null}
    </div>
  );
}
