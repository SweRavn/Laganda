// SPDX-License-Identifier: AGPL-3.0-only
// The club's header where it is not the frame's own (ADR 0092): the picture
// behind the text, the row above an invitation, and the line on paper.
import type { ClubLook } from "@laganda/shared";

import { headerClass, isPlainLook, markHref } from "../server/club-look.ts";

/**
 * The club's own picture, behind the header's text: how much of it is seen
 * is in the club's style sheet. Low, and out of the layout: the first paint
 * does not wait for it and nothing moves when it has come.
 */
export function HeaderPicture({ look }: { look: ClubLook | null }) {
  const picture = look?.headerPicture;
  return picture ? (
    <img
      src={picture.small}
      srcSet={`${picture.small} 960w, ${picture.large} 1600w`}
      sizes="100vw"
      alt=""
      fetchPriority="low"
      decoding="async"
      className="hd-pic"
      data-testid="header-picture"
    />
  ) : null;
}

/** Above an invitation: who invites, as its own pages look. Nothing without a look to show. */
export function ClubHeader({ look, club }: { look: ClubLook | null; club: string }) {
  if (!look) return null;
  return (
    <section
      aria-label={club}
      className={`border-b-4 border-club-line bg-surface ${headerClass(look)}`}
      data-testid="club-header"
    >
      <HeaderPicture look={look} />
      <p className="hd-item mx-auto flex w-full max-w-lg items-center gap-3 px-4 py-3">
        <img
          src={look.logo?.small ?? markHref(look)}
          alt=""
          width={32}
          height={32}
          fetchPriority="low"
          className="size-8 shrink-0 object-contain"
        />
        <span className="hd-name min-w-0 text-lg font-semibold break-words">{club}</span>
      </p>
    </section>
  );
}

/** On paper the frame is gone: whose list this is, with the club's line. */
export function PrintedClub({ look, club }: { look: ClubLook | null; club: string | undefined }) {
  if (!look || !club || (isPlainLook(look) && !look.logo)) return null;
  return (
    <div
      className="mx-4 hidden items-center gap-3 border-b-4 border-club-line pb-2 print:flex"
      data-testid="printed-club"
    >
      {look.logo ? (
        <img src={look.logo.small} alt="" className="size-10 object-contain" fetchPriority="low" />
      ) : null}
      <span className="font-semibold">{club}</span>
    </div>
  );
}
