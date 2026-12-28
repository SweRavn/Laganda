// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// What an unexpected error shows, fetched when there is one ((app)/error.tsx).
// Production hides the message; the digest identifies the error in the server logs.

import { secondaryButtonClass } from "@laganda/ui/look";

import { useClientTexts } from "./client-texts.tsx";
import { CopyButton } from "./copy-button.tsx";

export interface ErrorViewProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export function ErrorView({ error, reset }: ErrorViewProps) {
  const texts = useClientTexts();
  return (
    <div role="alert" className="mx-auto max-w-xl space-y-4 py-12 text-center" data-testid="error">
      <h1 className="text-2xl font-semibold">{texts.errorTitle}</h1>
      <p className="text-muted">{texts.errorText}</p>
      {error.digest ? (
        <p className="font-mono text-sm">
          {texts.errorReference.replace("{id}", error.digest)}{" "}
          <CopyButton text={error.digest} label={texts.copyErrorId} done={texts.copied} />
        </p>
      ) : null}
      <button type="button" onClick={reset} className={secondaryButtonClass}>
        {texts.retry}
      </button>
    </div>
  );
}
