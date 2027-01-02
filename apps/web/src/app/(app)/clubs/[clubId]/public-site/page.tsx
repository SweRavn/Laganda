// SPDX-License-Identifier: AGPL-3.0-only
// "Webbplats" (P3.11, ADR 0077): the club's public page on and off, the
// board's decision to ask for names, where its look is chosen, who reads the
// teams' posts first, and whether search engines may list it. Its content,
// what teams may show and the contacts are parts of their own (sections.ts);
// the page as it will be is beside them all (layout.tsx).
import { PUBLIC_POST_APPROVAL } from "@laganda/shared";
import { LinkButton, TextLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { Copy } from "../../../../../components/copy.tsx";
import { AssessmentGate } from "../../../../../components/data-protection.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import {
  AskedToWrite,
  sectionClass,
  siteManager,
} from "../../../../../components/public-site-settings.tsx";
import { TapChoice } from "../../../../../components/tap-choice.tsx";
import {
  getClubPrivacy,
  getPrivacyAssessments,
  getPublicContactSettings,
  getPublicSiteSettings,
} from "../../../../../server/data.ts";
import { siteUrl } from "../../../../../server/http.ts";
import { publicPath } from "../../../../../server/public-path.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("publicSiteAdmin.title") };
}

export default async function PublicSiteSettingsPage({ params, searchParams }: Props) {
  const [{ clubId }, query] = await Promise.all([params, searchParams]);
  const [t, tAll, has] = await Promise.all([
    getTranslations("publicSiteAdmin"),
    getTranslations(),
    siteManager(clubId),
  ]);
  const [settings, contacts, assessments] = await Promise.all([
    getPublicSiteSettings(clubId),
    getPublicContactSettings(clubId),
    getPrivacyAssessments(clubId),
  ]);
  const mayDecide = has("club.settings.update");
  const asked =
    settings.purposesNotAsked.length > 0 && mayDecide
      ? (await getClubPrivacy(clubId)).consentPurposes
      : [];
  const address = publicPath(settings.slug);
  const club = <input type="hidden" name="clubId" value={clubId} />;
  const shownBlocks = settings.blocks.filter((b) => b.shown);
  const assessed = assessments.items.find((a) => a.function === "public_page")?.cleared ?? false;

  return (
    <>
      {/* Across both columns; below it the settings, and beside them the page as it will be (layout.tsx). */}
      <div className="col-span-full min-w-0 space-y-2">
        <PageHeading helpTopic="public-site.club">{t("title")}</PageHeading>
        <p className="max-w-prose text-muted">{t("intro")}</p>
        <FormError code={query.error} />
        {query.decided ? <Notice>{tAll("privacy.decisionRecorded")}</Notice> : null}
      </div>
      <div className="min-w-0 space-y-6">
        <section aria-labelledby="site-on" className={sectionClass} data-testid="site-on">
          <h2 id="site-on" className="text-lg font-semibold">
            {settings.on ? t("on.title") : t("off.title")}
          </h2>
          {settings.on ? (
            <p>
              <TextLink href={address} className="break-all" data-testid="site-link">
                {address}
              </TextLink>{" "}
              <Copy text={siteUrl(address)} what={tAll("forms.address")} />
            </p>
          ) : (
            <>
              <p className="text-sm">{t("off.text")}</p>
              <ul className="list-disc space-y-1 pl-6 text-sm" data-testid="site-will-show">
                {shownBlocks.map((b) => (
                  <li key={b.key}>{t(`blockHints.${b.key}`)}</li>
                ))}
                <li>
                  {t("off.people", {
                    squads: settings.squads,
                    contacts: contacts.items.length > 0 ? "yes" : "no",
                  })}
                </li>
              </ul>
            </>
          )}
          {!settings.on && !assessed ? (
            <AssessmentGate
              clubId={clubId}
              fn="public_page"
              action="public-site-turn"
              name="on"
              value="true"
              label={tAll("dataProtection.assessments.gate.turnOn")}
            >
              {club}
            </AssessmentGate>
          ) : (
            <ActionForm action="public-site-turn">
              {club}
              <button
                type="submit"
                name="on"
                value={settings.on ? "false" : "true"}
                className={settings.on ? secondaryButtonClass : buttonClass}
                data-testid={settings.on ? "site-turn-off" : "site-turn-on"}
              >
                {settings.on ? t("on.button") : t("off.button")}
              </button>
            </ActionForm>
          )}
          <AskedToWrite clubId={clubId} fn="public_page" assessments={assessments.items} />
          {settings.on ? <p className="text-sm text-muted">{t("on.hint")}</p> : null}
        </section>

        {settings.purposesNotAsked.length > 0 ? (
          <section
            aria-labelledby="site-consents"
            className={sectionClass}
            data-testid="site-consents"
          >
            <h2 id="site-consents" className="text-lg font-semibold">
              {t("consents.title")}
            </h2>
            <p className="text-sm">{t("consents.text")}</p>
            {mayDecide ? (
              <ActionForm action="record-decision" className="space-y-3">
                {club}
                <input type="hidden" name="change.consent_purposes" value="on" />
                {[...new Set([...asked, ...settings.purposesNotAsked])].map((p) => (
                  <input key={p} type="hidden" name="value.consent_purposes" value={p} />
                ))}
                <div className="grid gap-2 sm:grid-cols-3">
                  <label className="block space-y-1 text-sm">
                    <span>{tAll("privacy.body")}</span>
                    <select name="body" className={inputClass} defaultValue="board">
                      {(["board", "annual_meeting", "extra_meeting"] as const).map((b) => (
                        <option key={b} value={b}>
                          {tAll(`privacy.bodies.${b}`)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block space-y-1 text-sm">
                    <span>{tAll("privacy.decidedOn")}</span>
                    <input type="date" name="decidedOn" required className={inputClass} />
                  </label>
                  <label className="block space-y-1 text-sm">
                    <span>{tAll("privacy.reference")}</span>
                    <input name="reference" required maxLength={200} className={inputClass} />
                  </label>
                </div>
                <button type="submit" className={buttonClass} data-testid="site-decide">
                  {t("consents.button")}
                </button>
              </ActionForm>
            ) : (
              <p className="text-sm text-muted">{t("consents.askManager")}</p>
            )}
          </section>
        ) : null}

        <section aria-labelledby="site-look" className={sectionClass}>
          <h2 id="site-look" className="text-lg font-semibold">
            {t("look.title")}
          </h2>
          {/* The colours, the header and the logo are the club's look, on every page (ADR 0092). */}
          <p className="text-sm">{t("look.shared")}</p>
          {mayDecide ? (
            <p>
              <LinkButton href={`/clubs/${clubId}/look`}>{tAll("clubLook.title")}</LinkButton>
            </p>
          ) : (
            <p className="text-sm text-muted">{t("look.askManager")}</p>
          )}
        </section>

        <section aria-labelledby="site-posts" className={sectionClass} data-testid="site-posts">
          <h2 id="site-posts" className="text-lg font-semibold">
            {t("posts.title")}
          </h2>
          {has("club.public_posts.publish") ? (
            <>
              <p className="text-sm">{t("posts.text")}</p>
              <p>
                <LinkButton href={`/clubs/${clubId}/public-posts`}>{t("posts.open")}</LinkButton>
              </p>
            </>
          ) : null}
          <h3 className="font-medium">{t("posts.approval")}</h3>
          <p className="text-sm">{t("posts.approvalText")}</p>
          <ActionForm action="public-site-approval" className="flex flex-wrap gap-2">
            {club}
            {PUBLIC_POST_APPROVAL.map((value) => (
              <TapChoice
                key={value}
                name="postApproval"
                value={value}
                chosen={settings.postApproval === value}
                testId={`approval-${value}`}
              >
                {t(`posts.${value}`)}
              </TapChoice>
            ))}
          </ActionForm>
        </section>

        <section aria-labelledby="site-search" className={sectionClass}>
          <h2 id="site-search" className="text-lg font-semibold">
            {t("search.title")}
          </h2>
          <p className="text-sm">{t("search.text")}</p>
          <ActionForm action="public-site-indexed" className="flex flex-wrap gap-2">
            {club}
            <TapChoice name="on" value="true" chosen={settings.indexed} testId="indexed-on">
              {t("search.yes")}
            </TapChoice>
            <TapChoice name="on" value="false" chosen={!settings.indexed} testId="indexed-off">
              {t("search.no")}
            </TapChoice>
          </ActionForm>
        </section>
      </div>
    </>
  );
}
