// SPDX-License-Identifier: AGPL-3.0-only
// What is new in the product (P3.49, ADR 0112). The texts are files of the
// help package, read once and kept in memory; here they are chosen for one
// reader: by what they may do (never a role's name), by which functions the
// installation has on, and by what their account has seen. No database.

import { news as builtNews, NEWS_AUDIENCES } from "@laganda/help/news";
import { type Locale, productName } from "@laganda/i18n";
import type { InstallationFeatures } from "@laganda/server-kit/features";
import { isInstallationFeature, NEWS_SHOWN, type NewsItem } from "@laganda/shared";

import type { Actor } from "../authorization/index.ts";

type News = ReturnType<typeof builtNews>;
type Entry = News[Locale][number];
type Audience = Entry["audience"][number];

/** What the account knows: the last number seen, and when the account was made. Null: no account. */
export type NewsReader = { seen: number; since: Date } | null;

export class NewsService {
  private readonly features: Pick<InstallationFeatures, "isOn">;
  private readonly source: () => News;

  constructor(features: Pick<InstallationFeatures, "isOn">, source: () => News = builtNews) {
    this.features = features;
    this.source = source;
  }

  /** The newest that concern the actor, each with whether it is new to the reader. */
  list(actor: Actor, locale: Locale, reader: NewsReader): NewsItem[] {
    const name = productName();
    const among = audiencesOf(actor);
    // The day the account was made, in UTC: what came that day or before was already there.
    const since = reader?.since.toISOString().slice(0, 10);
    const written = this.source()[locale];
    return written
      .filter(
        (entry) =>
          entry.audience.some((a) => among.has(a)) &&
          (entry.feature === null ||
            (isInstallationFeature(entry.feature) && this.features.isOn(entry.feature))),
      )
      .slice(0, NEWS_SHOWN)
      .map((entry) => ({
        number: entry.number,
        date: entry.date,
        // As in the messages: the name this installation gives the product.
        title: entry.title.replaceAll("{product}", name),
        text: entry.text.replaceAll("{product}", name),
        help: entry.help,
        new: reader !== null && entry.number > reader.seen && entry.date > since!,
      }));
  }

  /** How many of them are new to the reader: the number on the icon. */
  unseen(actor: Actor, reader: NewsReader): number {
    if (reader === null) return 0;
    // The texts are not read here: any language has the same news.
    return this.list(actor, "en", reader).filter((item) => item.new).length;
  }

  /** The highest number there is: nobody has seen more than that. */
  latest(): number {
    return this.source().en[0]?.number ?? 0;
  }
}

/** Whom the actor is among. Acting for a child, only everyone: a guardian never uses the child's roles. */
function audiencesOf(actor: Actor): Set<Audience> {
  const { roles, groups, ownedGroups } = actor.relationships;
  const held = new Set<string>([...roles, ...groups].flatMap((r) => r.permissions));
  const holdsAny = (audience: Audience) => NEWS_AUDIENCES[audience].some((p) => held.has(p));
  const among = new Set<Audience>(["everyone"]);
  if (holdsAny("leaders") || ownedGroups.length > 0) among.add("leaders");
  if (holdsAny("administrators")) among.add("administrators");
  if (actor.isOperator()) among.add("operators");
  return among;
}
