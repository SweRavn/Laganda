// SPDX-License-Identifier: AGPL-3.0-only
// One personal data breach (P3.31 parts C and D, ADR 0091): the clock, what is
// known, the risk, and whom to tell with a text for each. The club sends the
// report itself; nothing goes to the authority from here.
import { enumKey } from "@laganda/i18n";
import {
  BREACH_DATA_KINDS,
  BREACH_LETTERS,
  BREACH_RETENTION_YEARS,
  BREACH_RISKS,
  BREACH_TEXT_MAX,
} from "@laganda/shared";
import { formatDateTime, RoleBadge } from "@laganda/ui";
import { TextLink } from "@laganda/ui/links";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../../components/action-form.tsx";
import { minuteValue } from "../../../../../../../components/data-protection.tsx";
import { FormError } from "../../../../../../../components/form-error.tsx";
import { HistoryError } from "../../../../../../../components/history-list.tsx";
import { Markdown } from "../../../../../../../components/markdown.tsx";
import { PageHeading } from "../../../../../../../components/page-heading.tsx";
import { TapChoice } from "../../../../../../../components/tap-choice.tsx";
import { webConfig } from "../../../../../../../server/config.ts";
import { getPrivacyBreach, getSession } from "../../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string; breachId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("dataProtection.breaches.one") };
}

export default async function BreachPage({ params, searchParams }: Props) {
  const [{ clubId, breachId }, query] = await Promise.all([params, searchParams]);
  const locale = await getLocale();
  const [t, tAll, timeZone, found, session] = await Promise.all([
    getTranslations("dataProtection.breaches"),
    getTranslations(),
    getTimeZone(),
    getPrivacyBreach(clubId, breachId, locale),
    getSession(),
  ]);
  const heading = <PageHeading helpTopic="data-protection.incident">{t("one")}</PageHeading>;
  if (!found.page || !session) {
    return (
      <div className="space-y-4">
        {heading}
        {found.page ? null : <HistoryError code={found.error} />}
      </div>
    );
  }
  const b = found.page;
  const here = `/clubs/${clubId}/data-protection/breaches/${breachId}`;
  const closed = b.state === "closed";
  const authority = b.authorityContact;
  const years = BREACH_RETENTION_YEARS;
  const time = (iso: string) =>
    formatDateTime(iso, { locale, timeZone, dateStyle: "medium", timeStyle: "short" });
  const ids = (
    <>
      <input type="hidden" name="clubId" value={clubId} />
      <input type="hidden" name="breachId" value={breachId} />
      <input type="hidden" name="timeZone" value={timeZone} />
    </>
  );
  const operatorEmail = webConfig().OPERATOR_PRIVACY_EMAIL ?? webConfig().OPERATOR_CONTACT_EMAIL;
  const area = (name: "what" | "consequences" | "measures", required = false) => (
    <label className="block space-y-1">
      <span className="font-medium">{t(name)}</span>
      {name === "what" ? <span className="block text-sm text-muted">{t("whatHint")}</span> : null}
      <textarea
        name={name}
        rows={3}
        required={required}
        maxLength={BREACH_TEXT_MAX}
        defaultValue={b[name] ?? ""}
        className={inputClass}
        data-testid={`breach-${name}`}
      />
    </label>
  );
  const moment = (name: "knownAt" | "happenedAt", required = false) => (
    <label className="block space-y-1">
      <span className="font-medium">{t(name)}</span>
      <input
        type="datetime-local"
        name={name}
        required={required}
        defaultValue={minuteValue(b[name], timeZone)}
        className={inputClass}
      />
    </label>
  );

  const tell = (who: "authority" | "people") => {
    const status = b[who];
    const at = who === "authority" ? b.authorityAt : b.peopleAt;
    const why = who === "authority" ? b.authorityReason : b.peopleReason;
    const letter = BREACH_LETTERS.find((l) => l === who)!;
    return (
      <section className="space-y-3" aria-labelledby={`tell-${who}`} data-testid={`tell-${who}`}>
        <h2 id={`tell-${who}`} className="text-lg font-semibold">
          {who === "authority" ? t("authority", { authority: authority.name }) : t("people")}
        </h2>
        <p className="text-sm">
          {who === "authority"
            ? t("authorityWhat", { site: authority.url.replace(/^https:\/\//, "") })
            : t("peopleWhat")}
        </p>
        {who === "authority" ? (
          <p className="text-sm">
            <TextLink href={authority.url} rel="noopener noreferrer">
              {authority.name}
            </TextLink>
          </p>
        ) : null}
        <form method="post" action={`${here}/letters/${letter}`}>
          <input type="hidden" name="csrf" value={session.record.csrf} />
          <button type="submit" className={secondaryButtonClass} data-testid={`letter-${letter}`}>
            {t(who === "authority" ? "authorityLetter" : "peopleLetter")}
          </button>
        </form>
        {status === "undecided" ? null : (
          <div data-testid={`told-${who}`}>
            <p className="font-medium">
              {status === "told" && at
                ? t("told", { when: time(at) })
                : tAll(enumKey("dataProtection.breaches.tellings", status))}
            </p>
            {why ? <p className="whitespace-pre-line [overflow-wrap:anywhere]">{why}</p> : null}
          </div>
        )}
        {closed ? null : (
          <ActionForm action="privacy-breach-tell" back={here} className="space-y-3">
            {ids}
            <input type="hidden" name="who" value={who} />
            <label className="block space-y-1 text-sm">
              <span>{t("toldAt")}</span>
              <input
                type="datetime-local"
                name="at"
                defaultValue={minuteValue(at ?? new Date().toISOString(), timeZone)}
                className={inputClass}
              />
            </label>
            <label className="block space-y-1 text-sm">
              <span>{t("tellReason")}</span>
              <span className="block text-muted">{t("tellReasonHint")}</span>
              <textarea
                name="reason"
                rows={2}
                maxLength={BREACH_TEXT_MAX}
                defaultValue={why ?? ""}
                className={inputClass}
                data-testid={`why-${who}`}
              />
            </label>
            <div className="flex flex-wrap gap-2">
              {(["told", "not_needed"] as const).map((s) => (
                <TapChoice
                  key={s}
                  name="status"
                  value={s}
                  chosen={status === s}
                  testId={`${who}-${s}`}
                >
                  {t(`tellings.${s}`)}
                </TapChoice>
              ))}
            </div>
          </ActionForm>
        )}
      </section>
    );
  };

  return (
    <div className="max-w-3xl space-y-8" data-testid="breach-page">
      <div className="space-y-2">
        {heading}
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
          <RoleBadge label={t(b.state)} />
          {b.source === "operator" ? <RoleBadge label={t("fromOperatorBadge")} /> : null}
          {b.reference}
        </p>
      </div>
      <FormError code={query.error} />
      {!closed && b.authority === "undecided" && b.risk !== "none" ? (
        <p className="rounded-md bg-protected-soft px-3 py-2" data-testid="breach-clock">
          {t(b.late ? "clockLate" : "clock", { authority: authority.name, when: time(b.dueAt) })}
        </p>
      ) : null}
      {closed && b.closedAt ? <p>{t("closedNote", { when: time(b.closedAt), years })}</p> : null}

      {b.fromOperator ? (
        <section
          className="space-y-3 rounded-lg border border-border bg-raised p-4"
          aria-labelledby="operator"
          data-testid="breach-operator"
        >
          <h2 id="operator" className="text-lg font-semibold">
            {t("operator")}
          </h2>
          <p className="font-medium">{b.fromOperator.title}</p>
          <Markdown source={b.fromOperator.body} />
          <p className="text-sm">{t("operatorWhat")}</p>
          {operatorEmail ? (
            <p className="text-sm">{t("operatorAsk", { email: operatorEmail })}</p>
          ) : null}
        </section>
      ) : null}

      <section className="space-y-3" aria-labelledby="facts">
        <h2 id="facts" className="text-lg font-semibold">
          {t("facts")}
        </h2>
        <ActionForm action="privacy-breach-facts" back={here} guard>
          <fieldset disabled={closed} className="space-y-3">
            {ids}
            {area("what", b.what !== null)}
            <div className="grid gap-3 sm:grid-cols-2">
              {moment("knownAt", true)}
              {moment("happenedAt")}
            </div>
            <fieldset className="space-y-1">
              <legend className="font-medium">{t("dataKinds")}</legend>
              <div className="grid gap-x-4 sm:grid-cols-2">
                {BREACH_DATA_KINDS.map((kind) => (
                  <label key={kind} className="flex min-h-11 items-center gap-2">
                    <input
                      type="checkbox"
                      name="dataKind"
                      value={kind}
                      defaultChecked={b.dataKinds.includes(kind)}
                      data-testid={`kind-${kind}`}
                    />
                    {tAll(enumKey("dataProtection.breaches.kinds", kind))}
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="block space-y-1">
              <span className="font-medium">{t("peopleCount")}</span>
              <input
                type="number"
                name="peopleCount"
                min={0}
                inputMode="numeric"
                defaultValue={b.peopleCount ?? ""}
                className={inputClass}
              />
            </label>
            {area("consequences")}
            {area("measures")}
            {closed ? null : (
              <button type="submit" className={buttonClass} data-testid="breach-save">
                {t("save")}
              </button>
            )}
          </fieldset>
        </ActionForm>
      </section>

      <section className="space-y-3" aria-labelledby="risk">
        <h2 id="risk" className="text-lg font-semibold">
          {t("risk")}
        </h2>
        <p className="text-sm">{t("riskHelp")}</p>
        <ActionForm action="privacy-breach-risk" back={here} className="flex flex-wrap gap-2">
          {ids}
          {BREACH_RISKS.map((risk) => (
            <TapChoice
              key={risk}
              name="risk"
              value={risk}
              chosen={b.risk === risk}
              disabled={closed}
              testId={`risk-${risk}`}
            >
              {tAll(enumKey("dataProtection.breaches.risks", risk))}
            </TapChoice>
          ))}
        </ActionForm>
        <p className="text-sm" data-testid="risk-hint">
          {tAll(enumKey("dataProtection.breaches.riskHints", b.risk))}
        </p>
      </section>

      {tell("authority")}
      {tell("people")}

      <section className="space-y-2" aria-labelledby="end">
        <h2 id="end" className="sr-only">
          {t(closed ? "reopen" : "close")}
        </h2>
        {b.missing.length > 0 ? (
          <div data-testid="breach-missing">
            <p>{t("missingTitle")}</p>
            <ul className="list-disc pl-6">
              {b.missing.map((m) => (
                <li key={m}>{tAll(enumKey("dataProtection.breaches.missing", m))}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {closed ? (
          <ActionForm action="privacy-breach-reopen" back={here}>
            {ids}
            <button type="submit" className={secondaryButtonClass} data-testid="breach-reopen">
              {t("reopen")}
            </button>
          </ActionForm>
        ) : b.missing.length === 0 ? (
          <ActionForm action="privacy-breach-close" back={here} className="space-y-2">
            {ids}
            <p className="text-sm">{t("closeWhat", { years })}</p>
            <button type="submit" className={buttonClass} data-testid="breach-close">
              {t("close")}
            </button>
          </ActionForm>
        ) : null}
      </section>
    </div>
  );
}
