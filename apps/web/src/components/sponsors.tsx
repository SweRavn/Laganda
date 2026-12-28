// SPDX-License-Identifier: AGPL-3.0-only
// Sponsors (P3.12): the row of logos on a club's and a group's page, how each
// placement will look, and an agreement in words. The logo is a file of ours
// with its size in the page, asked for last, so it neither moves nor delays
// anything; the link is the sponsor's own and carries nothing of ours. Whether
// anybody is shown anything is the API's answer.
import {
  isRestrictedBusiness,
  type ShownSponsor,
  type Sponsor,
  SPONSOR_LEVELS,
  SPONSOR_PLACEMENTS,
  type SponsorAgreement,
  type SponsorLevel,
  type SponsorLevelNames,
  type SponsorLogo,
  sponsorLogoSize,
  type SponsorPlacement,
} from "@laganda/shared";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { getClub, getMe, getMyClubs, getShownSponsors } from "../server/data.ts";
import { date } from "./fees.tsx";

type Shown = Pick<ShownSponsor, "name" | "level" | "logo" | "darkLogo">;
type Theme = "light" | "dark" | "system";

const SMALL = 128;
/** Both files with their widths: the browser takes the one it needs. */
const logoSources = (logo: SponsorLogo) => {
  const small = Math.round(logo.width * Math.min(1, SMALL / Math.max(logo.width, logo.height)));
  return small < logo.width
    ? `${logo.small} ${small}w, ${logo.large} ${logo.width}w`
    : `${logo.large} ${logo.width}w`;
};

/** The logo, or the name of a sponsor without one. */
function Mark({ sponsor, theme }: { sponsor: Shown; theme: Theme }) {
  const { logo, darkLogo, level, name } = sponsor;
  if (!logo) return <span className="font-semibold break-words">{name}</span>;
  const shown = theme === "dark" && darkLogo ? darkLogo : logo;
  const size = sponsorLogoSize(level, shown);
  const image = (
    <img
      src={shown.large}
      srcSet={logoSources(shown)}
      sizes={`${size.width}px`}
      {...size}
      alt={name}
      loading="lazy"
      decoding="async"
      fetchPriority="low"
    />
  );
  // Without a logo for dark backgrounds the light one stands on white.
  if (!darkLogo) return <span className="rounded-md bg-white p-2">{image}</span>;
  if (theme !== "system") return image;
  const dark = sponsorLogoSize(level, darkLogo);
  return (
    <picture>
      <source
        media="(prefers-color-scheme: dark)"
        srcSet={logoSources(darkLogo)}
        sizes={`${dark.width}px`}
        {...dark}
      />
      {image}
    </picture>
  );
}

function Row({
  sponsors,
  theme,
  linkLabel,
}: {
  sponsors: readonly (Shown & { website: string | null })[];
  theme: Theme;
  /** What a link says: whose site it opens. */
  linkLabel?: (name: string) => string;
}) {
  return (
    <ul className="flex flex-wrap items-center gap-x-8 gap-y-4">
      {sponsors.map((s, i) => (
        <li key={i} className="flex min-w-0" data-testid="sponsor">
          {s.website && linkLabel ? (
            <a
              href={s.website}
              rel="sponsored noopener noreferrer"
              aria-label={linkLabel(s.name)}
              className="flex min-h-11 min-w-11 items-center justify-center"
            >
              <Mark sponsor={s} theme={theme} />
            </a>
          ) : (
            <span className="flex min-h-11 items-center">
              <Mark sponsor={s} theme={theme} />
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Last on the club's page, or the group's: one row, and nothing at all when there is none. */
export async function SponsorRow({
  clubId,
  groupId = null,
}: {
  clubId: string;
  groupId?: string | null;
}) {
  const [t, shown, me] = await Promise.all([
    getTranslations("sponsors"),
    getShownSponsors(clubId, groupId),
    getMe(),
  ]);
  if (shown.length === 0) return null;
  const { theme } = me.preferences;
  return (
    <section
      aria-labelledby="sponsors"
      className="space-y-3 border-t border-border pt-4 print:hidden"
      data-testid="sponsors"
    >
      <h2 id="sponsors" className="text-sm font-semibold text-muted">
        {t("title")}
      </h2>
      <Row
        sponsors={shown}
        theme={theme === "light" || theme === "dark" ? theme : "system"}
        linkLabel={(name) => t("linkLabel", { name })}
      />
    </section>
  );
}

// --- The register's pages -------------------------------------------------------------

/** The club and what the viewer may do with its sponsors. */
export async function sponsorAccess(clubId: string) {
  const [club, mine] = await Promise.all([getClub(clubId), getMyClubs()]);
  const permissions = mine.clubs.find((c) => c.club.id === club.id)?.permissions ?? [];
  return {
    club,
    canManage: permissions.includes("club.sponsors.manage"),
    canInvoice: permissions.includes("club.fees.manage"),
  };
}

/** The club's own name for a level, else the product's. */
export async function levelNamer(names: SponsorLevelNames) {
  const t = await getTranslations("sponsors.levels");
  return (level: SponsorLevel) => names[level] ?? t(level);
}

/** "1 jan. 2026 – 31 dec. 2026". */
export const period = (locale: string, a: Pick<SponsorAgreement, "startsOn" | "endsOn">) =>
  `${date(locale, a.startsOn)} – ${date(locale, a.endsOn)}`;

/** Why what an agreement chose is not shown, or only to some; null: it is shown. */
export function hiddenReason(
  sponsor: Pick<Sponsor, "archived" | "kind" | "donorAgreed" | "business">,
  a: Pick<SponsorAgreement, "state" | "placements">,
) {
  if (a.placements.length === 0) return "nowhere" as const;
  if (sponsor.archived) return "archived" as const;
  if (a.state !== "running") return a.state;
  if (sponsor.kind === "private" && !sponsor.donorAgreed) return "donor" as const;
  if (isRestrictedBusiness(sponsor.business)) return "restricted" as const;
  return null;
}

const LEVEL_SHOWN = {
  main: "hidden group-has-[option[value=main]:checked]/agreement:block",
  partner: "hidden group-has-[option[value=partner]:checked]/agreement:block",
  supporter: "hidden group-has-[option[value=supporter]:checked]/agreement:block",
} as const satisfies Record<SponsorLevel, string>;
/** By the check box's data-place: an underscore in a class is a space. */
export const PLACE = { public_page: "site", app_club: "club", app_group: "group" } as const;
const PLACEMENT_SHOWN = {
  public_page: "hidden group-has-[[data-place=site]:checked]/agreement:block",
  app_club: "hidden group-has-[[data-place=club]:checked]/agreement:block",
  app_group: "hidden group-has-[[data-place=group]:checked]/agreement:block",
} as const satisfies Record<SponsorPlacement, string>;

/**
 * How the logo will look at each place, by the level and the places chosen in
 * the form around it (class `group/agreement`). Nothing in it can be pressed.
 */
export async function PlacementPreview({ sponsor }: { sponsor: Sponsor }) {
  const t = await getTranslations("sponsors");
  const frame = (theme: "light" | "dark", children: ReactNode) => (
    <div
      inert
      data-preview={theme}
      className="space-y-3 rounded-lg border border-border bg-bg p-3 text-fg"
    >
      <p className="text-sm font-semibold text-muted">{t("title")}</p>
      {children}
    </div>
  );
  const marks = (theme: "light" | "dark") =>
    SPONSOR_LEVELS.map((level) => (
      <div key={level} className={LEVEL_SHOWN[level]}>
        <Row sponsors={[{ ...sponsor, level, website: null }]} theme={theme} />
      </div>
    ));
  return (
    <div className="space-y-4" data-testid="placement-preview">
      {SPONSOR_PLACEMENTS.map((placement) => (
        <figure key={placement} className={`${PLACEMENT_SHOWN[placement]} space-y-1`}>
          <figcaption className="text-sm">{t(`placements.${placement}`)}</figcaption>
          <div className="grid gap-3 sm:grid-cols-2">
            {frame("light", marks("light"))}
            {/* The public pages have one theme. */}
            {placement === "public_page" ? null : frame("dark", marks("dark"))}
          </div>
        </figure>
      ))}
    </div>
  );
}
