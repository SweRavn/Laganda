// SPDX-License-Identifier: AGPL-3.0-only
// One sponsor (P3.12): the agreements with where each shows, or why it does
// not, the logos, and what the club has written down. Those who only read
// see the same without the forms.
import { SPONSOR_BUSINESSES, SPONSOR_LOGO_BACKGROUNDS, sponsorLogoSize } from "@laganda/shared";
import { BackLink, LinkButton, TextLink } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../components/action-form.tsx";
import { money } from "../../../../../../components/billing.tsx";
import { date } from "../../../../../../components/fees.tsx";
import { FormError } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { PictureUpload } from "../../../../../../components/picture-upload.tsx";
import {
  hiddenReason,
  levelNamer,
  period,
  sponsorAccess,
} from "../../../../../../components/sponsors.tsx";
import { getSponsor, requireSession } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string; sponsorId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props) {
  const { clubId, sponsorId } = await params;
  return { title: (await getSponsor(clubId, sponsorId)).name };
}

const sectionClass = "space-y-3 rounded-lg border border-border bg-raised p-4";

export default async function SponsorPage({ params, searchParams }: Props) {
  const [{ clubId, sponsorId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations("sponsors"),
    getLocale(),
  ]);
  const [{ club, canManage }, sponsor, session] = await Promise.all([
    sponsorAccess(clubId),
    getSponsor(clubId, sponsorId),
    requireSession(),
  ]);
  const levelName = await levelNamer(sponsor.levelNames);
  const path = `/clubs/${club.id}/sponsors/${sponsor.id}`;
  const ids = (
    <>
      <input type="hidden" name="clubId" value={club.id} />
      <input type="hidden" name="sponsorId" value={sponsor.id} />
    </>
  );
  return (
    <div className="space-y-6" data-testid="sponsor-page">
      <div className="space-y-2">
        <BackLink href={`/clubs/${club.id}/sponsors`}>{t("title")}</BackLink>
        <PageHeading helpTopic="sponsors.register">{sponsor.name}</PageHeading>
        <p className="text-sm text-muted">
          {[
            t(`kinds.${sponsor.kind}`),
            t(`businesses.${sponsor.business}`),
            sponsor.archived ? t("archived") : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      <FormError code={query.error} />

      <section aria-labelledby="sponsor-agreements" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="sponsor-agreements" className="text-lg font-semibold">
            {t("agreements")}
          </h2>
          {canManage && !sponsor.archived ? (
            <LinkButton href={`${path}/agreement`} look="primary" data-testid="agreement-new">
              {t("newAgreement")}
            </LinkButton>
          ) : null}
        </div>
        {sponsor.agreements.length === 0 ? (
          <p className="text-muted">{t("noAgreement")}</p>
        ) : (
          <ul className="space-y-3">
            {sponsor.agreements.map((a) => {
              const why = hiddenReason(sponsor, a);
              return (
                <li
                  id={a.id}
                  key={a.id}
                  className={sectionClass}
                  data-testid="agreement"
                  data-state={a.state}
                >
                  <div className="space-y-1">
                    <h3 className="font-semibold">
                      {[levelName(a.level), a.group?.name].filter(Boolean).join(" · ")}
                    </h3>
                    <p className="text-sm text-muted">
                      {t(`states.${a.state}`)} · {period(locale, a)}
                    </p>
                  </div>
                  <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
                    {a.amountMinor !== null ? (
                      <>
                        <dt className="text-muted">{t("fields.amount")}</dt>
                        <dd>{money(locale, a.amountMinor, a.currency)}</dd>
                      </>
                    ) : null}
                    {a.inKind ? (
                      <>
                        <dt className="text-muted">{t("fields.inKind")}</dt>
                        <dd className="whitespace-pre-line">{a.inKind}</dd>
                      </>
                    ) : null}
                    {a.promised ? (
                      <>
                        <dt className="text-muted">{t("fields.promised")}</dt>
                        <dd className="whitespace-pre-line">{a.promised}</dd>
                      </>
                    ) : null}
                    {a.placements.length > 0 ? (
                      <>
                        <dt className="text-muted">{t("fields.placements")}</dt>
                        <dd>{a.placements.map((p) => t(`placements.${p}`)).join(", ")}</dd>
                      </>
                    ) : null}
                  </dl>
                  {why ? (
                    <p className="text-sm" data-testid="agreement-hidden">
                      {t(`hidden.${why}`)}
                    </p>
                  ) : null}
                  {a.instalments.length > 0 ? (
                    <ul className="text-sm" aria-label={t("instalments")}>
                      {a.instalments.map((i) => (
                        <li key={i.id}>
                          {date(locale, i.dueOn)} · {money(locale, i.amountMinor, a.currency)} ·{" "}
                          {i.handledOn
                            ? t("invoicedOn", { date: date(locale, i.handledOn) })
                            : t("notInvoiced")}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-3">
                    {a.document ? (
                      a.document.ready ? (
                        <TextLink
                          href={`/clubs/${club.id}/sponsors/agreements/${a.id}/document?back=${encodeURIComponent(path)}`}
                          data-testid="agreement-file"
                        >
                          {a.document.name}
                        </TextLink>
                      ) : (
                        <span role="status" className="text-sm text-muted">
                          {t("fileProcessing", { name: a.document.name })}
                        </span>
                      )
                    ) : null}
                    {canManage ? (
                      <>
                        <LinkButton
                          href={`${path}/agreement?id=${a.id}`}
                          data-testid="agreement-edit"
                        >
                          {t("change")}
                        </LinkButton>
                        {a.state !== "draft" ? (
                          <LinkButton
                            href={`${path}/agreement?renew=${a.id}`}
                            data-testid="agreement-renew"
                          >
                            {t("renew")}
                          </LinkButton>
                        ) : null}
                      </>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-labelledby="sponsor-logo" id="logo" className={sectionClass}>
        <h2 id="sponsor-logo" className="text-lg font-semibold">
          {t("logo.title")}
        </h2>
        <p className="max-w-prose text-sm">{t("logo.text")}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          {SPONSOR_LOGO_BACKGROUNDS.map((background) => {
            const logo = background === "light" ? sponsor.logo : sponsor.darkLogo;
            return (
              <div
                key={background}
                className="min-w-0 space-y-3"
                data-testid={`logo-${background}`}
              >
                <h3 className="text-sm font-medium">{t(`logo.${background}`)}</h3>
                <div
                  data-preview={background}
                  className="flex min-h-28 items-center justify-center rounded-lg border border-border bg-bg p-3 text-muted"
                >
                  {logo ? (
                    <img
                      src={logo.large}
                      alt={sponsor.name}
                      {...sponsorLogoSize("main", logo)}
                      fetchPriority="low"
                    />
                  ) : (
                    <span className="text-sm">
                      {t(background === "light" ? "logo.noneLight" : "logo.noneDark")}
                    </span>
                  )}
                </div>
                {canManage ? (
                  <PictureUpload
                    action={`${path}/logo?background=${background}`}
                    csrf={session.record.csrf}
                    status={sponsor.logoUploads[background]}
                    testId={`logo-${background}`}
                  />
                ) : null}
                {canManage && logo ? (
                  <ActionForm action="sponsor-logo-remove" back={`${path}#logo`}>
                    {ids}
                    <input type="hidden" name="background" value={background} />
                    <button type="submit" className={secondaryButtonClass}>
                      {t("logo.remove")}
                    </button>
                  </ActionForm>
                ) : null}
              </div>
            );
          })}
        </div>
      </section>

      {canManage ? (
        <section aria-labelledby="sponsor-details" className={sectionClass}>
          <h2 id="sponsor-details" className="text-lg font-semibold">
            {t("details")}
          </h2>
          <ActionForm action="sponsor-save" className="group/sponsor space-y-3" guard>
            {ids}
            <div className="grid max-w-2xl gap-3 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="block text-sm font-medium">{t("fields.name")}</span>
                <input
                  name="name"
                  required
                  maxLength={100}
                  defaultValue={sponsor.name}
                  className={inputClass}
                />
              </label>
              <label className="space-y-1">
                <span className="block text-sm font-medium">{t("fields.business")}</span>
                <select name="business" defaultValue={sponsor.business} className={inputClass}>
                  {SPONSOR_BUSINESSES.map((b) => (
                    <option key={b} value={b}>
                      {t(`businesses.${b}`)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 sm:col-span-2">
                <span className="block text-sm font-medium">{t("fields.website")}</span>
                <input
                  name="website"
                  inputMode="url"
                  maxLength={300}
                  placeholder={`https://`}
                  defaultValue={sponsor.website ?? ""}
                  className={inputClass}
                  data-testid="sponsor-website"
                />
              </label>
              <label className="space-y-1 sm:col-span-2">
                <span className="block text-sm font-medium">{t("fields.note")}</span>
                <textarea
                  name="note"
                  rows={3}
                  maxLength={2000}
                  defaultValue={sponsor.note ?? ""}
                  className={inputClass}
                />
                <span className="block text-sm text-muted">{t("noteHint")}</span>
              </label>
            </div>
            <p className="max-w-prose text-sm text-muted">{t("restrictedHint")}</p>
            <label className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                name="private"
                defaultChecked={sponsor.kind === "private"}
                data-testid="sponsor-private"
              />
              {t("fields.private")}
            </label>
            <label className="hidden min-h-11 items-center gap-2 group-has-[[name=private]:checked]/sponsor:flex">
              <input
                type="checkbox"
                name="donorAgreed"
                defaultChecked={sponsor.donorAgreed}
                data-testid="sponsor-agreed"
              />
              {t("fields.donorAgreed")}
            </label>
            <button type="submit" className={buttonClass} data-testid="sponsor-save">
              {t("save")}
            </button>
          </ActionForm>
          <ActionForm action="sponsor-archive">
            {ids}
            <button
              type="submit"
              name="archived"
              value={sponsor.archived ? "false" : "true"}
              className={secondaryButtonClass}
              data-testid="sponsor-archive"
            >
              {sponsor.archived ? t("restore") : t("archive")}
            </button>
            <p className="mt-1 max-w-prose text-sm text-muted">{t("archiveHint")}</p>
          </ActionForm>
        </section>
      ) : sponsor.website ? (
        <p>
          <TextLink href={sponsor.website} rel="noopener noreferrer">
            {sponsor.website}
          </TextLink>
        </p>
      ) : null}
    </div>
  );
}
