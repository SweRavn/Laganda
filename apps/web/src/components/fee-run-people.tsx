// SPDX-License-Identifier: AGPL-3.0-only
// The check before invoicing on a fee run's page (P3.40 B, ADR 0102): who
// comes less often than the club's limit and may be left out or asked about,
// how many were not checked, and who was left out. Only names and groups:
// the leaders know the rest.
import type { FeeInvoiceRun, FeeRunPerson, FeeRunPersonPage } from "@laganda/shared";
import { PersonName } from "@laganda/ui";
import { LinkButton, TextLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { ActionForm, secondaryButtonClass } from "./action-form.tsx";

const sectionClass = "space-y-2 rounded-lg border border-border bg-raised p-4";

export async function FeeRunPeople({
  clubId,
  run,
  below,
  leftOut,
  open,
  mayEndMembership,
}: {
  clubId: string;
  run: FeeInvoiceRun;
  below: FeeRunPersonPage | null;
  leftOut: FeeRunPersonPage | null;
  /** The preview waits, or is worked out again: people can be left out and put back. */
  open: boolean;
  mayEndMembership: boolean;
}) {
  const t = await getTranslations();
  const here = `/clubs/${clubId}/fees/runs/${run.id}`;
  const protectedLabel = t("protected.tooltip");
  const row = (p: FeeRunPerson) => (
    <li key={p.id} className="space-y-2 py-3" data-testid="fee-run-person">
      {p.person ? (
        <PersonName person={p.person} protectedLabel={protectedLabel} />
      ) : (
        <span className="text-muted">{t("fees.runHiddenPerson")}</span>
      )}
      {p.groups.map((g) => (
        <span key={g.id} className="block text-sm" data-testid="fee-run-person-group">
          {g.answer
            ? t("fees.check.answered", { group: g.name, answer: g.answer })
            : g.asked
              ? t("fees.check.asked", { group: g.name })
              : g.name}
        </span>
      ))}
      {p.leftOutBy ? (
        <span className="block text-sm text-muted">
          {t("fees.check.leftOutBy")}{" "}
          <PersonName person={p.leftOutBy} protectedLabel={protectedLabel} />
        </span>
      ) : null}
      {p.person && p.groups.some((g) => g.answer === "has_stopped") ? (
        <p className="text-sm" data-testid="fee-run-person-stopped">
          {mayEndMembership ? (
            <TextLink href={`/people/${p.person.id}?clubId=${clubId}`}>
              {t("fees.check.endMembership")}
            </TextLink>
          ) : (
            t("fees.check.tellRegistrar")
          )}
        </p>
      ) : null}
      {open && p.person ? (
        <div className="flex flex-wrap gap-2">
          <ActionForm action="leave-out-of-fee-run">
            <Hidden clubId={clubId} runId={run.id} personId={p.person.id} />
            <button
              type="submit"
              name="leftOut"
              value={p.leftOut ? "false" : "true"}
              className={secondaryButtonClass}
              data-testid={p.leftOut ? "fee-run-put-back" : "fee-run-leave-out"}
            >
              {t(p.leftOut ? "fees.check.putBack" : "fees.check.leaveOut")}
            </button>
          </ActionForm>
          {p.groups.some((g) => !g.asked) ? (
            <ActionForm action="ask-fee-run-leaders">
              <Hidden clubId={clubId} runId={run.id} personId={p.person.id} />
              <button type="submit" className={secondaryButtonClass} data-testid="fee-run-ask">
                {t("fees.check.ask")}
              </button>
            </ActionForm>
          ) : null}
        </div>
      ) : null}
    </li>
  );
  return (
    <>
      {below?.items.length ? (
        <section
          aria-labelledby="fee-run-below"
          className={sectionClass}
          data-testid="fee-run-below"
        >
          <h2 id="fee-run-below" className="text-lg font-semibold">
            {t("fees.check.title")}
          </h2>
          <p className="text-sm text-muted">{t("fees.check.hint")}</p>
          <ul className="divide-y divide-border">{below.items.map(row)}</ul>
          {below.nextCursor ? (
            <LinkButton href={`${here}?below=${below.nextCursor}`}>{t("fees.runMore")}</LinkButton>
          ) : null}
        </section>
      ) : null}
      {open && run.status === "previewed" && run.notChecked ? (
        <p className="text-sm text-muted" data-testid="fee-run-not-checked">
          {t("fees.check.notChecked", { count: run.notChecked })}
        </p>
      ) : null}
      {leftOut?.items.length ? (
        <section
          aria-labelledby="fee-run-left-out"
          className={sectionClass}
          data-testid="fee-run-left-out"
        >
          <h2 id="fee-run-left-out" className="text-lg font-semibold">
            {t("fees.check.leftOutTitle")}
          </h2>
          <p className="text-sm text-muted">{t("fees.check.leftOutHint")}</p>
          <ul className="divide-y divide-border">{leftOut.items.map(row)}</ul>
          {leftOut.nextCursor ? (
            <LinkButton href={`${here}?leftOut=${leftOut.nextCursor}`}>
              {t("fees.runMore")}
            </LinkButton>
          ) : null}
        </section>
      ) : null}
    </>
  );
}

function Hidden(ids: { clubId: string; runId: string; personId: string }) {
  return Object.entries(ids).map(([name, value]) => (
    <input key={name} type="hidden" name={name} value={value} />
  ));
}
