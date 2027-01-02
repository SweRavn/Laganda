// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// "Dölj ett ansikte" (P3.11 part B, ADR 0077, decision 12): boxes over a
// picture, moved by dragging or with the arrow keys. The form sends them as
// shares of the picture; the worker makes what is under them unreadable in
// the stored files. Nothing is drawn or kept in the browser.
import {
  changeBox,
  FACE_BOX_STEP as STEP,
  type FaceBox,
  NEW_FACE_BOX,
} from "@laganda/shared/masks";
import { type KeyboardEvent, type PointerEvent, useRef, useState } from "react";

const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-STEP, 0],
  ArrowRight: [STEP, 0],
  ArrowUp: [0, -STEP],
  ArrowDown: [0, STEP],
};

export function HideFaces({
  url,
  alt,
  width,
  height,
  max,
  messages,
  buttonClass,
  saveClass,
}: {
  url: string;
  alt: string;
  width: number;
  height: number;
  /** How many more boxes the picture can have. */
  max: number;
  messages: { add: string; save: string; boxes: string[]; remove: string[] };
  buttonClass: string;
  saveClass: string;
}) {
  const [boxes, setBoxes] = useState<FaceBox[]>([]);
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<{ index: number; x: number; y: number; size: boolean } | null>(null);
  const change = (index: number, dx: number, dy: number, size: boolean) =>
    setBoxes((all) => all.map((b, i) => (i === index ? changeBox(b, dx, dy, size) : b)));
  const onKey = (index: number) => (event: KeyboardEvent) => {
    const arrow = ARROWS[event.key];
    if (!arrow) return;
    event.preventDefault();
    change(index, arrow[0], arrow[1], event.shiftKey);
  };
  const onDown = (index: number, size: boolean) => (event: PointerEvent) => {
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { index, x: event.clientX, y: event.clientY, size };
  };
  const onMove = (event: PointerEvent) => {
    const at = drag.current;
    const area = frame.current?.getBoundingClientRect();
    if (!at || !area || area.width === 0 || area.height === 0) return;
    change(
      at.index,
      (event.clientX - at.x) / area.width,
      (event.clientY - at.y) / area.height,
      at.size,
    );
    drag.current = { ...at, x: event.clientX, y: event.clientY };
  };
  const onUp = () => {
    drag.current = null;
  };
  const percent = (share: number) => `${share * 100}%`;
  return (
    <div className="space-y-3">
      <input type="hidden" name="newMasks" value={JSON.stringify(boxes)} />
      <div ref={frame} className="relative inline-block max-w-full touch-none">
        {/* Lazy: the section is closed at first, and React would preload it before the style sheet. */}
        <img
          src={url}
          alt={alt}
          width={width}
          height={height}
          loading="lazy"
          className="h-auto max-w-full"
        />
        {boxes.map((box, i) => (
          <div
            key={i}
            role="group"
            tabIndex={0}
            aria-label={messages.boxes[i]}
            onKeyDown={onKey(i)}
            onPointerDown={onDown(i, false)}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
            className="absolute cursor-move border-2 border-white bg-black/70 outline-offset-2 focus-visible:outline-3"
            // Set by the script, so the page's own style rule (CSP) is kept.
            style={{
              left: percent(box.x),
              top: percent(box.y),
              width: percent(box.width),
              height: percent(box.height),
            }}
            data-testid="face-box"
          >
            <span
              aria-hidden="true"
              onPointerDown={onDown(i, true)}
              className="absolute right-0 bottom-0 size-5 cursor-nwse-resize bg-white"
            />
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={boxes.length >= max}
          onClick={() => setBoxes((all) => [...all, NEW_FACE_BOX])}
          className={buttonClass}
          data-testid="face-add"
        >
          {messages.add}
        </button>
        {boxes.map((_, i) => (
          <button
            key={i}
            type="button"
            onClick={() => setBoxes((all) => all.filter((_b, j) => j !== i))}
            className={buttonClass}
          >
            {messages.remove[i]}
          </button>
        ))}
        {boxes.length > 0 ? (
          <button type="submit" className={saveClass} data-testid="face-save">
            {messages.save}
          </button>
        ) : null}
      </div>
    </div>
  );
}
