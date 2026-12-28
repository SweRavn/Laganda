// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The page's style sheet, once, in the document's head (server/page-sheets.ts).
// A client component only because this way the text is not repeated in the
// page's data for the browser, as everything a server component writes is.

import { useServerInsertedHTML } from "next/navigation";
import { useRef } from "react";

function WrittenByTheServer({ name }: { name: string }) {
  const written = useRef(false);
  useServerInsertedHTML(() => {
    const css = (globalThis as { lagandaSheets?: Record<string, string> }).lagandaSheets?.[name];
    if (written.current || !css) return null;
    written.current = true;
    return <style dangerouslySetInnerHTML={{ __html: css }} />;
  });
  return null;
}
/** Nothing in the browser: its code would only make every page larger. */
export const PageSheet: typeof WrittenByTheServer =
  typeof window === "undefined" ? WrittenByTheServer : () => null;
