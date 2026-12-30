// SPDX-License-Identifier: AGPL-3.0-only
// Fetching and reading a calendar (P3.43 part A): the only way out is
// safeFetch (https, public addresses on every hop, port 443, a megabyte, ten
// seconds). What went wrong becomes a code of ours; neither the address nor an
// answer is in it, nor anywhere in a log.

import {
  CALENDAR_LIMITS,
  CalendarReadError,
  type ReadCalendar,
  readCalendar,
} from "@laganda/server-kit/calendar-reader";
import { safeFetch, SafeFetchError, type SafeFetchResponse } from "@laganda/server-kit/safe-fetch";

import type { DomainErrorCode } from "../../platform/domain/domain-error.ts";

export type CalendarFetch = (
  address: string,
  headers: Record<string, string>,
) => Promise<Pick<SafeFetchResponse, "status" | "headers" | "body">>;

export const calendarFetch =
  (privateHosts: readonly string[] = []): CalendarFetch =>
  (address, headers) =>
    safeFetch(address, {
      headers,
      maxBytes: CALENDAR_LIMITS.bytes,
      defaultPortOnly: true,
      ...(privateHosts.length > 0 ? { privateHosts } : {}),
    });

/** Why it could not be read: `code` for whoever asked, `detail` for the operators. */
export interface FetchProblem {
  kind: "failed";
  code: DomainErrorCode;
  detail: string;
}

export interface FetchedCalendar {
  kind: "read";
  /** When it was asked for: an older answer never replaces a newer one. */
  at: Date;
  etag: string | null;
  lastModified: string | null;
  /** The entries, times without a zone being in this one. */
  entries: (timeZone: string) => ReadCalendar;
}

export type FetchOutcome = FetchedCalendar | FetchProblem | { kind: "not_modified"; at: Date };

const clip = (value: string | undefined, max: number) =>
  value !== undefined && value.length <= max ? value : null;

function problemOf(error: unknown): FetchProblem {
  if (error instanceof SafeFetchError) {
    const code: DomainErrorCode =
      error.code === "private_address" || error.code === "port"
        ? "match_calendar_not_public"
        : error.code === "not_https"
          ? "match_calendar_not_https"
          : error.code === "invalid_url" || error.code === "credentials_in_url"
            ? "match_calendar_invalid"
            : error.code === "too_large"
              ? "match_calendar_too_large"
              : "match_calendar_unreachable";
    return { kind: "failed", code, detail: error.code };
  }
  if (error instanceof CalendarReadError) {
    return {
      kind: "failed",
      code:
        error.code === "too_many_entries"
          ? "match_calendar_too_large"
          : "match_calendar_not_a_calendar",
      detail: error.code,
    };
  }
  return { kind: "failed", code: "match_calendar_unreachable", detail: "error" };
}

export async function fetchCalendar(
  fetch: CalendarFetch,
  address: string,
  options: { at: Date; etag?: string | null; lastModified?: string | null },
): Promise<FetchOutcome> {
  try {
    const res = await fetch(address, {
      accept: "text/calendar, text/plain;q=0.5, */*;q=0.1",
      ...(options.etag ? { "if-none-match": options.etag } : {}),
      ...(options.lastModified ? { "if-modified-since": options.lastModified } : {}),
    });
    if (res.status === 304) return { kind: "not_modified", at: options.at };
    if (res.status !== 200) {
      return {
        kind: "failed",
        code: "match_calendar_unreachable",
        detail: `http_${res.status}`,
      };
    }
    const text = new TextDecoder("utf-8").decode(res.body);
    const read = new Map<string, ReadCalendar>();
    const entries = (timeZone: string) => {
      const known = read.get(timeZone);
      if (known) return known;
      const now = readCalendar(text, { address, timeZone });
      read.set(timeZone, now);
      return now;
    };
    // Refused here, whatever zone a club is in.
    entries("UTC");
    return {
      kind: "read",
      at: options.at,
      etag: clip(res.headers.etag, 500),
      lastModified: clip(res.headers["last-modified"], 100),
      entries,
    };
  } catch (error) {
    return problemOf(error);
  }
}
