// SPDX-License-Identifier: AGPL-3.0-only
// What one writes in an announcement or an exercise until it is sent (P3.28
// part D): kept on the phone as it is typed, with the pictures that were put
// in it, encrypted with the account's other data and never as files.
import { useCallback, useRef, useState } from "react";

import {
  dropOldTextDrafts,
  dropTextDraft,
  dropTextPicture,
  keepTextDraft,
  type KeptText,
  keptTextDraft,
  keptTextDraftPictures,
  keptTextPictures,
} from "../cache/account-cache.ts";

/** A picture that is kept on this phone, under an ID of its own until it is sent. */
export interface DraftPicture {
  id: string;
  size: number;
  /** What the server calls it, once it is there: it is not sent twice. */
  sentAs?: string;
  sentAt?: number;
}

/** After so long nobody is coming back to it. */
const KEPT_MS = 30 * 86_400_000;

interface Kept<T> extends KeptText {
  /** What it was changed from. */
  from: T;
  now: T;
  pictures: DraftPicture[];
}

export function useTextDraft<T extends object>(key: string, from: T) {
  const [kept] = useState(() => keptTextDraft(key) as Kept<T> | null);
  const [restored, setRestored] = useState(kept !== null);
  const [now, setNow] = useState<{ draft: T; pictures: DraftPicture[] }>(() => ({
    draft: { ...from, ...kept?.now },
    pictures: kept?.pictures ?? [],
  }));
  // Written at once, not when the screen is next drawn: the app may be closed by then.
  const latest = useRef(now);
  const began = useRef(kept?.from ?? from);
  const done = useRef(false);
  const write = useCallback(
    (to: Partial<{ draft: Partial<T>; pictures: DraftPicture[] }>) => {
      // A picture that became ready after the text was sent or thrown away.
      if (done.current) return;
      latest.current = {
        draft: { ...latest.current.draft, ...to.draft },
        pictures: to.pictures ?? latest.current.pictures,
      };
      const { draft, pictures } = latest.current;
      // Everything taken back is nothing to keep.
      if (pictures.length === 0 && JSON.stringify(draft) === JSON.stringify(began.current))
        dropTextDraft(key);
      else {
        const kept: Kept<T> = { at: Date.now(), from: began.current, now: draft, pictures };
        keepTextDraft(key, kept);
      }
      setNow(latest.current);
    },
    [key],
  );
  const drop = useCallback(() => {
    dropTextDraft(key);
    for (const { id } of latest.current.pictures) dropTextPicture(id);
  }, [key]);
  return {
    draft: now.draft,
    pictures: now.pictures,
    /** It is what was written here before, and not what is on the server. */
    restored,
    /** What it was changed from is not what is there now. */
    outdated: restored && JSON.stringify(began.current) !== JSON.stringify(from),
    change: useCallback((draft: Partial<T>) => write({ draft }), [write]),
    addPicture: useCallback(
      (picture: DraftPicture) => write({ pictures: [...latest.current.pictures, picture] }),
      [write],
    ),
    sentPicture: useCallback(
      (id: string, sentAs: string) =>
        write({
          pictures: latest.current.pictures.map((p) =>
            p.id === id ? { ...p, sentAs, sentAt: Date.now() } : p,
          ),
        }),
      [write],
    ),
    /** Sent: nothing of it is left on the phone. */
    clear: useCallback(() => {
      done.current = true;
      drop();
    }, [drop]),
    startOver: () => {
      drop();
      began.current = from;
      latest.current = { draft: from, pictures: [] };
      setNow(latest.current);
      setRestored(false);
    },
  };
}
export type TextDraft<T extends object> = ReturnType<typeof useTextDraft<T>>;

/** At the app's start: old drafts, and pictures that no draft has. */
export function tidyTextDrafts(): void {
  dropOldTextDrafts(Date.now() - KEPT_MS);
  const wanted = new Set(keptTextDraftPictures());
  for (const id of keptTextPictures()) if (!wanted.has(id)) dropTextPicture(id);
}
