// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// A friend's code from the link's fragment, which no server is sent (P3.25
// part E): read once, taken out of the address and the history, and filled in.
// Without JavaScript the code or the whole link is pasted.
import { useEffect, useState } from "react";

/** Between the page where one says yes to the text and the field on the next. */
let kept: string | null = null;

function takeFromAddress(): void {
  const { hash, pathname, search } = window.location;
  if (hash.length < 2) return;
  kept = hash.slice(1);
  window.history.replaceState(window.history.state, "", `${pathname}${search}`);
}

/** While something else comes first: takes the code and says that it is here. */
export function FriendCodeWaits({ text }: { text: string }) {
  const [here, setHere] = useState(false);
  useEffect(() => {
    const take = () => {
      takeFromAddress();
      setHere(kept !== null);
    };
    take();
    window.addEventListener("hashchange", take);
    return () => window.removeEventListener("hashchange", take);
  }, []);
  return here ? (
    <p className="text-sm" data-testid="friend-code-waits">
      {text}
    </p>
  ) : null;
}

export function FriendCodeField({
  className,
  hint,
  filled,
}: {
  className: string;
  hint: string;
  filled: string;
}) {
  const [code, setCode] = useState("");
  const [fromLink, setFromLink] = useState(false);
  useEffect(() => {
    const take = () => {
      takeFromAddress();
      if (kept === null) return;
      setCode(kept);
      setFromLink(true);
      kept = null;
    };
    take();
    // The link opened once more while the page is there.
    window.addEventListener("hashchange", take);
    return () => window.removeEventListener("hashchange", take);
  }, []);
  return (
    <>
      <input
        name="code"
        required
        maxLength={500}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        className={className}
        value={code}
        onChange={(e) => {
          setCode(e.target.value);
          setFromLink(false);
        }}
        data-testid="friend-code-field"
      />
      <span className="block text-sm text-muted" data-testid="friend-code-hint">
        {fromLink ? filled : hint}
      </span>
    </>
  );
}
