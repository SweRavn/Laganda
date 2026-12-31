// SPDX-License-Identifier: AGPL-3.0-only
// The page behind a link about another match time (P3.42 part D), for a team
// outside. The link's key is in the path: never logged, and no page sends it
// on as a referrer.
import { type PublicMatchMove, PublicMatchMoveSchema } from "@laganda/shared";
import { headers } from "next/headers";
import { cache } from "react";

import { apiFetch } from "./api.ts";
import { ApiResponseError } from "./data.ts";

export const isMatchMoveKey = (value: string): boolean => /^[A-Za-z0-9_-]{43}$/.test(value);

/** Null for every link that does not work, whatever the cause. */
export const getMatchMoveQuestion = cache(async (key: string): Promise<PublicMatchMove | null> => {
  if (!isMatchMoveKey(key)) return null;
  const res = await apiFetch(`/api/v1/public/match-moves/${key}`, null, {
    forwardedFor: (await headers()).get("x-forwarded-for"),
  });
  if (res.ok) return PublicMatchMoveSchema.parse(await res.json());
  if (res.status === 404 || res.status === 400) return null;
  throw new ApiResponseError(res.status, res.headers.get("x-request-id"));
});
