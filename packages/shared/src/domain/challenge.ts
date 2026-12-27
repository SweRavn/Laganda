// SPDX-License-Identifier: AGPL-3.0-only
// The proof-of-work challenge on suspicious sign-up and joining traffic
// (S.1 part B, ADR 0018). The API answers `challenge-required` with a
// challenge; the client finds one number per round so that the SHA-256 of a
// 64 KB block starts with `bits` zero bits, and repeats the request with the
// numbers. The block is large so that nearly all the work is the platform's
// own SHA-256 (Web Crypto, expo-crypto), which is about as fast on a phone
// as for an attacker: no library and no script engine to outrun. The number
// comes first in the block, so no part of the hash can be computed once.
// The finding itself is in challenge-solver.ts, without Zod, for the browser.
import { z } from "../zod.ts";

/**
 * "1": the client cannot solve challenges (a web form without JavaScript).
 * A few such requests per hour are let through (RATE_LIMIT_UNCHALLENGED_*).
 */
export const CHALLENGE_UNAVAILABLE_HEADER = "x-challenge-unavailable";

export const CHALLENGE_MAX_BITS = 16;
export const CHALLENGE_ROUNDS = 4;

export const ChallengeSchema = z
  .object({
    /** Opaque, signed by the API; names the difficulty and when it expires. */
    token: z.string().max(300),
    bits: z.number().int().min(1).max(CHALLENGE_MAX_BITS),
    rounds: z.number().int().min(1).max(16),
    expiresAt: z.iso.datetime(),
  })
  .openapi("Challenge");
export type Challenge = z.infer<typeof ChallengeSchema>;

/** The parts of a solution header, or null. */
export function parseChallengeSolution(value: string): { token: string; numbers: number[] } | null {
  const match = /^([\w.-]{1,300})~(\d{1,10}(?:\.\d{1,10}){0,15})$/.exec(value);
  if (!match) return null;
  const numbers = match[2]!.split(".").map(Number);
  return numbers.every((n) => n <= 0xffff_ffff) ? { token: match[1]!, numbers } : null;
}

/** The challenge in a problem answer, or null (used by the web and the app). */
export function challengeOf(problem: unknown): Challenge | null {
  const parsed = ChallengeSchema.safeParse(
    (problem as { challenge?: unknown } | null | undefined)?.challenge,
  );
  return parsed.success ? parsed.data : null;
}
