// SPDX-License-Identifier: AGPL-3.0-only
// "Problem och lösningar" (P3.45, ADR 0106): all of them, what is most common
// first, or only those of an error (?error=<code>, from "Så löser du det").
// Public, the same for everyone; a code we do not know is not repeated and
// gives them all.
import { helpAddress, helpHome, PROBLEMS, solutionPlace } from "@laganda/help";
import { BackLink, LinkButton, RowLink } from "@laganda/ui/links";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { BackToWhereOneWas } from "../../../../components/help/back.tsx";
import { HelpFrame } from "../../../../components/help/frame.tsx";
import { helpMetadata } from "../../../../components/help/metadata.ts";
import { HelpSearch } from "../../../../components/help/search.tsx";
import { helpSearchTexts } from "../../../../components/help/search-texts.ts";
import { helpLocale } from "../../../../server/help.ts";
import { solutions, solutionsOfError } from "../../../../server/solutions.ts";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props) {
  const locale = helpLocale((await params).locale);
  if (!locale) return {};
  const t = await getTranslations();
  return helpMetadata(locale, PROBLEMS, t("help.problems.title"), t("help.problems.intro"));
}

export default async function ProblemsPage({ params, searchParams }: Props) {
  const locale = helpLocale((await params).locale);
  if (!locale) notFound();
  const t = await getTranslations();
  const ofError = solutionsOfError(locale, (await searchParams).error);
  return (
    <HelpFrame locale={locale} page={PROBLEMS}>
      <div className="space-y-6" data-testid="problems">
        <header className="space-y-2">
          <p className="flex flex-wrap gap-x-4 text-sm print:hidden">
            <BackLink href={helpHome(locale)}>{t("help.back")}</BackLink>
            <BackToWhereOneWas text={t("help.problems.back")} />
          </p>
          <h1 className="text-3xl font-semibold">
            {ofError ? t("help.problems.solve") : t("help.problems.title")}
          </h1>
          <p className="text-lg text-muted">
            {ofError ? t("help.problems.choose") : t("help.problems.intro")}
          </p>
        </header>
        {ofError ? null : <HelpSearch locale={locale} texts={await helpSearchTexts()} />}
        <ul data-testid="problem-list">
          {(ofError ?? solutions(locale)).map((s) => (
            <li key={s.id}>
              <RowLink href={helpAddress(locale, solutionPlace(s.id))}>{s.title}</RowLink>
            </li>
          ))}
        </ul>
        {ofError ? (
          <p>
            <LinkButton href={helpAddress(locale, PROBLEMS)} data-testid="all-problems">
              {t("help.problems.all")}
            </LinkButton>
          </p>
        ) : null}
      </div>
    </HelpFrame>
  );
}
