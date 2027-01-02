// SPDX-License-Identifier: AGPL-3.0-only
// What is new in the product (P3.49, ADR 0112), as the menu beside the bell
// gets it from POST /news/menu: ready to show, so that the top bar carries
// neither texts nor dates nor the help's addresses.

export interface NewsMenuItem {
  number: number;
  title: string;
  text: string;
  /** The day it came: as written (YYYY-MM-DD), and as the reader's language says it. */
  date: string;
  day: string;
  /** The help page that tells more, and what the link is called for those who listen. */
  href: string | null;
  more: string;
  new: boolean;
}

export interface NewsMenu {
  title: string;
  empty: string;
  newMark: string;
  readMore: string;
  items: NewsMenuItem[];
}
