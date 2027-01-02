// SPDX-License-Identifier: AGPL-3.0-only
// My family (P1.3): duplicates to merge, a card per child with the everyday
// (the next activity, the groups, the chats; P3.33, W18), what is shared with
// me as a relative or contact person, the people who help me, and "Add
// child". What one seldom does for a child is on the child's own page
// ([personId]). The same few reads however many children: none per child.

import { isFullGuardianshipKind, isLinkedGuardianshipKind, yearsOld } from "@laganda/shared";
import { personLabel, PersonName, RoleBadge } from "@laganda/ui";
import { GoLink, LinkButton, LinkRows, openerClass } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass, inputClass } from "../../../../components/action-form.tsx";
import { ClubTime } from "../../../../components/club-time.tsx";
import { GuardianRow, LinkForms, PendingInvitations } from "../../../../components/family.tsx";
import { FamilyNotices } from "../../../../components/family-notices.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { ProtectYourself } from "../../../../components/protect-yourself.tsx";
import { myToday } from "../../../../server/club-today.ts";
import {
  getFamilyDuplicates,
  getMe,
  getMyGroups,
  getMyWards,
  getSchedule,
  getTrustedPeople,
} from "../../../../server/data.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** How far ahead a child's next activity is looked for. */
const AHEAD_MS = 28 * 86_400_000;

export async function generateMetadata() {
  return { title: (await getTranslations())("family.title") };
}

export default async function FamilyPage({ searchParams }: Props) {
  const now = Date.now();
  const [today, t, me, mine, groups, schedule, trusted, duplicates, query] = await Promise.all([
    myToday(new Date(now)),
    getTranslations(),
    getMe(),
    getMyWards(),
    getMyGroups(),
    getSchedule(new Date(now).toISOString(), new Date(now + AHEAD_MS).toISOString()),
    getTrustedPeople(),
    getFamilyDuplicates(),
    searchParams,
  ]);
  const children = mine.wards.filter((w) => isFullGuardianshipKind(w.kind));
  const sharedWithMe = mine.wards.filter((w) => isLinkedGuardianshipKind(w.kind));
  const protectedLabel = t("protected.tooltip");
  const date = (value: string) => new Date(value);

  return (
    <div className="space-y-8" data-testid="family">
      <PageHeading helpTopic="family.mine">{t("family.title")}</PageHeading>
      <FamilyNotices query={query} />
      {children.some((w) => w.protectedIdentity === true) ? (
        <ProtectYourself selfId={me.personId} ask={Boolean(query.protectedChild)} />
      ) : null}

      {duplicates.pairs.length > 0 || duplicates.merges.length > 0 ? (
        <section aria-labelledby="family-duplicates" className="space-y-3" data-testid="duplicates">
          <h2 id="family-duplicates" className="text-lg font-semibold">
            {t("family.duplicates.title")}
          </h2>
          {duplicates.pairs.map((pair) => (
            <div
              key={`${pair.person.person.id}-${pair.duplicate.person.id}`}
              className="space-y-2 rounded-md border border-protected p-3"
              data-testid="duplicate-pair"
            >
              <p>{t("family.duplicates.notice", { name: personLabel(pair.person.person) })}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                {[pair.person, pair.duplicate].map((side) => (
                  <dl key={side.person.id} className="rounded-md bg-surface p-2 text-sm">
                    <dt className="font-medium">
                      <PersonName
                        avatar="xs"
                        person={side.person}
                        protectedLabel={protectedLabel}
                      />
                    </dt>
                    <dd>
                      {side.birthDate
                        ? t("family.born", { date: date(`${side.birthDate}T00:00:00Z`) })
                        : null}
                    </dd>
                    <dd>
                      {side.clubs.length
                        ? side.clubs.map((c) => c.name).join(", ")
                        : t("family.duplicates.noClubs")}
                    </dd>
                    <dd>
                      {t("family.duplicates.guardians", {
                        names: side.guardians.map((g) => personLabel(g)).join(", "),
                      })}
                    </dd>
                  </dl>
                ))}
              </div>
              {pair.canMerge ? (
                <ActionForm action="merge-people">
                  <input type="hidden" name="personId" value={pair.person.person.id} />
                  <input type="hidden" name="duplicatePersonId" value={pair.duplicate.person.id} />
                  <button type="submit" className={buttonClass} data-testid="merge">
                    {t("family.duplicates.merge")}
                  </button>
                </ActionForm>
              ) : (
                <p className="text-sm text-muted">{t("family.duplicates.otherMerges")}</p>
              )}
            </div>
          ))}
          {duplicates.merges.map((merge) => (
            <ActionForm
              key={merge.mergeId}
              action="undo-merge"
              className="flex flex-wrap items-center gap-2"
              testId="undo-merge"
            >
              <input type="hidden" name="mergeId" value={merge.mergeId} />
              <span className="text-sm">
                {t("family.duplicates.merged", {
                  name: personLabel(merge.kept),
                  date: date(merge.undoUntil),
                })}
              </span>
              <button type="submit" className={buttonClass} data-testid="undo">
                {t("family.duplicates.undo")}
              </button>
            </ActionForm>
          ))}
        </section>
      ) : null}

      <section aria-labelledby="family-children" className="space-y-4">
        <h2 id="family-children" className="text-lg font-semibold">
          {t("family.children")}
        </h2>
        {children.length === 0 ? <p className="text-muted">{t("family.noChildren")}</p> : null}
        <div className="grid gap-4 md:grid-cols-2">
          {children.map((ward) => {
            const next = schedule.items.find(
              (e) => e.status === "scheduled" && e.people.some((p) => p.id === ward.person.id),
            );
            const wardGroups =
              groups.wards.find((w) => w.personId === ward.person.id)?.groups ?? [];
            const name = personLabel(ward.person);
            const age = ward.birthDate ? yearsOld(ward.birthDate, today) : null;
            return (
              <article
                key={ward.person.id}
                className="space-y-2 rounded-md border border-border p-4"
                data-testid="ward"
                data-person={ward.person.id}
              >
                <h3 className="flex flex-wrap items-center gap-2 text-lg font-medium">
                  <GoLink href={`/people/${ward.person.id}`}>
                    <PersonName avatar="xs" person={ward.person} protectedLabel={protectedLabel} />
                  </GoLink>
                  {age !== null ? (
                    <span className="text-sm text-muted">{t("family.age", { age })}</span>
                  ) : null}
                  {ward.hasLogin ? <RoleBadge label={t("family.hasLogin")} /> : null}
                </h3>
                {next ? null : (
                  <p className="text-sm text-muted">
                    {/* Not all was read (there is more, or I view as another child): nothing is claimed. */}
                    {schedule.nextCursor ||
                    !schedule.people.some((p) => p.id === ward.person.id) ? (
                      <LinkButton href={`/?person=${ward.person.id}&weeks=4`}>
                        {t("family.card.schedule")}
                      </LinkButton>
                    ) : (
                      t("family.card.noNext")
                    )}
                  </p>
                )}
                <LinkRows
                  items={[
                    ...(next
                      ? [
                          {
                            key: "next",
                            href: `/activities/${next.activityId}`,
                            label: `${t("family.card.next")}: ${next.title}`,
                            hint: (
                              <>
                                <ClubTime
                                  value={next.startsAt}
                                  timeZone={next.club.timeZone}
                                  dateStyle="medium"
                                  {...(next.allDay ? {} : { timeStyle: "short" as const })}
                                />
                                {next.place ? ` · ${next.place}` : null}
                              </>
                            ),
                            testId: "ward-next",
                          },
                        ]
                      : []),
                    ...wardGroups.map(({ group, club }) => ({
                      key: group.id,
                      href: `/groups/${group.id}`,
                      label: group.name,
                      hint: club.name,
                      testId: "ward-group",
                    })),
                    // Chat (P2.1 part B, ADR 0047 rule 6): the child's chats and who is in them.
                    {
                      key: "chats",
                      href: `/me/family/${ward.person.id}/chats`,
                      label: t("chat.wardChats"),
                      testId: "ward-chats",
                    },
                    {
                      key: "manage",
                      href: `/me/family/${ward.person.id}`,
                      label: t("family.card.manage", { name }),
                      hint: t("family.card.manageHint"),
                      testId: "ward-manage",
                    },
                  ]}
                />
              </article>
            );
          })}
        </div>
      </section>

      {sharedWithMe.length > 0 ? (
        <section aria-labelledby="family-shared" className="space-y-3" data-testid="shared-with-me">
          <h2 id="family-shared" className="text-lg font-semibold">
            {t("family.sharedWithMe")}
          </h2>
          <LinkRows
            items={sharedWithMe.map((w) => ({
              key: w.person.id,
              href: `/me/family/${w.person.id}`,
              label: <PersonName avatar="xs" person={w.person} protectedLabel={protectedLabel} />,
              hint: t("family.card.manageShared"),
              testId: "shared-ward",
            }))}
          />
        </section>
      ) : null}

      <section aria-labelledby="family-helpers" className="space-y-3" data-testid="trusted-people">
        <h2 id="family-helpers" className="text-lg font-semibold">
          {t("family.helpers.title")}
        </h2>
        <p className="text-sm text-muted">{t("family.helpers.intro")}</p>
        {trusted.people.length === 0 ? (
          <p className="text-muted">{t("family.helpers.none")}</p>
        ) : (
          <ul className="divide-y divide-border">
            {trusted.people.map((g) => (
              <GuardianRow key={g.guardianshipId} entry={g} allowActOnBehalf={trusted.canLink} />
            ))}
          </ul>
        )}
        <PendingInvitations invitations={trusted.invitations} />
        {trusted.canLink ? (
          <details>
            <summary className={openerClass} data-testid="open-helper">
              {t("family.helpers.add")}
            </summary>
            <div className="mt-3">
              <LinkForms
                wardId={me.personId}
                selfId={me.personId}
                fullKinds={false}
                allowActOnBehalf
              />
            </div>
          </details>
        ) : (
          <p className="text-sm text-muted">{t("family.helpers.tooYoung")}</p>
        )}
      </section>

      <section aria-labelledby="family-add" className="space-y-3">
        <h2 id="family-add" className="text-lg font-semibold">
          {t("family.addChild.title")}
        </h2>
        <p className="text-sm text-muted">{t("family.addChild.intro")}</p>
        <details open={children.length === 0 || query.invalid === "add-child"}>
          <summary className={openerClass} data-testid="open-add-child">
            {t("family.addChild.title")}
          </summary>
          <ActionForm
            action="add-child"
            className="mt-3 grid gap-3 sm:grid-cols-2"
            testId="add-child"
          >
            <label className="block space-y-1">
              <span className="text-sm">{t("family.givenName")}</span>
              <input
                name="givenName"
                required
                maxLength={100}
                className={inputClass}
                data-testid="child-given"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-sm">{t("family.familyName")}</span>
              <input
                name="familyName"
                required
                maxLength={100}
                className={inputClass}
                data-testid="child-family"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-sm">{t("family.addChild.birthDate")}</span>
              <input
                type="date"
                name="birthDate"
                required
                className={inputClass}
                data-testid="child-birth"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-sm">{t("family.addChild.pin")}</span>
              <input name="personalIdentityNumber" maxLength={20} className={inputClass} />
            </label>
            <label className="block space-y-1">
              <span className="text-sm">{t("family.addChild.pinCountry")}</span>
              <select name="pinCountry" className={inputClass} defaultValue="SE">
                <option value="SE">{t("family.addChild.countries.SE")}</option>
                <option value="NO">{t("family.addChild.countries.NO")}</option>
              </select>
            </label>
            <label className="flex items-start gap-2 sm:col-span-2">
              <input
                type="checkbox"
                name="protectedIdentity"
                value="1"
                data-testid="add-child-protected"
              />
              <span>
                <span className="font-medium">{t("protection.addChild")}</span>
                <span className="block text-sm text-muted">{t("protection.addChildHint")}</span>
              </span>
            </label>
            <label className="block space-y-1">
              <span className="text-sm">{t("family.addChild.iAm")}</span>
              <select name="kind" className={inputClass} defaultValue="parent">
                <option value="parent">{t("guardianKinds.parent")}</option>
                <option value="legal_guardian">{t("guardianKinds.legal_guardian")}</option>
              </select>
            </label>
            <div className="sm:col-span-2">
              <button type="submit" className={buttonClass} data-testid="add-child-submit">
                {t("family.addChild.submit")}
              </button>
            </div>
          </ActionForm>
        </details>
      </section>
    </div>
  );
}
