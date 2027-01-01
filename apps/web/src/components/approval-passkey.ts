// SPDX-License-Identifier: AGPL-3.0-only
// The passkeys that say yes to a new version of the server (S.7, ADR 0110).
// Made for this alone: they are not logins, and only the server itself knows
// which ones count (scripts/approval-keys.sh, scripts/lib/approval.sh).

import type { ServerUpdateApproval } from "@laganda/shared";

const base64url = (bytes: ArrayBuffer): string =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
const bytesOf = (text: string) =>
  Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
const sha256 = (bytes: BufferSource) => crypto.subtle.digest("SHA-256", bytes);

/** What is signed. The server makes the same text from its own copy of the code. */
export const approvalText = (server: string, version: string, commit: string, time: string) =>
  `laganda approval 1\nserver ${server}\nversion ${version}\ncommit ${commit}\ntime ${time}\n`;

export const passkeysPossible = () => typeof PublicKeyCredential === "function";

/** Asks for one of the keys. Throws when the person says no, or has none of them here. */
export async function approve(
  version: string,
  commit: string,
  keyIds: readonly string[],
): Promise<ServerUpdateApproval> {
  const time = `${new Date().toISOString().slice(0, 19)}Z`;
  const text = approvalText(location.hostname, version, commit, time);
  const key = (await navigator.credentials.get({
    publicKey: {
      challenge: await sha256(new TextEncoder().encode(text)),
      allowCredentials: keyIds.map((id) => ({ type: "public-key", id: bytesOf(id) })),
      userVerification: "required",
    },
  })) as PublicKeyCredential | null;
  if (!key) throw new Error("no passkey");
  const answer = key.response as AuthenticatorAssertionResponse;
  return {
    credentialId: base64url(key.rawId),
    authenticatorData: base64url(answer.authenticatorData),
    clientData: base64url(answer.clientDataJSON),
    signature: base64url(answer.signature),
    time,
  };
}

/** Makes a key, and the line to paste on the server. */
export async function makeApprovalKey(
  product: string,
): Promise<{ line: string; fingerprint: string }> {
  const made = (await navigator.credentials.create({
    publicKey: {
      rp: { name: product },
      user: {
        id: crypto.getRandomValues(new Uint8Array(16)),
        name: `${product} – ${location.hostname}`,
        // eslint-disable-next-line laganda/person-names-in-presenters -- WebAuthn's own word; it holds no person
        displayName: `${product} – ${location.hostname}`,
      },
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      // ES256 only: what the server checks with.
      pubKeyCredParams: [{ type: "public-key", alg: -7 }],
      // Where the device can keep it to itself it does, and does not copy it to others.
      authenticatorSelection: { residentKey: "discouraged", userVerification: "required" },
      attestation: "none",
    },
  })) as PublicKeyCredential | null;
  const key = (made?.response as AuthenticatorAttestationResponse | undefined)?.getPublicKey();
  if (!made || !key) throw new Error("no key");
  const hash = Array.from(new Uint8Array(await sha256(key)), (b) =>
    b.toString(16).padStart(2, "0"),
  );
  return {
    line: `laganda-key-1 ${location.hostname} ${base64url(made.rawId)} ${base64url(key)}`,
    fingerprint: hash
      .slice(0, 8)
      .join("")
      .replace(/(.{4})(?=.)/g, "$1 "),
  };
}
