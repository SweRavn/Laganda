// SPDX-License-Identifier: AGPL-3.0-only
// The pages about film that need no login (P4.1 part A): what a club says
// about filming (the sign's QR code), and the question to another club, by
// its link. The link's key is in the path: never logged, and no page sends it
// on as a referrer.
import { PublicFilmAgreementSchema, PublicFilmInfoSchema, type z } from "@laganda/shared";
import { headers } from "next/headers";
import { cache } from "react";

import { apiFetch } from "./api.ts";
import { ApiResponseError } from "./data.ts";
import { isSlug } from "./public-pages.ts";

export const isFilmKey = (value: string): boolean => /^[A-Za-z0-9_-]{43}$/.test(value);

/** Null: there is nothing (the club does not film, the link is not known). */
async function read<S extends z.ZodType>(path: string, schema: S): Promise<z.infer<S> | null> {
  const res = await apiFetch(`/api/v1/public/${path}`, null, {
    forwardedFor: (await headers()).get("x-forwarded-for"),
  });
  if (res.ok) return schema.parse(await res.json());
  if (res.status === 404 || res.status === 400) return null;
  throw new ApiResponseError(res.status, res.headers.get("x-request-id"));
}

export const getFilmInfo = cache((slug: string) =>
  isSlug(slug) ? read(`clubs/${slug}/filming`, PublicFilmInfoSchema) : Promise.resolve(null),
);
export const getFilmQuestion = cache((key: string) =>
  isFilmKey(key)
    ? read(`film-agreements/${key}`, PublicFilmAgreementSchema)
    : Promise.resolve(null),
);
