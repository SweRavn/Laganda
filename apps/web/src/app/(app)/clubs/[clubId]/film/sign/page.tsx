// SPDX-License-Identifier: AGPL-3.0-only
// A sign for the pitch or the hall (P4.1 part A): that the club sometimes
// films, and a QR code to its page about it, which needs no login.
import { BackLink } from "@laganda/ui/links";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { secondaryButtonClass } from "../../../../../../components/action-form.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { PrintButton } from "../../../../../../components/print-button.tsx";
import { qrPath } from "../../../../../../components/qr.ts";
import { getClub, getClubFilmSettings, getEntitlements } from "../../../../../../server/data.ts";

type Props = { params: Promise<{ clubId: string }> };

export async function generateMetadata() {
  return { title: (await getTranslations())("film.sign.heading") };
}

export default async function FilmSignPage({ params }: Props) {
  const [{ clubId }, t] = await Promise.all([params, getTranslations("film")]);
  if ((await getEntitlements(clubId))?.features.streaming !== true) notFound();
  const [club, { infoUrl }] = await Promise.all([getClub(clubId), getClubFilmSettings(clubId)]);
  const { path, size } = qrPath(infoUrl);
  return (
    <div className="max-w-3xl space-y-6" data-testid="film-sign-page">
      <div className="space-y-2 print:hidden">
        <BackLink href={`/clubs/${clubId}/film`}>{t("club.title")}</BackLink>
        <PageHeading helpTopic="film.club">{t("sign.heading")}</PageHeading>
        <p className="text-muted">
          {t("club.signHint")} {t("sign.printHint")}
        </p>
        <PrintButton label={t("sign.print")} className={secondaryButtonClass} />
      </div>
      {/* White paper with black squares, also in the dark theme: it is read by a camera. */}
      <section
        className="space-y-6 rounded-lg border border-border bg-white p-6 text-center text-black sm:p-10 print:border-0"
        aria-labelledby="sign"
        data-testid="film-sign"
      >
        <h2 id="sign" className="text-3xl font-semibold sm:text-4xl">
          {t("sign.title")}
        </h2>
        <p className="mx-auto max-w-prose text-lg">{t("sign.text", { club: club.name })}</p>
        <svg
          viewBox={`0 0 ${size} ${size}`}
          role="img"
          aria-label={t("sign.qr", { url: infoUrl })}
          className="mx-auto w-56 max-w-full"
          shapeRendering="crispEdges"
        >
          <path d={path} fill="#000" />
        </svg>
        <p>
          {t("sign.scan")}
          <br />
          <span className="break-all text-sm">{infoUrl.replace(/^https:\/\//, "")}</span>
        </p>
      </section>
    </div>
  );
}
