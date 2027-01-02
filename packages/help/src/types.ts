// SPDX-License-Identifier: AGPL-3.0-only
// The help as it is served (P3.14): one JSON document per page and
// language, and one index per language. The app keeps them and may be older
// than the server: only add fields, never change what one means.

import type { Locale } from "@laganda/i18n";
import type { HelpBlock } from "@laganda/shared";

import type { HelpGuideId } from "./guides.ts";

/** A block as served: pictures have their size, so that nothing moves when they load. */
export type HelpPageBlock =
  | Exclude<HelpBlock, { type: "picture" }>
  | { type: "picture"; id: string; alt: string; width: number; height: number };

export interface HelpPage {
  id: string;
  locale: Locale;
  title: string;
  /** One sentence: what the page answers. */
  summary: string;
  guides: HelpGuideId[];
  /** Any one of them is enough; empty: everyone can do this. `name` as in the role editor. */
  permissions: { id: string; name: string }[];
  /** Other pages worth reading next. */
  related: { id: string; title: string }[];
  /** The day the content was last changed (YYYY-MM-DD). */
  updated: string;
  /** Not in the index: read from the "?" of its pages, and not for search engines. */
  unlisted?: true | undefined;
  blocks: HelpPageBlock[];
}

export interface HelpIndexPage {
  id: string;
  title: string;
  summary: string;
  keywords: string[];
  sections: { id: string; title: string }[];
  updated: string;
}

export interface HelpIndex {
  locale: Locale;
  /** In reading order; guides without pages are left out. */
  guides: {
    id: HelpGuideId;
    title: string;
    text: string;
    /** Whoever holds one of these in a club or a group is a reader of the guide. */
    permissions: string[];
    pages: string[];
  }[];
  pages: HelpIndexPage[];
  /** What is most common first (P3.45). Missing on a server from before that. */
  solutions?: HelpIndexSolution[] | undefined;
}

/** What the lists, the "?" and an error need to know of a solution. */
export interface HelpIndexSolution {
  id: string;
  /** The problem in the reader's own words. */
  title: string;
  /** The help topics whose "?" shows it; a newer server may know more of them. */
  topics: string[];
  /** The codes of the errors it solves. */
  errors: string[];
  keywords: string[];
  updated: string;
}

/** One solution to a problem (P3.45, ADR 0106): what to do, and how to see that it worked. */
export interface HelpSolution extends HelpIndexSolution {
  locale: Locale;
  /** The help page it belongs to. */
  help: { page: string; section: string | null; title: string };
  blocks: HelpPageBlock[];
}

/** /help/<locale>/problems.json: one file, which the app keeps whole. */
export interface HelpSolutions {
  locale: Locale;
  solutions: HelpSolution[];
}

/** All of them, as the build writes them (dist/solutions.json), in the order of the lists. */
export type HelpSolutionsBuild = Record<Locale, HelpSolution[]>;

/** Everything, as the build writes it (dist/help.json), with `{product}` where a text names the product. */
export type HelpBuild = Record<Locale, { index: HelpIndex; pages: Record<string, HelpPage> }>;

/** Whom a news is for (P3.49, ADR 0112): decided by what the reader may do, never by a role's name. */
export type NewsAudience = "everyone" | "leaders" | "administrators" | "operators";

/** One news of what is new in the product, as written (news/<locale>/<id>.md). */
export interface NewsEntry {
  id: string;
  /** Only grows: a person has seen every news up to a number. */
  number: number;
  /** The day it came (YYYY-MM-DD). */
  date: string;
  title: string;
  /** Plain text with `{product}` for the product's name; at most 280 characters. */
  text: string;
  /** Any one of them is enough. */
  audience: NewsAudience[];
  /** The function of the installation it belongs to: left out where that is off. */
  feature: string | null;
  /** The help page, and the section of it, that tells more. */
  help: { page: string; section: string | null } | null;
}

/** All of them, the newest first. */
export type NewsBuild = Record<Locale, NewsEntry[]>;
