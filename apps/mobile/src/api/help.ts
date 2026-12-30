// SPDX-License-Identifier: AGPL-3.0-only
// The help's pages and index, as JSON from the web's address (P3.14). What
// the phone has is shown at once and fetched again after a day. No token, no
// person and no search word is sent: the pages are public files.

import { helpIndexJson, helpPageJson, helpSolutionsJson, PROBLEMS } from "@laganda/help";
import { HelpIndexSchema, HelpPageSchema, HelpSolutionsSchema } from "@laganda/help/schemas";
import type { Locale } from "@laganda/i18n";
import type { z } from "@laganda/shared";
import NetInfo, { NetInfoStateType } from "@react-native-community/netinfo";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { keepHelp, readKeptHelp } from "../cache/help.ts";
import { useCurrentClub } from "../state/club.tsx";
import { webUrl } from "../web-url.ts";
import { useMyPermissions } from "./queries.ts";

export const HELP_FRESH_MS = 24 * 60 * 60_000;
/** The app's start is for what the person opened it for; the help waits this long. */
export const KEEP_HELP_AFTER_MS = 15_000;

/** Not on this server: it is older than the app, or the page has another name. */
export class NoSuchHelp extends Error {
  override name = "NoSuchHelp";
}

function helpQuery<T>(locale: Locale, name: string, address: string, schema: z.ZodType<T>) {
  const key = `${locale}/${name}`;
  const known = () => {
    const kept = readKeptHelp(key);
    const parsed = kept && schema.safeParse(kept.content);
    return parsed?.success ? { at: kept!.at, data: parsed.data } : null;
  };
  return {
    queryKey: ["help", locale, name] as const,
    queryFn: async (): Promise<T> => {
      const response = await fetch(webUrl(address), { headers: { accept: "application/json" } });
      if (response.status === 404) throw new NoSuchHelp(key);
      if (!response.ok) throw new Error(`help ${response.status}`);
      const content: unknown = await response.json();
      const data = schema.parse(content);
      // As it came: a newer app may understand more of it.
      keepHelp(key, { at: Date.now(), content });
      return data;
    },
    initialData: () => known()?.data,
    initialDataUpdatedAt: () => known()?.at,
    staleTime: HELP_FRESH_MS,
    retry: (count: number, error: unknown) => !(error instanceof NoSuchHelp) && count < 2,
  };
}

export const helpIndexQuery = (locale: Locale) =>
  helpQuery(locale, "index", helpIndexJson(locale), HelpIndexSchema);

export const helpPageQuery = (locale: Locale, page: string) =>
  helpQuery(locale, page, helpPageJson(locale, page), HelpPageSchema);

/** Every solution with its text (P3.45): one small file, so that all of them open without coverage. */
export const helpSolutionsQuery = (locale: Locale) =>
  helpQuery(locale, PROBLEMS, helpSolutionsJson(locale), HelpSolutionsSchema);

/** The same solutions with the same dates. */
const sameTexts = (a: readonly Dated[] | undefined, b: readonly Dated[]): boolean =>
  a?.length === b.length && b.every((s, i) => a[i]?.id === s.id && a[i].updated === s.updated);
type Dated = { id: string; updated: string };

/**
 * On Wi-Fi: the pages of the reader's own guides, one at a time, those the
 * phone lacks or whose text has changed, and the solutions. The guides are chosen on the phone.
 * Not while the app starts: reading what is kept would delay the first screen.
 */
export function useKeepHelp(locale: Locale): void {
  const client = useQueryClient();
  const { club } = useCurrentClub();
  const permissions = useMyPermissions(club?.club.id ?? "").data;
  useEffect(() => {
    if (!permissions) return;
    let stopped = false;
    const keep = async () => {
      if (stopped || (await NetInfo.fetch()).type !== NetInfoStateType.wifi) return;
      const index = await client.fetchQuery(helpIndexQuery(locale));
      // A server from before P3.45 has none.
      if (index.solutions) {
        const query = helpSolutionsQuery(locale);
        if (!sameTexts(query.initialData()?.solutions, index.solutions)) {
          await client.fetchQuery({ ...query, staleTime: 0 });
        }
      }
      const held = new Set([
        ...permissions.permissions,
        ...permissions.groups.flatMap((g) => g.permissions),
      ]);
      const wanted = new Set(
        index.guides
          .filter((g) => g.permissions.length === 0 || g.permissions.some((p) => held.has(p)))
          .flatMap((g) => g.pages),
      );
      for (const { id, updated } of index.pages) {
        if (stopped) return;
        if (!wanted.has(id)) continue;
        const query = helpPageQuery(locale, id);
        if (query.initialData()?.updated === updated) continue;
        await client.fetchQuery({ ...query, staleTime: 0 });
      }
      // Without coverage or on an older server: another time.
    };
    const timer = setTimeout(() => void keep().catch(() => undefined), KEEP_HELP_AFTER_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [client, locale, permissions]);
}
