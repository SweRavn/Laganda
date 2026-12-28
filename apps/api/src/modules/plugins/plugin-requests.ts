// SPDX-License-Identifier: AGPL-3.0-only
// A plugin's request as the host sends it.
import type { PluginHttpRequest, PluginHttpResponse } from "@laganda/plugin-api";

/** A request as the host sends it: a client certificate resolved from the club's secrets (mTLS). */
export type HostHttpRequest = Omit<PluginHttpRequest, "clientCertificate"> & {
  tls?: { cert: string; key: string; ca?: string };
  /** Aborted when the call into the plugin has ended (its timeout included). */
  signal?: AbortSignal;
};
export type Send = (url: string, init: HostHttpRequest) => Promise<PluginHttpResponse>;
