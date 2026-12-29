// SPDX-License-Identifier: AGPL-3.0-only
// What is in a programme, sealed as one value that names its row: a merge of
// duplicate people moves the row and keeps it readable.

import type { Tx } from "@laganda/db";
import type { ProgrammeContent } from "@laganda/shared";

import type { FieldEncryption } from "../../platform/crypto/field-encryption.ts";

const aadOf = (id: string) => `training_programmes:${id}`;

export const sealProgramme = (
  encryption: FieldEncryption,
  tx: Tx,
  id: string,
  content: ProgrammeContent,
): Promise<string> => encryption.encrypt(tx, null, JSON.stringify(content), aadOf(id));

export async function openProgramme(
  encryption: FieldEncryption,
  tx: Tx,
  row: { id: string; sealed: string },
): Promise<ProgrammeContent> {
  return JSON.parse(await encryption.decrypt(tx, row.sealed, aadOf(row.id))) as ProgrammeContent;
}
