// SPDX-License-Identifier: AGPL-3.0-only
// Sending a picture or a film of a training programme (P3.38) straight to the
// storage, with how far it is. Fetched when somebody chooses a file.
import type { AddTrainingMediaInput, TrainingMedia, TrainingMediaUpload } from "@laganda/shared";

/** What was wrong: the API's code, or that the file did not arrive. */
export class UploadError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = "UploadError";
    this.code = code;
  }
}
const NOT_SENT = "training_media_not_sent";

async function post<T>(path: string, csrf: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/v1/me/training-media${path}`, {
    method: "POST",
    headers: {
      accept: "application/json",
      "x-csrf-token": csrf,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }).catch(() => null);
  if (res?.ok) return (await res.json()) as T;
  const problem = (await res?.json().catch(() => null)) as { detail?: unknown } | null | undefined;
  throw new UploadError(typeof problem?.detail === "string" ? problem.detail : NOT_SENT);
}

/** `fetch` does not say how much has been sent. */
function put(
  file: File,
  upload: NonNullable<TrainingMediaUpload["upload"]>,
  onPercent: (percent: number) => void,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const failed = () => reject(new UploadError(NOT_SENT));
    if (signal.aborted) return failed();
    const request = new XMLHttpRequest();
    request.open("PUT", upload.url);
    for (const [name, value] of Object.entries(upload.headers)) {
      // The browser writes the length itself, and lets nobody else do it.
      if (!/^(content-length|host)$/i.test(name)) request.setRequestHeader(name, value);
    }
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onPercent(Math.floor((event.loaded / event.total) * 100));
    };
    request.onload = () => (request.status >= 200 && request.status < 300 ? resolve() : failed());
    request.onerror = failed;
    request.onabort = failed;
    signal.addEventListener("abort", () => request.abort(), { once: true });
    request.send(file);
  });
}

/** Sends it, or goes on where it stopped: the same ID is the same picture. */
export async function sendMedia(
  file: File,
  media: Pick<AddTrainingMediaInput, "id" | "personId" | "kind" | "shows" | "keepSound">,
  csrf: string,
  onPercent: (percent: number) => void,
  signal: AbortSignal,
): Promise<TrainingMedia> {
  const added = await post<TrainingMediaUpload>("", csrf, {
    ...media,
    contentType: file.type,
    size: file.size,
  } satisfies AddTrainingMediaInput);
  if (!added.upload) return added.media;
  await put(file, added.upload, onPercent, signal);
  return post<TrainingMedia>(`/${media.id}/sent`, csrf);
}
