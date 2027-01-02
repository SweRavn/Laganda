// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// What app/global-error.tsx shows. The look is set here, in the browser: a
// style sheet would come along with every page, and the page's policy refuses
// style attributes from the server.
import { useEffect } from "react";

import { GLOBAL_ERROR_TEXTS } from "./global-error-texts.ts";

export interface GlobalErrorProps {
  error: Error & { digest?: string };
}

const language = (): keyof typeof GLOBAL_ERROR_TEXTS => {
  const asked = navigator.language.toLowerCase();
  return asked.startsWith("sv") ? "sv" : /^(nb|nn|no)\b/.test(asked) ? "nb" : "en";
};

export function GlobalErrorView({ error }: GlobalErrorProps) {
  const locale = language();
  const texts = GLOBAL_ERROR_TEXTS[locale];
  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = texts.title;
    document.documentElement.style.colorScheme = "light dark";
    Object.assign(document.body.style, {
      font: "1rem/1.5 system-ui, sans-serif",
      maxWidth: "36rem",
      margin: "4rem auto",
      padding: "0 1rem",
    });
  }, [locale, texts.title]);
  return (
    <main role="alert" data-testid="global-error">
      <h1>{texts.title}</h1>
      <p>{texts.text}</p>
      {error.digest ? <p>{texts.reference.replace("{id}", error.digest)}</p> : null}
      <p>
        <button type="button" onClick={() => window.location.reload()}>
          {texts.retry}
        </button>
      </p>
    </main>
  );
}
