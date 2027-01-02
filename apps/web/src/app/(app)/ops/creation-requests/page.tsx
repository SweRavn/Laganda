// SPDX-License-Identifier: AGPL-3.0-only
// Who may start a club here, and from what age (ADR 0018), one tap each; and those who want to (P1.1;
// the page P3.26 part B): approve or refuse, with a message to the applicant
// and a reason for the operators.
import { enumKey } from "@laganda/i18n";
import { CLUB_CREATION_AGES, CLUB_CREATION_MODES, type OpsClubCreation } from "@laganda/shared";
import { LinkButton } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  inputClass,
  secondaryButtonClass,
} from "../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { one, opsFormats, type OpsPageProps, ReasonField } from "../../../../components/ops.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { TapChoice } from "../../../../components/tap-choice.tsx";
import { getOpsClubCreation, getOpsClubRequests } from "../../../../server/data.ts";

export async function generateMetadata() {
  return { title: (await getTranslations())("ops.requests.title") };
}

async function WhoMayStart({ now, saved }: { now: OpsClubCreation; saved: boolean }) {
  const [t, format] = await Promise.all([getTranslations(), opsFormats()]);
  const name = (mode: OpsClubCreation["mode"]) => t(enumKey("ops.clubCreation.mode", mode));
  return (
    <section aria-labelledby="club-creation" className="space-y-3" data-testid="club-creation">
      <h2 id="club-creation" className="text-lg font-semibold">
        {t("ops.clubCreation.title")}
      </h2>
      <p className="text-sm">
        <strong data-testid="club-creation-now">{name(now.mode)}</strong>
        <span className="text-muted">
          {" · "}
          {now.choice === "env" || !now.changedAt
            ? t("ops.clubCreation.decides.env")
            : now.changedBy
              ? t("ops.clubCreation.decides.choice", {
                  name: now.changedBy,
                  date: format.day(now.changedAt),
                })
              : t("ops.clubCreation.decides.unnamed", { date: format.day(now.changedAt) })}
        </span>
      </p>
      <ActionForm action="ops-club-creation">
        <ul className="space-y-3">
          {CLUB_CREATION_MODES.map((mode) => (
            <li key={mode} className="space-y-1">
              <TapChoice
                name="choice"
                value={mode}
                chosen={now.choice === mode}
                testId={`club-creation-${mode}`}
              >
                {name(mode)}
              </TapChoice>
              <p className="max-w-prose text-sm text-muted">
                {t(enumKey("ops.clubCreation.about", mode))}
              </p>
            </li>
          ))}
          <li className="space-y-1">
            <TapChoice
              name="choice"
              value="env"
              chosen={now.choice === "env"}
              testId="club-creation-env"
            >
              {t("ops.clubCreation.env")}
            </TapChoice>
            <p className="max-w-prose text-sm text-muted">
              {t("ops.clubCreation.envAbout", { mode: name(now.env) })}
            </p>
          </li>
        </ul>
      </ActionForm>
      <h3 className="font-medium">{t("ops.clubCreation.age.title")}</h3>
      <p className="max-w-prose text-sm text-muted">{t("ops.clubCreation.age.about")}</p>
      <ActionForm action="ops-club-creation" className="flex flex-wrap gap-2">
        {CLUB_CREATION_AGES.map((age) => (
          <TapChoice
            key={age}
            name="minimumAge"
            value={String(age)}
            chosen={now.minimumAge === age}
            testId={`club-creation-age-${age}`}
          >
            {t("ops.clubCreation.age.from", { age })}
          </TapChoice>
        ))}
      </ActionForm>
      {saved ? <Notice>{t("ops.clubCreation.saved")}</Notice> : null}
      <p className="max-w-prose text-sm">{t("ops.clubCreation.waiting")}</p>
    </section>
  );
}

export default async function OpsCreationRequestsPage({ searchParams }: OpsPageProps) {
  const query = await searchParams;
  const [t, format, now, page] = await Promise.all([
    getTranslations(),
    opsFormats(),
    getOpsClubCreation(),
    getOpsClubRequests("pending", one(query.cursor) || null),
  ]);
  if (!page || !now) forbidden();
  return (
    <div className="space-y-6" data-testid="ops-creation-requests">
      <PageHeading helpTopic="ops.requests">{t("ops.requests.title")}</PageHeading>
      <FormError code={query.error} />
      <WhoMayStart now={now} saved={query.saved === "1"} />
      <section aria-labelledby="club-requests" className="space-y-4">
        <h2 id="club-requests" className="text-lg font-semibold">
          {t("ops.requests.waiting")}
        </h2>
        {query.decided ? <Notice>{t("ops.requests.decided")}</Notice> : null}
        {page.items.length === 0 ? (
          <p className="text-muted">{t("ops.requests.empty")}</p>
        ) : (
          <ul className="space-y-4">
            {page.items.map((r) => (
              <li
                key={r.id}
                className="space-y-3 rounded-lg border border-border p-4"
                data-testid="ops-creation-request"
              >
                <div>
                  <h3 className="font-semibold">
                    {r.name} <span className="text-sm text-muted">{r.country}</span>
                  </h3>
                  <p className="text-sm text-muted">
                    {t("ops.requests.asked", { date: format.day(r.createdAt), address: r.slug })}
                  </p>
                </div>
                <ActionForm action="ops-club-request" className="space-y-3">
                  <input type="hidden" name="requestId" value={r.id} />
                  <label className="block space-y-1">
                    <span className="block text-sm font-medium">{t("ops.requests.message")}</span>
                    <input
                      name="message"
                      required
                      minLength={5}
                      maxLength={500}
                      className={inputClass}
                    />
                    <span className="block text-xs text-muted">
                      {t("ops.requests.messageHelp")}
                    </span>
                  </label>
                  <ReasonField />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="submit"
                      name="decision"
                      value="approve"
                      className={secondaryButtonClass}
                    >
                      {t("ops.requests.approve")}
                    </button>
                    <button
                      type="submit"
                      name="decision"
                      value="reject"
                      className={secondaryButtonClass}
                    >
                      {t("ops.requests.reject")}
                    </button>
                  </div>
                </ActionForm>
              </li>
            ))}
          </ul>
        )}
        {page.nextCursor ? (
          <LinkButton href={`/ops/creation-requests?cursor=${page.nextCursor}`}>
            {t("ops.more")}
          </LinkButton>
        ) : null}
      </section>
    </div>
  );
}
