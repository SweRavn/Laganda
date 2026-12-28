// SPDX-License-Identifier: AGPL-3.0-only
// The signature of an outside system's webhook, as the open specification
// Standard Webhooks says: `webhook-id`, `webhook-timestamp` (seconds) and
// `webhook-signature` ("v1,<base64>", several apart by spaces), an
// HMAC-SHA256 over "<id>.<timestamp>.<raw body>". Checked on the raw body,
// which is read for nothing else.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const PREFIX = "whsec_";
/** How far from now a webhook may say it was sent. */
export const HOOK_TOLERANCE_MS = 5 * 60_000;

export const newWebhookSecret = (): string => `${PREFIX}${randomBytes(32).toString("base64")}`;

type Headers = Readonly<Record<string, string | string[] | undefined>>;

/** When it was sent, if it proves itself; else null. */
export function verifyWebhook(
  headers: Headers,
  rawBody: Buffer,
  secret: string,
  now: Date,
): Date | null {
  const id = headers["webhook-id"];
  const timestamp = headers["webhook-timestamp"];
  const signatures = headers["webhook-signature"];
  if (typeof id !== "string" || typeof timestamp !== "string" || typeof signatures !== "string") {
    return null;
  }
  if (!/^\d{1,11}$/.test(timestamp) || id.length > 200 || signatures.length > 2000) return null;
  const sentAt = new Date(Number(timestamp) * 1000);
  if (Math.abs(now.getTime() - sentAt.getTime()) > HOOK_TOLERANCE_MS) return null;
  const expected = createHmac("sha256", Buffer.from(secret.slice(PREFIX.length), "base64"))
    .update(`${id}.${timestamp}.`)
    .update(rawBody)
    .digest();
  const proved = signatures.split(" ").some((signature) => {
    const [version, value] = signature.split(",");
    if (version !== "v1" || !value) return false;
    const given = Buffer.from(value, "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  return proved ? sentAt : null;
}
