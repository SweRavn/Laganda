// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The page's style sheet, once, in the document's head (server/page-sheets.ts).
// A client component only because this way the text is not repeated in the
// page's data for the browser, as everything a server component writes is.

import { useServerInsertedHTML } from "next/navigation";
import { useRef, useState } from "react";

export function PageSheet({ name, href }: { name: string; href: string }) {
  const written = useRef(false);
  useServerInsertedHTML(() => {
    const css = (globalThis as { lagandaSheets?: Record<string, { css: string }> }).lagandaSheets;
    if (written.current || !css?.[name]) return null;
    written.current = true;
    return <style data-sheet={name} dangerouslySetInnerHTML={{ __html: css[name].css }} />;
  });
  // From a page with the other sheet without a new document (a form that
  // leads on): then the browser fetches this one.
  const [missing] = useState(
    () => typeof document !== "undefined" && !document.querySelector(`[data-sheet="${name}"]`),
  );
  return missing ? <link rel="stylesheet" href={href} precedence="next" /> : null;
}
