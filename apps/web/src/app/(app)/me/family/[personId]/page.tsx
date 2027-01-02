// SPDX-License-Identifier: AGPL-3.0-only
// One child, or somebody who shared with me (P1.3, P3.33): what one seldom
// does. My rights, the guardians, relatives and contact persons (invite, link
// without login, change rights, resend or revoke invitations, end my
// guardianship), the picture, protected identity, own login, car pools, and
// the ways to consents, leaving a club and erasure. The everyday is on the
// child's card (/me/family). Somebody who is not my ward does not exist here.
import { enumKey } from "@laganda/i18n";
import { isFullGuardianshipKind, yearsOld } from "@laganda/shared";
import { personLabel, PersonName, RoleBadge } from "@laganda/ui";
import { BackLink, LinkRows, openerClass } from "@laganda/ui/links";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { GuardianRow, LinkForms, PendingInvitations } from "../../../../../components/family.tsx";
import { FamilyNotices } from "../../../../../components/family-notices.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { PictureEditor } from "../../../../../components/picture-editor.tsx";
import { ProtectYourself } from "../../../../../components/protect-yourself.tsx";
import { ProtectionControls } from "../../../../../components/protection.tsx";
import { myToday } from "../../../../../server/club-today.ts";
import {
  getCarpoolAge,
  getMe,
  getMyWards,
  getPerson,
  getWardGuardians,
  requireId,
} from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ personId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("family.title") };
}

export default async function WardPage({ params, searchParams }: Props) {
  const personId = requireId((await params).personId);
  const [t, me, mine, query] = await Promise.all([
    getTranslations(),
    getMe(),
    getMyWards(),
    searchParams,
  ]);
  const ward = mine.wards.find((w) => w.person.id === personId);
  if (!ward) notFound();
  const full = isFullGuardianshipKind(ward.kind);
  const [list, profile, carpoolAge] = await Promise.all([
    getWardGuardians(personId),
    full ? getPerson(personId, null) : null,
    // Car pools (P2.5): from which age the child books seats themselves.
    full ? getCarpoolAge(personId) : null,
  ]);
  const own = list.guardians.find((g) => g.isYou);
  const name = personLabel(ward.person);
  const age = ward.birthDate ? yearsOld(ward.birthDate, await myToday()) : null;
  const ownLogin =
    ward.hasLogin === false &&
    age !== null &&
    ward.ownLoginFromAge !== undefined &&
    age >= ward.ownLoginFromAge;

  return (
    <div className="space-y-8" data-testid="ward-page" data-person={personId}>
      <div className="space-y-2">
        <BackLink href="/me/family">{t("family.title")}</BackLink>
        <PageHeading
          helpTopic="family.mine"
          className="flex flex-wrap items-center gap-2 text-2xl font-semibold"
        >
          <PersonName avatar="xs" person={ward.person} protectedLabel={t("protected.tooltip")} />
        </PageHeading>
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
          {age !== null ? <span>{t("family.age", { age })}</span> : null}
          {ward.clubs?.length ? <span>{ward.clubs.map((c) => c.name).join(", ")}</span> : null}
          {ward.hasLogin ? <RoleBadge label={t("family.hasLogin")} /> : null}
        </p>
      </div>
      <FamilyNotices query={query} />
      {full && ward.protectedIdentity ? (
        <ProtectYourself selfId={me.personId} ask={Boolean(query.protectedChild)} />
      ) : null}

      {full ? (
        <>
          <Part id="guardians" title={t("family.guardiansOf", { name })}>
            <p className="text-sm">
              {t("family.myRights", {
                rights: ward.rights.map((r) => t(enumKey("guardianRights", r))).join(", "),
              })}
            </p>
            <ul className="divide-y divide-border">
              {list.guardians.map((g) => (
                <GuardianRow key={g.guardianshipId} entry={g} allowActOnBehalf />
              ))}
            </ul>
            <PendingInvitations invitations={list.invitations} />
            <details>
              <summary className={openerClass} data-testid="open-invite">
                {t("family.invite")}
              </summary>
              <div className="mt-3">
                <LinkForms wardId={personId} selfId={me.personId} fullKinds allowActOnBehalf />
              </div>
            </details>
          </Part>
          {/* Profile picture (P3.3): below the consent age only a guardian sets it. */}
          {ward.rights.includes("act_on_behalf") ? (
            <Part id="picture" title={t("family.card.picture")}>
              <details data-testid="ward-picture">
                <summary className={openerClass}>{t("pictures.wardPicture")}</summary>
                <div className="mt-3">
                  <PictureEditor person={ward.person} testId={`ward-picture-${personId}`} />
                </div>
              </details>
            </Part>
          ) : null}
          {profile?.protection ? (
            <Part id="protection" title={t("family.card.protection")}>
              <ProtectionControls
                personId={personId}
                protection={profile.protection}
                ward
                testId="ward-protection"
              />
            </Part>
          ) : null}
          {ward.hasLogin === false && ward.ownLoginFromAge !== undefined ? (
            <Part id="own-login" title={t("family.ownLogin.title")}>
              <p className="text-sm text-muted">
                {t("family.ownLogin.rule", { age: ward.ownLoginFromAge })}
              </p>
              {ownLogin ? (
                <details>
                  <summary className={openerClass} data-testid="open-own-login">
                    {t("family.ownLogin.title")}
                  </summary>
                  <ActionForm action="give-own-login" className="mt-2 space-y-2">
                    <input type="hidden" name="personId" value={personId} />
                    <label className="block space-y-1">
                      <span className="text-sm">{t("family.ownLogin.email")}</span>
                      <input
                        type="email"
                        name="email"
                        required
                        className={inputClass}
                        data-testid="own-login-email"
                      />
                    </label>
                    <button
                      type="submit"
                      className={secondaryButtonClass}
                      data-testid="own-login-submit"
                    >
                      {t("family.ownLogin.send")}
                    </button>
                  </ActionForm>
                </details>
              ) : null}
            </Part>
          ) : null}
          {carpoolAge ? (
            <Part id="carpool" title={t("family.card.carpool")}>
              <ActionForm action="carpool-age" className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="personId" value={personId} />
                <label className="block space-y-1">
                  <span className="text-sm">{t("carpool.selfBookingAge")}</span>
                  <input
                    name="age"
                    type="number"
                    min={7}
                    max={18}
                    defaultValue={carpoolAge.age ?? ""}
                    placeholder={String(carpoolAge.defaultAge)}
                    className={inputClass}
                    data-testid="carpool-age"
                  />
                </label>
                <button type="submit" className={buttonClass}>
                  {t("carpool.save")}
                </button>
                <p className="w-full text-xs text-muted">
                  {t("carpool.selfBookingAgeHint", { age: carpoolAge.defaultAge })}
                </p>
              </ActionForm>
            </Part>
          ) : null}
          <Part id="more" title={t("family.card.moreTitle")}>
            <LinkRows
              items={[
                {
                  key: "consents",
                  href: "/me/privacy#consents",
                  label: t("family.card.privacy"),
                  hint: t("family.card.privacyHint"),
                  testId: "ward-privacy",
                },
                ...(ward.clubs ?? []).map((club) => ({
                  key: club.id,
                  href: `/me/privacy/leave?clubId=${club.id}&personId=${personId}`,
                  label: t("family.card.leave", { club: club.name }),
                  testId: "ward-leave",
                })),
                ...(ward.hasLogin === false
                  ? [
                      {
                        key: "erase",
                        href: `/me/family/${personId}/erase`,
                        label: t("privacy.wardErasure.open", { name }),
                        testId: "open-ward-erasure",
                      },
                    ]
                  : []),
              ]}
            />
          </Part>
        </>
      ) : (
        <Part id="shared" title={t("family.card.rightsTitle")}>
          {own ? (
            <ul>
              <GuardianRow entry={own} allowActOnBehalf={false} />
            </ul>
          ) : null}
          <p className="text-sm text-muted">
            {t("family.sharedGuardians", {
              names: list.guardians
                .filter((g) => isFullGuardianshipKind(g.kind))
                .map((g) => personLabel(g.person))
                .join(", "),
            })}
          </p>
        </Part>
      )}
    </div>
  );
}

function Part({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className="text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}
