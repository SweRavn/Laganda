// SPDX-License-Identifier: AGPL-3.0-only
// The login service's own copy of the mail server (P3.47, ADR 0108): Zitadel
// sends the login email itself. It keeps several configurations, of which one
// is active. Ours are marked, so that `pnpm auth:configure` leaves them alone
// and a change that was interrupted is found again.
//
// Writing needs the instance right `iam.write`, which the API's user does not
// have as it is set up by auth:configure. Nothing here widens it: without it
// the console says so and the mail server stays as in `.env`.
//
// Nothing of Zitadel's answer leaves this file, only whether it worked.

import { CONSOLE_MAIL_MARK, type MailServer } from "@laganda/shared";

/** What the login service gets: a typed-in server, or `.env`'s, which may have neither user nor encryption. */
export interface LoginMailServer extends Omit<MailServer, "port"> {
  port: number;
  tls: boolean;
}

export type LoginMailAccess = "ready" | "forbidden" | "unavailable";

export class LoginMailError extends Error {
  readonly access: Exclude<LoginMailAccess, "ready">;

  constructor(access: Exclude<LoginMailAccess, "ready">) {
    super(`the login service's mail server: ${access}`);
    this.name = "LoginMailError";
    this.access = access;
  }
}

interface SmtpConfig {
  id: string;
  description?: string;
  state?: string;
}

const TIMEOUT_MS = 5_000;
const ACCESS_KNOWN_MS = 60_000;
const markOf = (switchId: string) => `${CONSOLE_MAIL_MARK}${switchId}`;
const isOurs = (config: SmtpConfig) => config.description?.startsWith(CONSOLE_MAIL_MARK) === true;
const isActive = (config: SmtpConfig) => config.state === "SMTP_CONFIG_ACTIVE";

export class LoginMail {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly senderName: string;
  private known: { access: LoginMailAccess; until: number } | null = null;

  constructor(options: { baseUrl: string; token: string; senderName: string }) {
    this.baseUrl = options.baseUrl.replace(/\/$/, "");
    this.token = options.token;
    this.senderName = options.senderName;
  }

  /** Whether the API may change it; asked at most once a minute. */
  async access(): Promise<LoginMailAccess> {
    if (this.known && this.known.until > Date.now()) return this.known.access;
    let access: LoginMailAccess;
    try {
      const { result = [] } = await this.api<{ result?: string[] }>(
        "POST",
        "/auth/v1/permissions/zitadel/me/_search",
        {},
      );
      access = result.includes("iam.write") ? "ready" : "forbidden";
    } catch (error) {
      access = error instanceof LoginMailError ? error.access : "unavailable";
    }
    this.known = access === "unavailable" ? null : { access, until: Date.now() + ACCESS_KNOWN_MS };
    return access;
  }

  /** The ID of the configuration in use; null without one. */
  async active(): Promise<string | null> {
    return (await this.list()).find(isActive)?.id ?? null;
  }

  /** A typed-in server, marked with the change it belongs to. */
  async use(switchId: string, server: LoginMailServer): Promise<void> {
    const { id } = await this.api<SmtpConfig>("POST", "/admin/v1/smtp", {
      description: markOf(switchId),
      senderAddress: server.from,
      senderName: this.senderName,
      // Encrypted from the start, or else STARTTLS: Zitadel tries both.
      tls: server.tls,
      host: `${server.host}:${server.port}`,
      user: server.user,
      password: server.password,
    });
    await this.activate(id);
  }

  /** The one `pnpm auth:configure` made from `.env`; false when there is none. */
  async useEnv(): Promise<boolean> {
    const env = (await this.list()).find((c) => c.description?.startsWith("auth:configure"));
    if (!env) return false;
    if (!isActive(env)) await this.activate(env.id);
    return true;
  }

  /** As before the change, and what the change made is gone. Can be done again. */
  async undo(switchId: string, before: string | null): Promise<void> {
    const configs = await this.list();
    const active = configs.find(isActive);
    if (before && active?.id !== before) await this.activate(before);
    for (const made of configs.filter((c) => c.description === markOf(switchId))) {
      if (!before && isActive(made)) {
        await this.api("POST", `/admin/v1/smtp/${made.id}/_deactivate`, {});
      }
      await this.remove(made.id);
    }
  }

  /** Ours that are no longer in use go, with their passwords. Can be done again. */
  async tidy(): Promise<void> {
    for (const old of (await this.list()).filter((c) => isOurs(c) && !isActive(c))) {
      await this.remove(old.id);
    }
  }

  private async list(): Promise<SmtpConfig[]> {
    const { result = [] } = await this.api<{ result?: SmtpConfig[] }>(
      "POST",
      "/admin/v1/smtp/_search",
      {},
    );
    return result;
  }

  private async activate(id: string): Promise<void> {
    await this.api("POST", `/admin/v1/smtp/${encodeURIComponent(id)}/_activate`, {});
  }

  private async remove(id: string): Promise<void> {
    await this.api("DELETE", `/admin/v1/smtp/${encodeURIComponent(id)}`);
  }

  private async api<T>(method: string, path: string, body?: unknown): Promise<T> {
    let status: number;
    let answer: unknown;
    try {
      const res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      status = res.status;
      answer = await res.json().catch(() => ({}));
    } catch {
      // Not the error: it may repeat the request.
      throw new LoginMailError("unavailable");
    }
    if (status === 401 || status === 403) throw new LoginMailError("forbidden");
    if (status < 200 || status > 299) throw new LoginMailError("unavailable");
    return answer as T;
  }
}
