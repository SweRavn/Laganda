// SPDX-License-Identifier: AGPL-3.0-only
// What the form for a new group asks, by the kind and what the group does
// (ADR 0093): birth years, level, places and the queue only where they suit.
// The options carry what they leave out and the styles hide it, so it works
// without client JavaScript; the action leaves out the same.
import {
  type ActivityProfileList,
  GROUP_KINDS,
  type GroupDetail,
  type GroupKind,
  inheritedProfile,
  type ProfileReference,
  type ShownFunctionKey,
  shows,
} from "@laganda/shared";

import { profileReferenceOf } from "./profile-reference.ts";

/** The parts of the form, by a word that a class name can hold. */
export const FORM_PARTS = {
  birth: "birth_years",
  level: "level",
  places: "places",
  queue: "waitlist",
} as const satisfies Record<string, ShownFunctionKey>;
export type FormPart = keyof typeof FORM_PARTS;

/** Hidden when the chosen activity, or else the chosen kind, leaves the part out. */
export const PART_CLASS: Readonly<Record<FormPart, string>> = {
  birth:
    "group-has-[[data-does]_option[data-hides~=birth]:checked]/new:hidden group-has-[[data-does]_option[value='']:checked]/new:group-has-[[data-kinds]_option[data-hides~=birth]:checked]/new:hidden",
  level:
    "group-has-[[data-does]_option[data-hides~=level]:checked]/new:hidden group-has-[[data-does]_option[value='']:checked]/new:group-has-[[data-kinds]_option[data-hides~=level]:checked]/new:hidden",
  places:
    "group-has-[[data-does]_option[data-hides~=places]:checked]/new:hidden group-has-[[data-does]_option[value='']:checked]/new:group-has-[[data-kinds]_option[data-hides~=places]:checked]/new:hidden",
  queue:
    "group-has-[[data-does]_option[data-hides~=queue]:checked]/new:hidden group-has-[[data-does]_option[value='']:checked]/new:group-has-[[data-kinds]_option[data-hides~=queue]:checked]/new:hidden",
};

export interface NewGroupShows {
  /** The parts that each kind leaves out when nothing else is chosen. */
  kinds: Readonly<Partial<Record<GroupKind, string>>>;
  /** The kinds that give a profile of their own. */
  suggesting: readonly GroupKind[];
  /** The parts that each choice of what the group does leaves out, by its reference. */
  does: Readonly<Record<string, string>>;
}

const hides = (profile: { shows?: readonly string[] } | undefined) =>
  (Object.keys(FORM_PARTS) as FormPart[])
    .filter((part) => !shows(profile, FORM_PARTS[part]))
    .join(" ");

/** For the club's groups, or those below a group that is known. */
export function newGroupShows(
  list: ActivityProfileList,
  parent: GroupDetail | null | undefined,
): NewGroupShows {
  const find = (r: ProfileReference | null) =>
    r && list.items.find((p) => ("id" in r ? p.id === r.id : p.key === r.key));
  const club = find(list.defaultProfile);
  const above = parent?.profile;
  const from = (p: { key: string | null; id: string | null; family: string }) => ({
    reference: p.id ? { id: p.id } : { key: p.key ?? "" },
    family: p.family,
  });
  const gives = GROUP_KINDS.map((kind) => {
    const { reference, source } = inheritedProfile(
      kind,
      // What the group above has from the club or from nowhere is no more its own than this one's.
      above && above.source !== "club" && above.source !== "none" ? from(above) : null,
      club ? from({ ...club, family: club.content.family }) : null,
    );
    return { kind, source, hides: hides(find(reference) ?? undefined) };
  });
  return {
    kinds: Object.fromEntries(gives.map((g) => [g.kind, g.hides])),
    suggesting: gives.filter((g) => g.source === "kind").map((g) => g.kind),
    does: Object.fromEntries(list.items.map((p) => [profileReferenceOf(p), hides(p)])),
  };
}

/** What the form asked nothing about, for the action: `leavesOut` is `LeavesOut`'s value. */
export function partsLeftOut(leavesOut: string, kind: string, activity: string): Set<FormPart> {
  try {
    const { kinds, does } = JSON.parse(leavesOut) as Pick<NewGroupShows, "kinds" | "does">;
    const said = activity ? does[activity.split(" ")[0]!] : kinds[kind as GroupKind];
    const words = typeof said === "string" ? said.split(" ") : [];
    return new Set((Object.keys(FORM_PARTS) as FormPart[]).filter((p) => words.includes(p)));
  } catch {
    return new Set();
  }
}
