// SPDX-License-Identifier: AGPL-3.0-only
// A leader of another club's team (M2, docs/dpia-moving-matches.md): the name
// alone. Null is "a leader of the team", and nothing tells why.

import { PersonPresenter } from "../../authorization/index.ts";
import type { LeaderRow } from "../match-moves.repository.ts";

export function leaderOf(leader: LeaderRow, club: string): { name: string } | null {
  const shown = PersonPresenter.forumAuthor(leader && { ...leader, club });
  return shown && { name: shown.name };
}
