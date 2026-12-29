// SPDX-License-Identifier: AGPL-3.0-only
// A picture or film as it is shown, with addresses that last minutes: one's
// own, and those in what a leader gave (P3.38).
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import {
  TRAINING_MEDIA_SECONDS,
  type TrainingMedia,
  trainingMediaFilmKey,
  trainingMediaPictureKey,
  trainingMediaStillKey,
} from "@laganda/shared";

import type { MediaRow } from "./training-programmes.repository.ts";

export function trainingMediaView(storage: ObjectStorage | null, row: MediaRow): TrainingMedia {
  const { id, kind, state, shows, width, height, seconds, hasSound, size } = row;
  const urls = urlsOf(storage, row);
  return { id, kind, state, shows, width, height, seconds, hasSound, size, urls };
}

/**
 * The same for somebody who got it with a programme (part B). While it is
 * being made ready it is only told that it is: nothing of the file that was
 * sent, not even whether it has come. A refused one is not among the rows.
 */
export function givenMediaView(storage: ObjectStorage | null, row: MediaRow): TrainingMedia {
  if (row.state === "ready") return trainingMediaView(storage, row);
  const { id, kind, shows } = row;
  const unknown = { width: null, height: null, seconds: null, size: null, urls: null };
  return { id, kind, shows, state: "processing", hasSound: false, ...unknown };
}

function urlsOf(
  storage: ObjectStorage | null,
  { id, kind, state }: MediaRow,
): TrainingMedia["urls"] {
  if (!storage || state !== "ready") return null;
  const signedAt = new Date();
  const url = (key: string) =>
    storage.presignView(key, { expiresSeconds: TRAINING_MEDIA_SECONDS, signedAt });
  return kind === "film"
    ? { small: url(trainingMediaStillKey(id)), large: null, film: url(trainingMediaFilmKey(id)) }
    : {
        small: url(trainingMediaPictureKey(id, "small")),
        large: url(trainingMediaPictureKey(id, "large")),
        film: null,
      };
}
