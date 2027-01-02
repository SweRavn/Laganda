// SPDX-License-Identifier: AGPL-3.0-only
// Pictures put in a text in the app (P3.28 part D): drawn anew as a JPEG, so
// that where it was taken is not in it, kept with the draft, and sent when
// the text is.
import type { ApiClient } from "@laganda/api-client";
import { pictureReferences } from "@laganda/shared";
import { remapPictures } from "@laganda/shared/markdown";
import { File, Paths, UploadType } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";

import { keepTextPicture, keptTextPicture } from "../cache/account-cache.ts";
import { receiptSize } from "./cash-desk-receipts.ts";
import { messageId } from "./chat-ids.ts";
import { temporaryFile } from "./match-notes-outbox.ts";
import { data } from "./response.ts";
import type { DraftPicture, TextDraft } from "./text-drafts.ts";

const PICTURE_TYPE = "image/jpeg";
/** The server drops a picture that no text has after a day; well before that it is sent again. */
const THERE_MS = 12 * 3_600_000;

export interface Photo {
  uri: string;
  width: number;
  height: number;
}

/** A photo from the camera or the library as we send it; the file it was in is gone afterwards. */
export async function jpegOf({
  uri,
  width,
  height,
}: Photo): Promise<{ bytes: ArrayBuffer; width: number; height: number }> {
  const context = ImageManipulator.manipulate(uri);
  const size = receiptSize(width, height);
  if (size.width !== width || size.height !== height) context.resize(size);
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.8 });
  const file = new File(saved.uri);
  try {
    return { bytes: await file.arrayBuffer(), ...size };
  } finally {
    // Only the encrypted copy is kept: not this one, nor the picker's.
    for (const left of [file, new File(uri)]) {
      if (left.uri.startsWith(Paths.cache.uri) && left.exists) left.delete();
    }
  }
}

/** Keeps a photo for a draft; null when there is nowhere to keep it. */
export async function keepPhoto(photo: Photo): Promise<DraftPicture | null> {
  const { bytes } = await jpegOf(photo);
  const id = messageId();
  return keepTextPicture(id, bytes) ? { id, size: bytes.byteLength } : null;
}

/** How a kind of text asks for somewhere to send a picture, and says that it is there. */
export interface PictureRoute {
  start: (body: { contentType: typeof PICTURE_TYPE; size: number }) => Promise<{
    pictureId: string;
    uploadUrl: string;
    headers: Record<string, string>;
  }>;
  uploaded: (pictureId: string) => Promise<unknown>;
}

async function send(route: PictureRoute, id: string): Promise<string> {
  const bytes = keptTextPicture(id);
  if (!bytes) throw new Error("the picture is not on the phone");
  const upload = await route.start({ contentType: PICTURE_TYPE, size: bytes.byteLength });
  const file = temporaryFile(`${id}.jpg`, bytes);
  try {
    const put = await file
      .createUploadTask(upload.uploadUrl, {
        httpMethod: "PUT",
        uploadType: UploadType.BINARY_CONTENT,
        headers: { "content-type": upload.headers["content-type"] ?? PICTURE_TYPE },
        sessionType: "foreground",
      })
      .uploadAsync();
    if (put.status < 200 || put.status >= 300) throw new Error(`upload failed: ${put.status}`);
  } finally {
    if (file.exists) file.delete();
  }
  await route.uploaded(upload.pictureId);
  return upload.pictureId;
}

/**
 * The text as it is sent: its new pictures are on the server, under the
 * server's IDs. One that arrived before something else failed is not sent again.
 */
export async function sendPictures<T extends object>(
  route: PictureRoute,
  text: string,
  { pictures, sentPicture }: Pick<TextDraft<T>, "pictures" | "sentPicture">,
): Promise<string> {
  const ids = new Map<string, string>();
  for (const { id } of pictureReferences(text)) {
    const picture = pictures.find((p) => p.id === id);
    if (!picture) continue;
    const there = picture.sentAs && Date.now() - (picture.sentAt ?? 0) < THERE_MS;
    const sentAs = there ? picture.sentAs! : await send(route, id);
    if (!there) sentPicture(id, sentAs);
    ids.set(id, sentAs);
  }
  return remapPictures(text, ids);
}

export const trainingPictureRoute = (api: ApiClient, clubId: string): PictureRoute => ({
  start: async (body) =>
    data(
      await api.POST("/api/v1/clubs/{clubId}/training-pictures", {
        params: { path: { clubId } },
        body,
      }),
    ),
  uploaded: (pictureId) =>
    api.POST("/api/v1/clubs/{clubId}/training-pictures/{pictureId}/uploaded", {
      params: { path: { clubId, pictureId } },
    }),
});

/** Of a new announcement, to a group or the club, or of one that is changed. */
export const announcementPictureRoute = (
  api: ApiClient,
  clubId: string,
  of: { announcementId: string } | { groupId: string | null },
): PictureRoute => ({
  start: async (body) =>
    data(
      "announcementId" in of
        ? await api.POST("/api/v1/clubs/{clubId}/announcements/{announcementId}/pictures", {
            params: { path: { clubId, announcementId: of.announcementId } },
            body,
          })
        : of.groupId
          ? await api.POST("/api/v1/clubs/{clubId}/groups/{groupId}/announcement-pictures", {
              params: { path: { clubId, groupId: of.groupId } },
              body,
            })
          : await api.POST("/api/v1/clubs/{clubId}/announcement-pictures", {
              params: { path: { clubId } },
              body,
            }),
    ),
  uploaded: (pictureId) =>
    api.POST("/api/v1/clubs/{clubId}/announcement-pictures/{pictureId}/uploaded", {
      params: { path: { clubId, pictureId } },
    }),
});
