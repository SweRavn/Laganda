// SPDX-License-Identifier: AGPL-3.0-only
// "Webbplats", the teams (P3.11, ADR 0077): what teams may show, which of
// them may show their squad, and the teams that are on the page at all.
import {
  type AssessedFunction,
  PUBLIC_SQUADS,
  squadsFunction,
  widensSquads,
} from "@laganda/shared";
import { foldClass, RowLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { ActionForm } from "../../../../../../components/action-form.tsx";
import { AssessmentGate } from "../../../../../../components/data-protection.tsx";
import { FormError } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import {
  AskedToWrite,
  sectionClass,
  siteManager,
} from "../../../../../../components/public-site-settings.tsx";
import { TapChoice } from "../../../../../../components/tap-choice.tsx";
import { getPrivacyAssessments, getPublicSiteSettings } from "../../../../../../server/data.ts";
import { availableGroupItems } from "../../../../../../server/public-items.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("publicSiteAdmin.teams.title") };
}

export default async function PublicSiteTeamsPage({ params, searchParams }: Props) {
  const [{ clubId }, query] = await Promise.all([params, searchParams]);
  const [t, tAll] = await Promise.all([
    getTranslations("publicSiteAdmin"),
    getTranslations(),
    siteManager(clubId),
  ]);
  const [settings, assessments] = await Promise.all([
    getPublicSiteSettings(clubId),
    getPrivacyAssessments(clubId),
  ]);
  const club = <input type="hidden" name="clubId" value={clubId} />;
  const groupItems = availableGroupItems();
  const cleared = (fn: AssessedFunction) =>
    assessments.items.find((a) => a.function === fn)?.cleared ?? false;

  return (
    <>
      {/* Across both columns; below it the settings, and beside them the page as it will be (layout.tsx). */}
      <div className="col-span-full min-w-0 space-y-2">
        <PageHeading helpTopic="public-site.club">{t("title")}</PageHeading>
        <FormError code={query.error} />
      </div>
      <div className="min-w-0 space-y-6">
        <section aria-labelledby="site-teams" className={sectionClass}>
          <h2 id="site-teams" className="text-lg font-semibold">
            {t("teams.title")}
          </h2>
          <p className="text-sm">{t("teams.text")}</p>
          <ul className="divide-y divide-border">
            {groupItems.map((item) => {
              const on = settings.groupItems.includes(item);
              return (
                <li key={item} className="flex flex-wrap items-center gap-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p>{t(`items.${item}.name`)}</p>
                    <p className="text-sm text-muted">{t(`items.${item}.hint`)}</p>
                  </div>
                  <ActionForm action="public-site-group-item">
                    {club}
                    {settings.groupItems.map((i) => (
                      <input key={i} type="hidden" name="current" value={i} />
                    ))}
                    <input type="hidden" name="item" value={item} />
                    <TapChoice
                      name="on"
                      value={on ? "false" : "true"}
                      chosen={on}
                      testId={`allow-${item}`}
                    >
                      {on ? t("teams.allowed") : t("teams.notAllowed")}
                    </TapChoice>
                  </ActionForm>
                </li>
              );
            })}
          </ul>
          <h3 className="font-medium">{t("squads.title")}</h3>
          <p className="text-sm">{t("squads.text")}</p>
          <ActionForm action="public-site-squads" className="flex flex-wrap gap-2">
            {club}
            {PUBLIC_SQUADS.filter((value) => {
              const fn = squadsFunction(value);
              return !fn || !widensSquads(settings.squads, value) || cleared(fn);
            }).map((value) => (
              <TapChoice
                key={value}
                name="squads"
                value={value}
                chosen={settings.squads === value}
                testId={`squads-${value}`}
              >
                {t(`squads.${value}`)}
              </TapChoice>
            ))}
          </ActionForm>
          {PUBLIC_SQUADS.map((value) => {
            // More people than now, and nobody has assessed it: the reason first.
            const fn = squadsFunction(value);
            return fn && widensSquads(settings.squads, value) && !cleared(fn) ? (
              <details key={value} data-testid={`squads-gate-${value}`}>
                <summary className={foldClass}>{t(`squads.${value}`)}</summary>
                <AssessmentGate
                  clubId={clubId}
                  fn={fn}
                  action="public-site-squads"
                  name="squads"
                  value={value}
                  label={tAll(
                    `dataProtection.assessments.gate.squads.${fn === "public_squads" ? "adults" : "all"}`,
                  )}
                >
                  {club}
                </AssessmentGate>
              </details>
            ) : null;
          })}
          <AskedToWrite
            clubId={clubId}
            fn={squadsFunction(settings.squads)}
            assessments={assessments.items}
          />
          {settings.squads === "all" ? (
            <p className="rounded-md bg-notice px-3 py-2 text-sm text-notice-fg">
              {t("squads.allWarning")}
            </p>
          ) : null}
          <h3 className="font-medium">{t("teams.groups")}</h3>
          {settings.groups.length === 0 ? (
            <p className="text-sm text-muted">{t("teams.noGroups")}</p>
          ) : (
            <ul className="divide-y divide-border">
              {settings.groups.map((g) => (
                <li key={g.id} className="flex flex-wrap items-center gap-3 py-2">
                  <RowLink href={`/groups/${g.id}/public-page`} className="min-w-0 flex-1">
                    {g.name}
                  </RowLink>
                  <ActionForm action="public-mark">
                    {club}
                    <input type="hidden" name="item" value="groups" />
                    <input type="hidden" name="sourceId" value={g.id} />
                    <TapChoice
                      name="on"
                      value={g.shown ? "false" : "true"}
                      chosen={g.shown}
                      testId={`group-shown-${g.slug}`}
                    >
                      {g.shown ? t("shown") : t("hidden")}
                    </TapChoice>
                  </ActionForm>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
