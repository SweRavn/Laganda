// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// Instead of upstream's error pages, which show the error itself ("Minified
// React error #441"): what happened in plain words, and a way on.
import { useEffect, useSyncExternalStore } from "react";

import { START_AGAIN, textsFor } from "./start-again";

const never = () => () => undefined;
/** The language of the page around it (template.tsx), or the browser's. */
const language = () =>
  document.querySelector("[data-login-language]")?.getAttribute("data-login-language") ??
  navigator.language;

export default function LoginError({ error }: { error: Error & { digest?: string } }) {
  const t = textsFor(useSyncExternalStore(never, language, () => "en"));
  useEffect(() => {
    // For the browser's console only; the server has logged it under the digest.
    console.error("login page:", error.digest ?? error.name);
  }, [error]);
  return (
    <div role="alert" data-testid="login-page-error" style={{ width: "100%" }}>
      {/* The same link stands under every page. */}
      <style>{"[data-start-again]{display:none}"}</style>
      <h1 style={{ fontSize: "1.5rem", lineHeight: 1.25, margin: "0 0 1rem" }}>{t.title}</h1>
      <p style={{ margin: "0 0 1.5rem" }}>{t.text}</p>
      <p
        style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "1rem", margin: 0 }}
      >
        <a
          href={START_AGAIN}
          style={{
            background: "#7650ad",
            borderRadius: "0.5rem",
            color: "#fff",
            padding: "0.625rem 1rem",
            textDecoration: "none",
          }}
        >
          {t.again}
        </a>
        <button
          type="button"
          onClick={() => window.location.reload()}
          style={{ textDecoration: "underline" }}
        >
          {t.retry}
        </button>
      </p>
    </div>
  );
}
