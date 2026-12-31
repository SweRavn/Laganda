// SPDX-License-Identifier: AGPL-3.0-only
// "Föreningar i närheten" (P3.42 part A, ADR 0104 decisions 2-5): clubs with
// one of the club's activities, the nearest first, in the server's steps. The
// activity and how far are links, so a tap is enough and no script is needed.
// Whoever moderates a forum can invite a club to it here (part C1).
// An empty list says what to do: look further away, or choose the club's place.
import { profileName } from "@laganda/i18n";
import { type ForumSummary, isUuid, type NearbyActivity } from "@laganda/shared";
import { Choices, LinkButton, LinkRows, openerClass, TextLink } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";

import { ActionForm, secondaryButtonClass } from "../../../../../components/action-form.tsx";
import { FormError } from "../../../../../components/form-error.tsx";
import { ForumsNotice } from "../../../../../components/forums.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import {
  findForums,
  getClub,
  getForumsIModerate,
  getMyClubs,
  getNearbyClubs,
} from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const WITHIN = [10, 25, 50, 100] as const;

export async function generateMetadata() {
  return { title: (await getTranslations())("nearbyClubs.title") };
}

/** One tap for each of the forums one moderates; the club's own answer comes later. */
async function InviteToForum({
  club,
  forums,
}: {
  club: { id: string; name: string };
  forums: readonly ForumSummary[];
}) {
  const t = await getTranslations("forums.nearby");
  return (
    <details data-testid="nearby-invite">
      <summary className={openerClass} aria-label={t("inviteClub", { club: club.name })}>
        {t("invite")}
      </summary>
      <ActionForm action="forums-invite" className="mt-2 flex flex-wrap gap-2">
        <input type="hidden" name="clubId" value={club.id} />
        {forums.map((f) => (
          <button
            key={f.id}
            type="submit"
            name="forumId"
            value={f.id}
            className={secondaryButtonClass}
          >
            {f.name}
          </button>
        ))}
      </ActionForm>
    </details>
  );
}

export default async function NearbyClubsPage({ params, searchParams }: Props) {
  const [{ clubId }, query] = await Promise.all([params, searchParams]);
  const one = (value: string | string[] | undefined) =>
    typeof value === "string" ? value.slice(0, 100) : null;
  const asked = Number(query.within);
  const within = WITHIN.find((km) => km === asked) ?? 100;
  const cursor = one(query.cursor);
  const [t, all, locale, club, mine, found, forums] = await Promise.all([
    getTranslations("nearbyClubs"),
    getTranslations(),
    getLocale(),
    getClub(clubId),
    getMyClubs(),
    getNearbyClubs(clubId, {
      activity: one(query.activity),
      within,
      cursor: cursor && isUuid(cursor) ? cursor : null,
    }),
    findForums(),
  ]);
  // One's own come first in the list: no other request for whoever moderates none.
  const moderated = forums?.items.some((f) => f.moderates) ? await getForumsIModerate() : [];
  const permissions = mine.clubs.find((c) => c.club.id === club.id)?.permissions ?? [];
  const canSettings = permissions.includes("club.settings.update");
  const nameOf = (a: NearbyActivity) =>
    profileName(all, { key: a.name === null ? a.key : null, name: a.name ?? a.key });
  const chosen = found.ownActivities.find((a) => a.key === found.activity) ?? null;
  const countries = new Intl.DisplayNames([locale], { type: "region" });
  const address = (change: { activity?: string; within?: number; cursor?: string }) => {
    const activity = change.activity ?? found.activity;
    const km = change.within ?? within;
    return `/clubs/${club.id}/nearby?${new URLSearchParams({
      ...(activity ? { activity } : {}),
      ...(km === 100 ? {} : { within: String(km) }),
      ...(change.cursor ? { cursor: change.cursor } : {}),
    })}`;
  };
  const settings = `/clubs/${club.id}/settings#nearby`;
  return (
    <div className="max-w-2xl space-y-6" data-testid="nearby-clubs">
      <div className="space-y-2">
        <PageHeading helpTopic="clubs.nearby">{t("title")}</PageHeading>
        <p className="text-muted">{t("intro", { club: club.name })}</p>
      </div>
      <FormError code={query.error} />
      <ForumsNotice done={query.done} />

      {chosen ? (
        <div className="space-y-3">
          {found.ownActivities.length > 1 ? (
            <Choices aria-label={t("activity")} data-testid="nearby-activities">
              {found.ownActivities.map((a) => (
                <a
                  key={a.key}
                  href={address({ activity: a.key })}
                  {...(a.key === chosen.key ? { "aria-current": "true" } : {})}
                >
                  {nameOf(a)}
                </a>
              ))}
            </Choices>
          ) : (
            <p className="text-sm">
              {t("activity")}
              {": "}
              <strong>{nameOf(chosen)}</strong>
            </p>
          )}
          {found.placeKnown ? (
            <Choices aria-label={t("distance")} data-testid="nearby-within">
              {WITHIN.map((km) => (
                <a
                  key={km}
                  href={address({ within: km })}
                  {...(km === within ? { "aria-current": "true" } : {})}
                >
                  {t("within", { km })}
                </a>
              ))}
            </Choices>
          ) : (
            <p data-testid="nearby-no-place">
              {t("noPlace")}{" "}
              {canSettings ? (
                <TextLink href={settings}>{t("choosePlace")}</TextLink>
              ) : (
                t("askAdministrator")
              )}
            </p>
          )}
        </div>
      ) : (
        <p data-testid="nearby-no-activity">
          {t("noActivity")}{" "}
          {canSettings ? (
            <TextLink href={`/clubs/${club.id}/activity-profiles`}>{t("chooseActivity")}</TextLink>
          ) : (
            t("askAdministrator")
          )}
        </p>
      )}

      {chosen && found.items.length === 0 ? (
        <div className="space-y-2" data-testid="nearby-empty">
          <p>
            {found.placeKnown && within < 100
              ? t("none", { activity: nameOf(chosen).toLocaleLowerCase(locale), km: within })
              : t("noneAtAll", { activity: nameOf(chosen).toLocaleLowerCase(locale) })}
          </p>
          {found.placeKnown && within < 100 ? (
            <LinkButton href={address({ within: 100 })}>{t("wider")}</LinkButton>
          ) : null}
        </div>
      ) : null}

      {found.items.length > 0 ? (
        <>
          <ul className="divide-y divide-border" data-testid="nearby-list">
            {found.items.map((c) => (
              <li key={c.id} className="space-y-1 py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <h2 className="font-semibold">{c.name}</h2>
                  <span className="text-sm">{t(`steps.${c.distance}`)}</span>
                </div>
                <p className="text-sm text-muted">
                  {[
                    c.town,
                    c.country === club.country ? null : countries.of(c.country),
                    t("common", { activities: c.activities.map(nameOf).join(", ") }),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {c.publicPage || c.contactEmail ? (
                  <p className="flex flex-wrap gap-2 pt-1">
                    {c.publicPage ? (
                      <LinkButton
                        href={`/c/${c.publicPage}`}
                        aria-label={t("pageOf", { club: c.name })}
                      >
                        {t("page")}
                      </LinkButton>
                    ) : null}
                    {c.contactEmail ? (
                      <LinkButton
                        href={`mailto:${c.contactEmail}`}
                        aria-label={t("writeTo", { club: c.name })}
                      >
                        {t("write")}
                      </LinkButton>
                    ) : null}
                  </p>
                ) : null}
                {moderated.length > 0 ? <InviteToForum club={c} forums={moderated} /> : null}
              </li>
            ))}
          </ul>
          {found.nextCursor ? (
            <p>
              <LinkButton href={address({ cursor: found.nextCursor })} data-testid="nearby-more">
                {t("more")}
              </LinkButton>
            </p>
          ) : null}
          <p className="text-sm text-muted">{t("contactHint")}</p>
        </>
      ) : null}

      {forums ? (
        <LinkRows
          items={[
            {
              key: "forums",
              href: "/forums",
              label: all("forums.title"),
              hint: all("forums.hint"),
              testId: "nearby-forums",
            },
          ]}
        />
      ) : null}

      {canSettings ? (
        <p>
          <LinkButton href={settings} data-testid="nearby-settings-link">
            {t("adjust")}
          </LinkButton>
        </p>
      ) : null}
    </div>
  );
}
