// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The code itself (friend-code.tsx): fetched when it is shown, with what
// draws it, so that the page of friends stays small.
import { secondaryButtonClass } from "@laganda/ui/look";

import { CopyButton } from "./copy-button.tsx";
import { qrPath } from "./qr.ts";

export interface FriendCodeLabels {
  show: string;
  /** "%time%" is where the time goes. */
  until: string;
  once: string;
  scan: string;
  qr: string;
  link: string;
  hide: string;
  failed: string;
  copy: string;
  copied: string;
}

export function FriendCodePanel({
  link,
  labels,
  once,
  onHide,
}: {
  link: string;
  labels: FriendCodeLabels;
  /** That it is shown only now, and until when it works. */
  once: string;
  onHide: () => void;
}) {
  const { path, size } = qrPath(link);
  return (
    <div
      className="space-y-3 rounded-lg border border-border bg-raised p-4"
      data-testid="friend-code"
    >
      <svg
        viewBox={`0 0 ${size} ${size}`}
        role="img"
        aria-label={labels.qr}
        className="mx-auto w-56 max-w-full bg-white"
        shapeRendering="crispEdges"
      >
        <path d={path} fill="#000" />
      </svg>
      <p>{labels.scan}</p>
      <p className="text-sm">
        <span className="block font-medium">{labels.link}</span>
        <span className="break-all" data-testid="friend-code-link">
          {link}
        </span>{" "}
        <CopyButton text={link} label={labels.copy} done={labels.copied} />
      </p>
      <p className="text-sm text-muted">{once}</p>
      <button
        type="button"
        className={secondaryButtonClass}
        onClick={onHide}
        data-testid="friend-code-hide"
      >
        {labels.hide}
      </button>
    </div>
  );
}
