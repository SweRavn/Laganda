// SPDX-License-Identifier: AGPL-3.0-only
// Solving the challenge of challenge.ts. An entry of its own
// (`@laganda/shared/challenge-solver`): the package's root would bring every
// schema to the browser (docs/performance.md).
import type { Challenge } from "./challenge.ts";

/** Sent with the repeated request: the challenge's token and the numbers found. */
export const CHALLENGE_SOLUTION_HEADER = "x-challenge-solution";

export const CHALLENGE_BLOCK_BYTES = 65_536;

/** The block to hash for a round: round, number, the token, then zeros. */
export function challengeBlock(token: string, round: number): Uint8Array<ArrayBuffer> {
  const block = new Uint8Array(CHALLENGE_BLOCK_BYTES);
  new DataView(block.buffer).setUint32(0, round);
  // The token is ASCII.
  for (let i = 0; i < token.length; i += 1) block[8 + i] = token.charCodeAt(i);
  return block;
}

export function setChallengeNumber(block: Uint8Array, value: number): void {
  new DataView(block.buffer, block.byteOffset).setUint32(4, value);
}

/** Does the hash start with `bits` zero bits? */
export function hasLeadingZeroBits(hash: Uint8Array, bits: number): boolean {
  return new DataView(hash.buffer, hash.byteOffset).getUint32(0) >>> (32 - bits) === 0;
}

export type Sha256 = (data: Uint8Array<ArrayBuffer>) => Promise<ArrayBuffer>;

/** Hashes on their way at a time: the platform hashes outside the script's thread. */
const PARALLEL = 8;

/** Finds the numbers with the platform's SHA-256; the value of CHALLENGE_SOLUTION_HEADER. */
export async function solveChallenge(
  challenge: Pick<Challenge, "token" | "bits" | "rounds">,
  sha256: Sha256,
): Promise<string> {
  const numbers: number[] = [];
  // Far beyond any likely search: a broken hash function must not run for ever.
  const limit = 2 ** challenge.bits * 64;
  for (let round = 0; round < challenge.rounds; round += 1) {
    const blocks = Array.from({ length: PARALLEL }, () => challengeBlock(challenge.token, round));
    let found = -1;
    for (let start = 0; found < 0; start += PARALLEL) {
      if (start > limit) throw new Error("challenge not solved");
      const hashes = await Promise.all(
        blocks.map((block, i) => {
          setChallengeNumber(block, start + i);
          return sha256(block);
        }),
      );
      const hit = hashes.findIndex((h) => hasLeadingZeroBits(new Uint8Array(h), challenge.bits));
      if (hit >= 0) found = start + hit;
    }
    numbers.push(found);
  }
  return `${challenge.token}~${numbers.join(".")}`;
}
