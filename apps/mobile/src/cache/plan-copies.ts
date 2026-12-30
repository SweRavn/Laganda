// SPDX-License-Identifier: AGPL-3.0-only
// The copy of a development plan that one takes along (P3.41): a text file
// that the phone's own sheet saves or sends. The app it goes to may still be
// reading when the sheet closes, so the file is deleted before the next copy,
// the next time the app starts and with the account's cache at logout.

import { Directory, File, Paths } from "expo-file-system";
import { shareAsync } from "expo-sharing";

import { named } from "../server.ts";

const directory = () => new Directory(Paths.cache, named("plan-copies"));

export function clearPlanCopies(): void {
  try {
    if (directory().exists) directory().delete();
  } catch {
    // Tried again at the next start.
  }
}

export async function sharePlanCopy(text: string): Promise<void> {
  clearPlanCopies();
  directory().create({ intermediates: true, idempotent: true });
  const file = new File(directory(), "plan.txt");
  file.create({ overwrite: true });
  file.write(text);
  await shareAsync(file.uri, { mimeType: "text/plain", UTI: "public.plain-text" });
}
