// SPDX-License-Identifier: AGPL-3.0-only
// Pictures in texts on the phone (training plans, P3.13; announcements,
// P3.28 part B): fetched when the text is shown, and read from the phone
// after that, without coverage too.
import { useEffect, useState } from "react";

import { keepTrainingPictures, keptPicture, type PictureFile } from "../cache/training-pictures.ts";
import { useScope } from "./queries.ts";

/** Where each picture is on the phone; null: not there yet. */
export type Kept = (id: string) => string | null;

export function useKeptPictures(pictures: readonly PictureFile[]): Kept {
  const [personId] = useScope();
  const [, setChanged] = useState(0);
  // The links are new every day: what could not be fetched with the old ones is tried again.
  const wanted = pictures.map((p) => p.url).join("\n");
  useEffect(() => {
    if (!personId || pictures.length === 0) return;
    let shown = true;
    void keepTrainingPictures(personId, pictures).then(() => {
      if (shown) setChanged((n) => n + 1);
    });
    return () => {
      shown = false;
    };
    // `pictures` is new at every render; `wanted` is what it says.
  }, [personId, wanted]);
  return (id) => (personId ? keptPicture(personId, id) : null);
}
