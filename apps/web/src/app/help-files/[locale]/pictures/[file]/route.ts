// SPDX-License-Identifier: AGPL-3.0-only
// A help page's screenshot (P3.14 part D), reached as
// /help/<locale>/pictures/<id>.webp (next.config.ts).
import { helpPictureFile } from "../../../../../server/help.ts";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ locale: string; file: string }> },
): Promise<Response> {
  const { locale, file } = await params;
  return helpPictureFile(request, locale, file);
}
