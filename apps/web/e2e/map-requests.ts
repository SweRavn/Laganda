// SPDX-License-Identifier: AGPL-3.0-only
// What a page asks for while a map is open (P3.30): used against `next dev`
// (maps.spec.ts) and the production build (production.spec.ts).
import type { Page, Request } from "@playwright/test";

export interface Requests {
  /** Addresses on another host than the page's. */
  elsewhere: string[];
  /** The map file's pieces. */
  pieces: { status: number | undefined; cookie: boolean; referer: boolean }[];
}

/** Watches every request from now on, the workers' too; the answer is what has been asked for. */
export function watchRequests(page: Page): () => Promise<Requests> {
  const { host } = new URL(page.url());
  const seen: Request[] = [];
  // The context's: also what a worker asks for.
  page.context().on("request", (request) => seen.push(request));
  return async () => {
    const own = (request: Request) => {
      const url = new URL(request.url());
      return ["data:", "blob:"].includes(url.protocol) || url.host === host;
    };
    const elsewhere = seen.filter((r) => !own(r)).map((r) => r.url());
    const pieces = await Promise.all(
      seen
        .filter((r) => new URL(r.url()).pathname.startsWith("/maps/files/"))
        .map(async (r) => {
          const headers = await r.allHeaders();
          return {
            status: (await r.response())?.status(),
            cookie: "cookie" in headers,
            referer: "referer" in headers,
          };
        }),
    );
    return { elsewhere, pieces };
  };
}
