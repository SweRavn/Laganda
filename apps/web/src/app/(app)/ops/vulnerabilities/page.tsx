// SPDX-License-Identifier: AGPL-3.0-only
// Known vulnerabilities in the libraries this server runs (S.8, ADR 0111),
// for operators with `maintenance`. When the server last looked and whether
// that look got through; what may matter first; the rest folded. Nothing can
// be done here: a fix comes as a new version. Where nothing is known the page
// says so, and never "nothing found".
import { enumKey } from "@laganda/i18n";
import { isUuid, type OpsVulnerability } from "@laganda/shared";
import { foldClass, GoLink, LinkButton, TextLink } from "@laganda/ui/links";
import { forbidden, notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { one, opsFormats, type OpsPageProps } from "../../../../components/ops.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { getOpsOverview, getOpsVulnerabilities } from "../../../../server/data.ts";

export async function generateMetadata() {
  return { title: (await getTranslations())("opsVulnerabilities.title") };
}

async function Found({ items, testId }: { items: readonly OpsVulnerability[]; testId: string }) {
  const [t, word, format] = await Promise.all([
    getTranslations("opsVulnerabilities"),
    getTranslations(),
    opsFormats(),
  ]);
  return (
    <ul className="space-y-3" data-testid={testId}>
      {items.map((v) => (
        <li
          key={v.id}
          className="max-w-prose space-y-1 rounded-lg border border-border p-3"
          data-testid="vulnerability"
        >
          <h3 className="font-semibold">
            {v.library} <span className="font-normal text-muted">{v.version}</span>
          </h3>
          <p className="text-sm">
            <span className="font-medium">
              {word(enumKey("opsVulnerabilities.severity", v.severity))}
            </span>
            {" · "}
            {v.places.map((place) => word(enumKey("opsVulnerabilities.places", place))).join(", ")}
          </p>
          {/* The advisory's own words, as they were written. */}
          {v.summary ? <p lang="en">{v.summary}</p> : null}
          <p className="text-sm">{v.fixedIn ? t("fixedIn", { version: v.fixedIn }) : t("noFix")}</p>
          {v.judgement ? (
            <div className="rounded-md bg-accent-soft px-3 py-2 text-sm" data-testid="judgement">
              <p className="font-medium">{t(v.judgement.lapsed ? "judgedBefore" : "judged")}</p>
              <p lang="en">{v.judgement.reason}</p>
              {v.judgement.until ? (
                <p className="text-muted">
                  {t(v.judgement.lapsed ? "judgementLapsed" : "judgementUntil", {
                    date: format.date(v.judgement.until),
                  })}
                </p>
              ) : null}
            </div>
          ) : null}
          <p className="text-sm">
            <TextLink href={v.link} rel="noopener noreferrer">
              {t("advisory", { advisory: v.advisory })}
            </TextLink>
          </p>
        </li>
      ))}
    </ul>
  );
}

export default async function OpsVulnerabilitiesPage({ searchParams }: OpsPageProps) {
  const query = await searchParams;
  const cursor = isUuid(one(query.cursor)) ? one(query.cursor) : null;
  const [t, format, data, overview] = await Promise.all([
    getTranslations("opsVulnerabilities"),
    opsFormats(),
    getOpsVulnerabilities(cursor),
    getOpsOverview(),
  ]);
  // Turned off: the address is not there. Otherwise it is not for this operator.
  if (!data && overview?.vulnerabilityWatch !== true) notFound();
  if (!data) forbidden();
  const { look } = data;
  const matter = data.items.filter((v) => v.mayMatter);
  const rest = data.items.filter((v) => !v.mayMatter);
  return (
    <div className="space-y-8" data-testid="ops-vulnerabilities">
      <div>
        <PageHeading helpTopic="ops.vulnerabilities">{t("title")}</PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("intro")}</p>
      </div>

      <section aria-labelledby="look" className="max-w-prose space-y-2" data-testid="look">
        <h2 id="look" className="text-lg font-semibold">
          {t("look.title")}
        </h2>
        {!look ? (
          data.hasList ? (
            <p data-testid="look-never">{t("look.never")}</p>
          ) : null
        ) : (
          <>
            {look.failure ? (
              <p className="rounded-md bg-protected-soft px-3 py-2" data-testid="look-failed">
                {t("look.failed", { when: format.time(look.lookedAt), failure: look.failure })}{" "}
                {look.succeededAt
                  ? t("look.shownFrom", { when: format.time(look.succeededAt) })
                  : t("look.nothingKnown")}{" "}
                {t("look.again")}
              </p>
            ) : null}
            {look.succeededAt ? (
              <p data-testid="look-succeeded">
                {t("look.succeeded", {
                  when: format.time(look.succeededAt),
                  advisories: look.advisories ?? 0,
                  libraries: look.libraries ?? 0,
                })}
              </p>
            ) : null}
          </>
        )}
        {data.hasList || look?.succeededAt ? null : (
          <p data-testid="look-no-list">{t("look.noList")}</p>
        )}
        <p className="text-sm text-muted">{t("look.how")}</p>
      </section>

      {look?.succeededAt ? (
        <>
          {cursor ? null : (
            <section aria-labelledby="matter" className="space-y-3" data-testid="matter">
              <h2 id="matter" className="text-lg font-semibold">
                {t("matter.title")}{" "}
                <span className="font-normal text-muted" data-testid="matter-count">
                  {format.number(data.matter)}
                </span>
              </h2>
              <p className="max-w-prose text-sm text-muted">{t("matter.what")}</p>
              {matter.length === 0 ? (
                <p>{t("matter.none")}</p>
              ) : (
                <>
                  <Found items={matter} testId="matter-list" />
                  <p className="max-w-prose">
                    {t("matter.do")} <GoLink href="/ops/updates">{t("matter.updates")}</GoLink>
                  </p>
                </>
              )}
            </section>
          )}
          <section aria-labelledby="rest" className="space-y-3" data-testid="rest">
            <h2 id="rest" className="text-lg font-semibold">
              {t("rest.title")}{" "}
              <span className="font-normal text-muted" data-testid="rest-count">
                {format.number(data.found - data.matter)}
              </span>
            </h2>
            <p className="max-w-prose text-sm text-muted">{t("rest.what")}</p>
            {cursor ? (
              // A later page: everything in the order it comes.
              <Found items={data.items} testId="rest-list" />
            ) : rest.length === 0 ? null : (
              <details>
                <summary className={foldClass} data-testid="rest-open">
                  {t("rest.show")}
                </summary>
                <div className="mt-3">
                  <Found items={rest} testId="rest-list" />
                </div>
              </details>
            )}
            {data.nextCursor ? (
              <LinkButton href={`/ops/vulnerabilities?cursor=${data.nextCursor}#rest`}>
                {t("rest.more")}
              </LinkButton>
            ) : null}
          </section>
        </>
      ) : null}
    </div>
  );
}
