// SPDX-License-Identifier: AGPL-3.0-only
// The assessments of one function (P3.31 part B, ADR 0091): the text, the
// data protection contact's advice and the decision, the latest first. It
// recommends: nothing here turns a function on or off.
import { enumKey } from "@laganda/i18n";
import {
  ASSESSED_FUNCTION_KEYS,
  ASSESSED_FUNCTIONS,
  ASSESSMENT_ADVICE,
  ASSESSMENT_REASON_MAX,
  ASSESSMENT_TEXT_MAX,
  type PersonSummary,
  type PrivacyAssessment,
} from "@laganda/shared";
import { formatDateTime, personLabel, RoleBadge } from "@laganda/ui";
import { foldClass, LinkButton } from "@laganda/ui/links";
import { forbidden, notFound } from "next/navigation";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../../components/action-form.tsx";
import { ASSESSMENT_PERMISSIONS } from "../../../../../../../components/administration.ts";
import { FormError } from "../../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../../components/page-heading.tsx";
import { getMyPermissions, getPrivacyAssessment } from "../../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string; function: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("dataProtection.assessments.one") };
}

const FIELDS = ["purpose", "audience", "risks", "measures"] as const;

export default async function AssessmentPage({ params, searchParams }: Props) {
  const [{ clubId, function: name }, query] = await Promise.all([params, searchParams]);
  const fn = ASSESSED_FUNCTION_KEYS.find((f) => f === name);
  if (!fn) notFound();
  const cursor = typeof query.cursor === "string" ? query.cursor : null;
  const [t, tAll, locale, timeZone, { permissions }] = await Promise.all([
    getTranslations("dataProtection.assessments"),
    getTranslations(),
    getLocale(),
    getTimeZone(),
    getMyPermissions(clubId),
  ]);
  const has = (p: string) => (permissions as readonly string[]).includes(p);
  if (!ASSESSMENT_PERMISSIONS.some(has)) forbidden();
  const page = await getPrivacyAssessment(clubId, fn, cursor);
  const here = `/clubs/${clubId}/data-protection/assessments/${fn}`;
  const by = (person: PersonSummary | null, at: string) =>
    t("by", {
      name: person ? personLabel(person) : t("unknown"),
      when: formatDateTime(at, { locale, timeZone, dateStyle: "medium" }),
    });
  const waiting = page.items.find((a) => a.state === "waiting") ?? null;
  // One that waited can be decided after a later one that skipped the assessment.
  const past = page.items
    .filter((a) => a.state === "decided")
    .toSorted((a, b) => (b.decision?.at ?? "").localeCompare(a.decision?.at ?? ""));
  const ids = (
    <>
      <input type="hidden" name="clubId" value={clubId} />
      <input type="hidden" name="function" value={fn} />
      {waiting?.written ? (
        <input type="hidden" name="writtenAt" value={waiting.written.at} />
      ) : null}
    </>
  );

  const texts = (a: PrivacyAssessment) => (
    <>
      {a.written ? (
        <>
          <dl className="space-y-2">
            {FIELDS.map((field) =>
              a.written![field] ? (
                <div key={field}>
                  <dt className="text-sm text-muted">{t(field)}</dt>
                  <dd className="whitespace-pre-line [overflow-wrap:anywhere]">
                    {a.written![field]}
                  </dd>
                </div>
              ) : null,
            )}
          </dl>
          <p className="text-sm text-muted">{by(a.written.by, a.written.at)}</p>
        </>
      ) : (
        <p>{t("without")}</p>
      )}
      {a.advice ? (
        <div className="space-y-1" data-testid="assessment-advice">
          <p className="font-medium">
            {t("advice")}:{" "}
            {tAll(enumKey("dataProtection.assessments.adviceKinds", a.advice.advice))}
          </p>
          {a.advice.text ? (
            <p className="whitespace-pre-line [overflow-wrap:anywhere]">{a.advice.text}</p>
          ) : null}
          <p className="text-sm text-muted">{by(a.advice.by, a.advice.at)}</p>
        </div>
      ) : null}
      {a.decision ? (
        <div className="space-y-1" data-testid="assessment-decision">
          <p className="font-medium">
            {t("decision")}:{" "}
            {tAll(enumKey("dataProtection.assessments.decisions", a.decision.decision))}
          </p>
          {a.decision.reason ? (
            <p className="whitespace-pre-line [overflow-wrap:anywhere]">{a.decision.reason}</p>
          ) : null}
          <p className="text-sm text-muted">{by(a.decision.by, a.decision.at)}</p>
        </div>
      ) : null}
    </>
  );

  const writeForm = (
    <ActionForm action="privacy-assessment-write" back={here} className="space-y-3" guard>
      {ids}
      <p className="text-sm text-muted">{t("textHint")}</p>
      {FIELDS.map((field) => (
        <label key={field} className="block space-y-1">
          <span className="font-medium">{t(field)}</span>
          {field === "measures" ? (
            <span className="block text-sm text-muted">{t("measuresOptional")}</span>
          ) : null}
          <textarea
            name={field}
            rows={3}
            required={field !== "measures"}
            maxLength={ASSESSMENT_TEXT_MAX}
            defaultValue={waiting?.written?.[field] ?? ""}
            className={inputClass}
            data-testid={`assessment-${field}`}
          />
        </label>
      ))}
      {waiting?.advice ? <p className="text-sm">{t("changedAdvice")}</p> : null}
      <button type="submit" className={buttonClass} data-testid="assessment-save">
        {t("save")}
      </button>
    </ActionForm>
  );

  return (
    <div className="max-w-3xl space-y-6">
      <div className="space-y-2">
        <PageHeading helpTopic="data-protection.assessments">
          {tAll(enumKey("dataProtection.assessments.functions", fn))}
        </PageHeading>
        <p>{tAll(enumKey("dataProtection.assessments.about", fn))}</p>
        <p className="flex flex-wrap items-center gap-2">
          {page.on ? <RoleBadge label={t("onNow")} /> : null}
          {page.waiting ? <RoleBadge label={t("status.waiting")} tone="accent" /> : null}
          {page.cleared && !page.waiting ? <RoleBadge label={t("status.cleared")} /> : null}
        </p>
        {page.asked ? <p data-testid="assessment-asked">{t("askedWhat")}</p> : null}
      </div>
      <FormError code={query.error} />

      {waiting ? (
        <section
          className="space-y-4 rounded-lg border border-border bg-raised p-4"
          data-testid="assessment-waiting"
        >
          <h2 className="text-lg font-semibold">{t("status.waiting")}</h2>
          {texts(waiting)}
          {waiting.advice ? null : (
            <p className="text-sm">{t(page.hasAdviser ? "noAdvice" : "noAdviser")}</p>
          )}
          <details>
            <summary className={foldClass}>{t("change")}</summary>
            <div className="mt-2">{writeForm}</div>
          </details>
        </section>
      ) : null}

      {waiting && page.mayAdvise ? (
        <section className="space-y-3" aria-labelledby="advise">
          <h2 id="advise" className="text-lg font-semibold">
            {t("giveAdvice")}
          </h2>
          <ActionForm action="privacy-assessment-advise" back={here} className="space-y-3" guard>
            {ids}
            <fieldset className="space-y-1">
              <legend className="sr-only">{t("giveAdvice")}</legend>
              {ASSESSMENT_ADVICE.map((advice) => (
                <label key={advice} className="flex min-h-11 items-center gap-2">
                  <input
                    type="radio"
                    name="advice"
                    value={advice}
                    required
                    defaultChecked={waiting.advice?.advice === advice}
                    data-testid={`advice-${advice}`}
                  />
                  {tAll(enumKey("dataProtection.assessments.adviceKinds", advice))}
                </label>
              ))}
            </fieldset>
            <label className="block space-y-1">
              <span className="font-medium">{t("adviceText")}</span>
              <span className="block text-sm text-muted">{t("adviceTextHint")}</span>
              <textarea
                name="text"
                rows={3}
                maxLength={ASSESSMENT_REASON_MAX}
                defaultValue={waiting.advice?.text ?? ""}
                className={inputClass}
                data-testid="advice-text"
              />
            </label>
            <button type="submit" className={buttonClass} data-testid="advice-save">
              {t("sendAdvice")}
            </button>
          </ActionForm>
        </section>
      ) : null}

      {waiting && page.mayDecide ? (
        <section className="space-y-3" aria-labelledby="decide">
          <h2 id="decide" className="text-lg font-semibold">
            {t("decide")}
          </h2>
          <ActionForm action="privacy-assessment-decide" back={here} className="space-y-3" guard>
            {ids}
            <label className="block space-y-1">
              <span className="font-medium">{t("decisionReason")}</span>
              <span className="block text-sm text-muted">{t("decisionReasonHint")}</span>
              <textarea
                name="reason"
                rows={2}
                maxLength={ASSESSMENT_REASON_MAX}
                className={inputClass}
                data-testid="decision-reason"
              />
            </label>
            <div className="flex flex-wrap gap-2">
              {(["on", "off"] as const).map((decision) => (
                <button
                  key={decision}
                  type="submit"
                  name="decision"
                  value={decision}
                  className={decision === "on" ? buttonClass : secondaryButtonClass}
                  data-testid={`decide-${decision}`}
                >
                  {t(`decisions.${decision}`)}
                </button>
              ))}
            </div>
            {page.on ? <p className="text-sm text-muted">{t("decideOffHint")}</p> : null}
          </ActionForm>
        </section>
      ) : null}

      {waiting ? null : page.cleared ? (
        <details>
          <summary className={foldClass}>{t("writeNew")}</summary>
          <div className="mt-2">{writeForm}</div>
        </details>
      ) : (
        <section className="space-y-3" aria-labelledby="write">
          <h2 id="write" className="text-lg font-semibold">
            {t("write")}
          </h2>
          {writeForm}
        </section>
      )}

      {past.length > 0 ? (
        <section className="space-y-3" aria-labelledby="earlier">
          <h2 id="earlier" className="text-lg font-semibold">
            {t("earlier")}
          </h2>
          <ul className="divide-y divide-border">
            {past.map((a) => (
              <li key={a.id} className="space-y-3 py-3" data-testid="assessment-past">
                {texts(a)}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {page.nextCursor ? (
        <LinkButton href={`${here}?cursor=${page.nextCursor}`}>
          {tAll("dataProtection.more")}
        </LinkButton>
      ) : null}
      {has("club.public_pages.manage") ? (
        <LinkButton href={`/clubs/${clubId}/${ASSESSED_FUNCTIONS[fn].settings}`}>
          {t("toSettings")}
        </LinkButton>
      ) : null}
    </div>
  );
}
