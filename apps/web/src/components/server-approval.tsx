// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The two places where a passkey is used for the server's versions (S.7): the
// button that approves one, and the one that makes a key to take to the server.
import { buttonClass, secondaryButtonClass } from "@laganda/ui/look";
import { type MouseEvent, useRef, useState } from "react";

import { approve, makeApprovalKey, passkeysPossible } from "./approval-passkey.ts";
import { CopyButton } from "./copy-button.tsx";

/**
 * Sends its form once a passkey has said yes. Without JavaScript the form is
 * sent as it is, and the API answers that the approval is missing.
 */
export function ApproveButton({
  version,
  commit,
  keyIds,
  label,
  failed,
  impossible,
}: {
  version: string;
  commit: string;
  keyIds: string[];
  label: string;
  failed: string;
  impossible: string;
}) {
  const field = useRef<HTMLInputElement | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const press = async (event: MouseEvent<HTMLButtonElement>) => {
    const button = event.currentTarget;
    event.preventDefault();
    setProblem(null);
    if (!button.form?.reportValidity()) return;
    if (!passkeysPossible()) return setProblem(impossible);
    try {
      const yes = await approve(version, commit, keyIds);
      if (!field.current || !button.form) return;
      field.current.value = JSON.stringify(yes);
      button.form.requestSubmit(button);
    } catch {
      setProblem(failed);
    }
  };
  return (
    <div className="space-y-2">
      <input ref={field} type="hidden" name="approval" />
      <button type="submit" className={buttonClass} onClick={(event) => void press(event)}>
        {label}
      </button>
      <p role="alert" className="text-sm font-medium">
        {problem}
      </p>
    </div>
  );
}

export function MakeApprovalKey({
  product,
  texts,
}: {
  product: string;
  texts: Record<
    "make" | "failed" | "impossible" | "line" | "fingerprint" | "copy" | "copied",
    string
  >;
}) {
  const [made, setMade] = useState<{ line: string; fingerprint: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const make = async () => {
    setProblem(null);
    if (!passkeysPossible()) return setProblem(texts.impossible);
    try {
      setMade(await makeApprovalKey(product));
    } catch {
      setProblem(texts.failed);
    }
  };
  return (
    <div className="needs-script space-y-2">
      <button
        type="button"
        className={secondaryButtonClass}
        data-testid="make-approval-key"
        onClick={() => void make()}
      >
        {texts.make}
      </button>
      <p role="alert" className="text-sm font-medium">
        {problem}
      </p>
      {made ? (
        <div className="space-y-2" aria-live="polite">
          <p className="max-w-prose">
            {texts.line} <CopyButton text={made.line} label={texts.copy} done={texts.copied} />
          </p>
          <p className="font-mono text-sm break-all" data-testid="approval-key-line">
            {made.line}
          </p>
          <p>
            {texts.fingerprint}{" "}
            <span className="font-mono text-sm" data-testid="approval-key-fingerprint">
              {made.fingerprint}
            </span>
          </p>
        </div>
      ) : null}
    </div>
  );
}
