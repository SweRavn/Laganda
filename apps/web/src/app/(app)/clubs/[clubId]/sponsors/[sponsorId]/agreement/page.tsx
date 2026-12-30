// SPDX-License-Identifier: AGPL-3.0-only
// An agreement with a sponsor (P3.12): a new one, one that takes over from
// another (?renew=, on the days after it, nothing renews by itself) or one to
// change (?id=). Beside the form is how the logo will look at the places and
// the level chosen. What is invoiced stays as it is.
import {
  addDays,
  isRestrictedBusiness,
  localDate,
  renewedDates,
  SPONSOR_LEVELS,
  SPONSOR_PLACEMENTS,
} from "@laganda/shared";
import { BackLink } from "@laganda/ui/links";
import { forbidden, notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../../components/action-form.tsx";
import { money } from "../../../../../../../components/billing.tsx";
import { date } from "../../../../../../../components/fees.tsx";
import { FormError } from "../../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../../components/page-heading.tsx";
import {
  levelNamer,
  PLACE,
  PlacementPreview,
  sponsorAccess,
} from "../../../../../../../components/sponsors.tsx";
import { getLastingGroups, getSponsor, requireSession } from "../../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string; sponsorId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props) {
  const { clubId, sponsorId } = await params;
  const [t, sponsor] = await Promise.all([getTranslations(), getSponsor(clubId, sponsorId)]);
  return { title: t("sponsors.agreementWith", { name: sponsor.name }) };
}

const typed = (minor: number) => (minor / 100).toFixed(2).replace(".", ",").replace(",00", "");
/** Rows for days and amounts of one's own; more come when these are saved. */
const FREE_ROWS = 2;
const OWN_ROWS =
  "hidden group-has-[[data-split]_option[value=own]:checked]/agreement:block space-y-2";

export default async function AgreementPage({ params, searchParams }: Props) {
  const [{ clubId, sponsorId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations("sponsors"),
    getLocale(),
  ]);
  const [{ club, canManage }, sponsor, groups, session] = await Promise.all([
    sponsorAccess(clubId),
    getSponsor(clubId, sponsorId),
    getLastingGroups(clubId),
    requireSession(),
  ]);
  if (!canManage) forbidden();
  const levelName = await levelNamer(sponsor.levelNames);
  const wanted = query.id ?? query.renew;
  const found = sponsor.agreements.find((a) => a.id === wanted) ?? null;
  if (wanted && !found) notFound();
  /** The one that is changed; the others are only where a new one begins. */
  const present = query.id ? found : null;
  const today = localDate(new Date(), club.timeZone);
  const dates = present
    ? present
    : found
      ? renewedDates(found)
      : {
          startsOn: today,
          endsOn: addDays(`${Number(today.slice(0, 4)) + 1}${today.slice(4)}`, -1),
        };
  const handled = present?.instalments.filter((i) => i.handledOn !== null) ?? [];
  const open = present?.instalments.filter((i) => i.handledOn === null) ?? [];
  const path = `/clubs/${club.id}/sponsors/${sponsor.id}`;
  const restricted = isRestrictedBusiness(sponsor.business);
  const ids = (
    <>
      <input type="hidden" name="clubId" value={club.id} />
      <input type="hidden" name="sponsorId" value={sponsor.id} />
      {present ? <input type="hidden" name="agreementId" value={present.id} /> : null}
    </>
  );
  const shownGroups = groups.filter((g) => !g.archived || g.id === found?.group?.id);
  return (
    <div className="space-y-6" data-testid="agreement-page">
      <div className="space-y-2">
        <BackLink href={path}>{sponsor.name}</BackLink>
        <PageHeading helpTopic="sponsors.register">
          {t(present ? "changeAgreement" : found ? "renewAgreement" : "newAgreement")}
        </PageHeading>
        {found && !present ? <p className="max-w-prose text-muted">{t("renewHint")}</p> : null}
      </div>
      <FormError code={query.error} />
      <ActionForm
        action={present ? "sponsor-agreement-save" : "sponsor-agreement-create"}
        className="group/agreement grid items-start gap-6 lg:grid-cols-2"
        testId="agreement-form"
        guard
      >
        <div className="min-w-0 space-y-4">
          {ids}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="block text-sm font-medium">{t("fields.group")}</span>
              <select
                name="groupId"
                defaultValue={found?.group?.id ?? ""}
                disabled={handled.length > 0}
                className={inputClass}
                data-testid="agreement-group"
              >
                <option value="">{t("wholeClub")}</option>
                {shownGroups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
              {handled.length > 0 ? (
                <input type="hidden" name="groupId" value={found?.group?.id ?? ""} />
              ) : null}
            </label>
            <label className="space-y-1">
              <span className="block text-sm font-medium">{t("fields.level")}</span>
              <select
                name="level"
                defaultValue={found?.level ?? "partner"}
                className={inputClass}
                data-testid="agreement-level"
              >
                {SPONSOR_LEVELS.map((level) => (
                  <option key={level} value={level}>
                    {levelName(level)}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-sm font-medium">{t("fields.startsOn")}</span>
              <input
                type="date"
                name="startsOn"
                required
                defaultValue={dates.startsOn}
                className={inputClass}
              />
            </label>
            <label className="space-y-1">
              <span className="block text-sm font-medium">{t("fields.endsOn")}</span>
              <input
                type="date"
                name="endsOn"
                required
                defaultValue={dates.endsOn}
                className={inputClass}
                data-testid="agreement-ends"
              />
            </label>
          </div>
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="block text-sm font-medium">{t("fields.amount")}</span>
                <input
                  name="amount"
                  inputMode="decimal"
                  defaultValue={found?.amountMinor ? typed(found.amountMinor) : ""}
                  className={inputClass}
                  data-testid="agreement-amount"
                />
              </label>
              <label className="space-y-1">
                <span className="block text-sm font-medium">{t("instalments")}</span>
                <select
                  name="split"
                  data-split
                  defaultValue={
                    open.length > 0
                      ? "own"
                      : !present && found?.instalments.length
                        ? String(found.instalments.length)
                        : "none"
                  }
                  className={inputClass}
                  data-testid="agreement-split"
                >
                  <option value="none">{t("split.none")}</option>
                  {[...new Set([1, 2, 3, 4, 12, ...(found ? [found.instalments.length] : [])])]
                    .filter((n) => n > 0)
                    .sort((a, b) => a - b)
                    .map((n) => (
                      <option key={n} value={n}>
                        {t("split.parts", { count: n })}
                      </option>
                    ))}
                  <option value="own">{t("split.own")}</option>
                </select>
              </label>
            </div>
            {handled.length > 0 ? (
              <div className="text-sm">
                <input
                  type="hidden"
                  name="handledMinor"
                  value={handled.reduce((sum, i) => sum + i.amountMinor, 0)}
                />
                <p>{t("invoicedAlready")}</p>
                <ul>
                  {handled.map((i) => (
                    <li key={i.id}>
                      {date(locale, i.dueOn)} ·{" "}
                      {money(locale, i.amountMinor, present?.currency ?? "SEK")}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <fieldset className={OWN_ROWS} data-testid="agreement-parts">
              <legend className="text-sm text-muted">{t("split.ownHint")}</legend>
              {[...open, ...Array.from({ length: FREE_ROWS }, () => null)].map((i, n) => (
                <div key={n} className="flex gap-3">
                  <input
                    type="date"
                    name={`part.${n}.dueOn`}
                    aria-label={t("split.day", { n: n + 1 })}
                    defaultValue={i?.dueOn ?? ""}
                    className={inputClass}
                  />
                  <input
                    name={`part.${n}.amount`}
                    inputMode="decimal"
                    aria-label={t("split.amount", { n: n + 1 })}
                    defaultValue={i ? typed(i.amountMinor) : ""}
                    className={inputClass}
                  />
                </div>
              ))}
            </fieldset>
          </div>
          <label className="block space-y-1">
            <span className="block text-sm font-medium">{t("fields.inKind")}</span>
            <textarea
              name="inKind"
              rows={2}
              maxLength={1000}
              defaultValue={found?.inKind ?? ""}
              className={inputClass}
            />
          </label>
          <label className="block space-y-1">
            <span className="block text-sm font-medium">{t("fields.promised")}</span>
            <textarea
              name="promised"
              rows={2}
              maxLength={2000}
              defaultValue={found?.promised ?? ""}
              className={inputClass}
            />
          </label>
          <fieldset className="space-y-1">
            <legend className="text-sm font-medium">{t("fields.placements")}</legend>
            {SPONSOR_PLACEMENTS.map((placement) => (
              <label key={placement} className="flex min-h-11 items-center gap-2">
                <input
                  type="checkbox"
                  name="placement"
                  value={placement}
                  data-place={PLACE[placement]}
                  defaultChecked={found?.placements.includes(placement) ?? false}
                  disabled={restricted && placement === "public_page"}
                  data-testid={`placement-${placement}`}
                />
                {t(`placements.${placement}`)}
              </label>
            ))}
            <p className="max-w-prose text-sm text-muted">
              {t(restricted ? "placementsRestricted" : "placementsHint")}
            </p>
          </fieldset>
          <div className="flex flex-wrap gap-3">
            {present ? (
              <button type="submit" className={buttonClass} data-testid="agreement-save">
                {t("save")}
              </button>
            ) : (
              <>
                <button
                  type="submit"
                  name="status"
                  value="active"
                  className={buttonClass}
                  data-testid="agreement-activate"
                >
                  {t("saveActive")}
                </button>
                <button
                  type="submit"
                  name="status"
                  value="draft"
                  className={secondaryButtonClass}
                  data-testid="agreement-draft"
                >
                  {t("saveDraft")}
                </button>
              </>
            )}
          </div>
        </div>
        <section aria-labelledby="agreement-preview" className="min-w-0 space-y-3">
          <h2 id="agreement-preview" className="text-lg font-semibold">
            {t("preview")}
          </h2>
          <p className="max-w-prose text-sm text-muted">{t("previewHint")}</p>
          <PlacementPreview sponsor={sponsor} />
        </section>
      </ActionForm>

      {present ? (
        <section aria-labelledby="agreement-status" className="space-y-2">
          <h2 id="agreement-status" className="text-lg font-semibold">
            {t("status.title", { state: t(`states.${present.state}`) })}
          </h2>
          <p className="max-w-prose text-sm text-muted">{t(`status.${present.status}`)}</p>
          <ActionForm action="sponsor-agreement-status">
            {ids}
            <button
              type="submit"
              name="status"
              value={present.status === "active" ? "ended" : "active"}
              className={present.status === "active" ? secondaryButtonClass : buttonClass}
              data-testid="agreement-status-change"
            >
              {t(present.status === "active" ? "status.end" : "status.start")}
            </button>
          </ActionForm>
        </section>
      ) : null}

      {present ? (
        <section aria-labelledby="agreement-file" className="space-y-3">
          <h2 id="agreement-file" className="text-lg font-semibold">
            {t("file.title")}
          </h2>
          <p className="max-w-prose text-sm text-muted">{t("file.text")}</p>
          {present.document ? (
            <ActionForm
              action="sponsor-document-remove"
              className="flex flex-wrap items-center gap-3"
            >
              {ids}
              <span>{present.document.name}</span>
              <button type="submit" className={secondaryButtonClass}>
                {t("file.remove")}
              </button>
            </ActionForm>
          ) : (
            <form
              method="post"
              action={`/clubs/${club.id}/sponsors/agreements/${present.id}/document`}
              encType="multipart/form-data"
              className="flex flex-wrap items-end gap-3"
            >
              <input type="hidden" name="csrf" value={session.record.csrf} />
              <input type="hidden" name="back" value={`${path}/agreement?id=${present.id}`} />
              <label className="block text-sm">
                {t("file.choose")}
                <input
                  type="file"
                  name="file"
                  required
                  className="mt-1 block max-w-full text-sm"
                  data-testid="agreement-file-choose"
                />
              </label>
              <button type="submit" className={secondaryButtonClass}>
                {t("file.upload")}
              </button>
            </form>
          )}
        </section>
      ) : null}
    </div>
  );
}
