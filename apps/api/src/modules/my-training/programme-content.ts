// SPDX-License-Identifier: AGPL-3.0-only
// What is in a programme, sealed as one value that names its row: a merge of
// duplicate people moves the row and keeps it readable. The same for what a
// leader gave and for the copy that a report keeps (P3.38 part B).

import type { Tx } from "@laganda/db";
import type { ProgrammeContent } from "@laganda/shared";

import type { FieldEncryption } from "../../platform/crypto/field-encryption.ts";

export type ProgrammeTable =
  | "training_programmes"
  | "given_programmes"
  | "given_programme_reports"
  | "friend_programmes"
  | "friend_programme_reports";

const aadOf = (id: string, table: ProgrammeTable) => `${table}:${id}`;

export const sealProgramme = (
  encryption: FieldEncryption,
  tx: Tx,
  id: string,
  content: ProgrammeContent,
  table: ProgrammeTable = "training_programmes",
): Promise<string> => encryption.encrypt(tx, null, JSON.stringify(content), aadOf(id, table));

export async function openProgramme(
  encryption: FieldEncryption,
  tx: Tx,
  row: { id: string; sealed: string },
  table: ProgrammeTable = "training_programmes",
): Promise<ProgrammeContent> {
  const text = await encryption.decrypt(tx, row.sealed, aadOf(row.id, table));
  return JSON.parse(text) as ProgrammeContent;
}

/** What a list shows of a given programme, so that it need not open the whole. */
export interface ProgrammeHead {
  title: string;
  sessions: number;
}
type HeadTable = "given_programmes" | "friend_programmes";
const headAad = (id: string, table: HeadTable) => `${table}:${id}:head`;

const headOf = (content: ProgrammeContent): string =>
  JSON.stringify({
    title: content.title,
    sessions: content.sessions.length,
  } satisfies ProgrammeHead);

export const sealHead = (
  encryption: FieldEncryption,
  tx: Tx,
  id: string,
  content: ProgrammeContent,
): Promise<string> =>
  encryption.encrypt(tx, null, headOf(content), headAad(id, "given_programmes"));

/** The same content for one friend each, with the key read once. */
export async function sealGifts(
  encryption: FieldEncryption,
  tx: Tx,
  ids: readonly string[],
  content: ProgrammeContent,
): Promise<{ id: string; sealed: string; sealedHead: string }[]> {
  const whole = JSON.stringify(content);
  const head = headOf(content);
  const sealed = await encryption.encryptMany(
    tx,
    null,
    ids.flatMap((id) => [
      { plaintext: whole, aad: aadOf(id, "friend_programmes") },
      { plaintext: head, aad: headAad(id, "friend_programmes") },
    ]),
  );
  return ids.map((id, i) => ({ id, sealed: sealed[2 * i]!, sealedHead: sealed[2 * i + 1]! }));
}

export const openHead = async (
  encryption: FieldEncryption,
  tx: Tx,
  row: { id: string; sealedHead: string },
  table: HeadTable = "given_programmes",
): Promise<ProgrammeHead> =>
  JSON.parse(await encryption.decrypt(tx, row.sealedHead, headAad(row.id, table))) as ProgrammeHead;
