// SPDX-License-Identifier: AGPL-3.0-only
// How an integration plugin's requests leave this server (P3.15 part D, ADR
// 0051 as amended, docs/security.md). A club administrator writes the host,
// so every request goes through the hardened fetcher: HTTPS on the default
// port, only public addresses, connected to the address that was checked,
// and no redirects at all. Which hosts is the restricted client's business
// (the manifest's and the club's own under a declared suffix).
//
// A failure is only ever `unavailable`: whether a name leads to an address
// inside is nothing to tell whoever wrote it.

import { productName } from "@laganda/i18n";
import { IntegrationError } from "@laganda/plugin-api";
import { safeFetch, SafeFetchError, type SafeFetchOptions } from "@laganda/server-kit/safe-fetch";

import type { LocalSystem } from "../../plugins.ts";
import type { HostHttpRequest, Send } from "./plugin-requests.ts";

const TIMEOUT_MS = 8_000;
const MAX_BYTES = 1024 * 1024;

export function integrationSend(
  options: {
    /** Development's fake systems, played in this process. */
    local?: readonly LocalSystem[];
    /** Tests: a server of their own. */
    fetch?: Pick<SafeFetchOptions, "ca" | "lookup" | "privateHosts">;
    /** Tests: what was refused, by the fetcher's code. */
    onError?: (code: string) => void;
  } = {},
): Send {
  return async (raw: string, init: HostHttpRequest) => {
    const url = new URL(raw);
    const local = options.local?.find((l) => url.hostname.endsWith(l.suffix));
    const { method = "GET", headers = {}, body } = init;
    try {
      if (local) {
        return await local.handle(url.hostname, {
          method,
          path: `${url.pathname}${url.search}`,
          headers: Object.fromEntries(
            Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]),
          ),
          body: body ?? "",
        });
      }
      const response = await safeFetch(raw, {
        ...options.fetch,
        method,
        headers,
        ...(body === undefined ? {} : { body }),
        ...(init.signal ? { signal: init.signal } : {}),
        maxRedirects: 0,
        defaultPortOnly: true,
        timeoutMs: TIMEOUT_MS,
        maxBytes: MAX_BYTES,
        userAgent: productName(),
      });
      return {
        status: response.status,
        headers: response.headers,
        body: response.body.toString("utf8"),
      };
    } catch (error) {
      options.onError?.(error instanceof SafeFetchError ? error.code : "failed");
      throw new IntegrationError("unavailable");
    }
  };
}
