// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// "Visa min kod" (P3.25 part E): makes a code and shows it as a picture to
// scan and a link to send. The code is in this page's memory and nowhere
// else: no address, form or server page has it, and it is not shown again.
import { buttonClass } from "@laganda/ui/look";
import { useState } from "react";

import { announce } from "./announce.ts";
import type { FriendCodeLabels, FriendCodePanel } from "./friend-code-panel.tsx";

type Shown = { link: string; until: string; Panel: typeof FriendCodePanel };

export function FriendCode({
  csrf,
  page,
  until,
  locale,
  timeZone,
  labels,
}: {
  csrf: string;
  /** Where a code is used, with the site's address. */
  page: string;
  /** Until when a code that has been shown works; it can be replaced, not shown again. */
  until: string | null;
  locale: string;
  timeZone: string;
  labels: FriendCodeLabels;
}) {
  const [shown, setShown] = useState<Shown | null>(null);
  const [open, setOpen] = useState(until);
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");
  const time = (iso: string) =>
    new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeStyle: "short",
      hourCycle: "h23",
      timeZone,
    }).format(new Date(iso));
  const show = async () => {
    setState("busy");
    try {
      const [res, { FriendCodePanel: Panel }] = await Promise.all([
        fetch("/api/v1/me/training/friends/code", {
          method: "POST",
          headers: { accept: "application/json", "x-csrf-token": csrf },
        }),
        import("./friend-code-panel.tsx"),
      ]);
      if (!res.ok) throw new Error(String(res.status));
      const { code, expiresAt } = (await res.json()) as { code: string; expiresAt: string };
      const link = `${page}#${code}`;
      setShown({ link, until: expiresAt, Panel });
      setOpen(expiresAt);
      setState("idle");
      announce(labels.once.replace("%time%", time(expiresAt)));
    } catch {
      setState("failed");
    }
  };
  return (
    <div className="needs-script space-y-3">
      {shown ? (
        <shown.Panel
          link={shown.link}
          labels={labels}
          once={labels.once.replace("%time%", time(shown.until))}
          onHide={() => setShown(null)}
        />
      ) : (
        <>
          {open ? (
            <p className="text-sm" data-testid="friend-code-until">
              {labels.until.replace("%time%", time(open))}
            </p>
          ) : null}
          <button
            type="button"
            className={buttonClass}
            disabled={state === "busy"}
            onClick={() => void show()}
            data-testid="friend-code-show"
          >
            {labels.show}
          </button>
        </>
      )}
      {state === "failed" ? (
        <p role="alert" className="text-sm" data-testid="friend-code-failed">
          {labels.failed}
        </p>
      ) : null}
    </div>
  );
}
