// SPDX-License-Identifier: AGPL-3.0-only
// One solution (P3.45, ADR 0106): public, the same for everyone. Then what
// to do if it did not help, and the help page it belongs to.
import { helpAddress, PROBLEMS, solutionPlace } from "@laganda/help";
import { formatDateTime } from "@laganda/ui";
import { BackLink, LinkButton, RowLink } from "@laganda/ui/links";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { BackToWhereOneWas } from "../../../../../components/help/back.tsx";
import { HelpBlocks } from "../../../../../components/help/blocks.tsx";
import { HelpFrame } from "../../../../../components/help/frame.tsx";
import { helpMetadata } from "../../../../../components/help/metadata.ts";
import { helpLocale } from "../../../../../server/help.ts";
import { solution } from "../../../../../server/solutions.ts";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ locale: string; solution: string }> };

async function load({ params }: Props) {
  const { locale: segment, solution: id } = await params;
  const locale = helpLocale(segment);
  return locale ? solution(locale, id) : null;
}

export async function generateMetadata(props: Props) {
  const found = await load(props);
  if (!found) return {};
  const t = await getTranslations();
  return helpMetadata(
    found.locale,
    solutionPlace(found.id),
    found.title,
    t("help.problems.about", { page: found.help.title }),
  );
}

export default async function SolutionPage(props: Props) {
  const found = await load(props);
  if (!found) notFound();
  const { locale, help } = found;
  const t = await getTranslations();
  return (
    <HelpFrame locale={locale} page={solutionPlace(found.id)} support={false}>
      <article className="space-y-6" data-testid="solution" data-solution={found.id}>
        <header className="space-y-2">
          <p className="flex flex-wrap gap-x-4 text-sm print:hidden">
            <BackLink href={helpAddress(locale, PROBLEMS)}>{t("help.problems.all")}</BackLink>
            <BackToWhereOneWas text={t("help.problems.back")} />
          </p>
          <h1 className="text-3xl font-semibold">{found.title}</h1>
        </header>
        <HelpBlocks locale={locale} blocks={found.blocks} />
        <section
          aria-labelledby="did-not-help"
          className="space-y-2 border-t border-border pt-4 print:hidden"
          data-testid="did-not-help"
        >
          <h2 id="did-not-help" className="text-lg font-semibold">
            {t("help.problems.didNotHelp")}
          </h2>
          <p>{t("help.problems.ask")}</p>
          <p>
            <LinkButton href="/support" data-testid="solution-support">
              {t("helpSupport.title")}
            </LinkButton>
          </p>
        </section>
        <section
          aria-labelledby="solution-help"
          className="space-y-1 border-t border-border pt-4 print:hidden"
        >
          <h2 id="solution-help" className="text-lg font-semibold">
            {t("help.related")}
          </h2>
          <ul>
            <li>
              <RowLink
                href={helpAddress(locale, help.page, help.section)}
                data-testid="solution-help"
              >
                {help.title}
              </RowLink>
            </li>
          </ul>
        </section>
        <p className="text-sm text-muted">
          {t("help.updated", {
            date: formatDateTime(`${found.updated}T00:00:00Z`, {
              locale,
              timeZone: "UTC",
              dateStyle: "medium",
            }),
          })}
        </p>
      </article>
    </HelpFrame>
  );
}
