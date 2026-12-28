// SPDX-License-Identifier: AGPL-3.0-only
// Files put on a group from the phone (P3.29 part A, ADR 0094): several at a
// time, one after the other, straight to the storage. The archive takes no
// files without a connection. A picture from the library is drawn anew, so
// that where it was taken is not in it; a chosen file is sent as it is.
import { type ApiClient, ApiError } from "@laganda/api-client";
import { DOCUMENT_FILE_TYPES, DOCUMENT_MAX_BYTES, documentContentType } from "@laganda/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { File, UploadType } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { useState } from "react";

import { useSession } from "../state/session.tsx";
import { data } from "./queries.ts";

/** Longest side in pixels of a picture from the library. */
const PICTURE_MAX = 2560;
export const FILES_AT_ONCE = 20;
export const FILE_TYPES = [...new Set(Object.values(DOCUMENT_FILE_TYPES))];

export interface FileToSend {
  uri: string;
  name: string;
  /** From the photo library: drawn anew. */
  picture?: { width: number; height: number };
}

/** What the group's files tab shows: its files and its folders. */
export function useGroupFiles(groupId: string) {
  const { api, personId } = useSession();
  return useQuery({
    queryKey: ["documents", personId, "group", groupId],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/groups/{groupId}/files", {
          params: { path: { groupId }, query: { limit: 100 } },
        }),
      ),
    enabled: personId !== null,
    // A file just sent is shown once it has been scanned.
    refetchInterval: (query) =>
      query.state.data?.documents.some((d) => d.latest?.status === "pending") ? 5000 : false,
  });
}

/** A file that cannot be sent, with the code its message has. */
export class FileRefused extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

async function drawnAnew(file: FileToSend & { picture: { width: number; height: number } }) {
  const { width, height } = file.picture;
  const context = ImageManipulator.manipulate(file.uri);
  if (Math.max(width, height) > PICTURE_MAX) {
    context.resize(width >= height ? { width: PICTURE_MAX } : { height: PICTURE_MAX });
  }
  const image = await context.renderAsync();
  return new File((await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.85 })).uri);
}

async function sendOne(
  api: ApiClient,
  { clubId, groupId }: { clubId: string; groupId: string },
  sent: FileToSend,
): Promise<void> {
  const { picture } = sent;
  const name = picture ? `${sent.name.replace(/\.[^.]*$/, "")}.jpg` : sent.name;
  const contentType = documentContentType(name);
  if (!contentType) throw new FileRefused("document_type_not_allowed");
  const file = picture ? await drawnAnew({ ...sent, picture }) : new File(sent.uri);
  try {
    if (file.size > DOCUMENT_MAX_BYTES) throw new FileRefused("document_too_large");
    if (file.size === 0) throw new FileRefused("document_upload_failed");
    const started = data(
      await api.POST("/api/v1/groups/{groupId}/files", {
        params: { path: { groupId } },
        body: { fileName: name.slice(-200), size: file.size },
      }),
    );
    const put = await file
      .createUploadTask(started.uploadUrl, {
        httpMethod: "PUT",
        uploadType: UploadType.BINARY_CONTENT,
        headers: { "content-type": started.headers["content-type"] ?? contentType },
        sessionType: "foreground",
      })
      .uploadAsync();
    if (put.status < 200 || put.status >= 300) throw new FileRefused("document_upload_failed");
    const { documentId, versionId } = started;
    data(
      await api.POST(
        "/api/v1/clubs/{clubId}/documents/{documentId}/versions/{versionId}/uploaded",
        { params: { path: { clubId, documentId, versionId } } },
      ),
    );
  } finally {
    // Only the picture made here: a chosen file is the person's own.
    if (picture && file.exists) file.delete();
  }
}

export interface SentFiles {
  sent: number;
  /** Why the first that could not be sent was not; null: all were. */
  code: string | null;
}

/** Sends the files; one that cannot be sent does not stop the others. */
export function useSendFiles(group: { clubId: string; groupId: string }) {
  const { api, personId } = useSession();
  const queryClient = useQueryClient();
  const [number, setNumber] = useState(0);
  const send = useMutation({
    networkMode: "always",
    mutationFn: async (files: readonly FileToSend[]): Promise<SentFiles> => {
      const result: SentFiles = { sent: 0, code: null };
      for (const [index, file] of files.slice(0, FILES_AT_ONCE).entries()) {
        setNumber(index + 1);
        try {
          await sendOne(api, group, file);
          result.sent++;
        } catch (error) {
          const code =
            error instanceof FileRefused
              ? error.code
              : error instanceof ApiError
                ? (error.problem?.detail ?? "failed")
                : "document_upload_failed";
          result.code ??= code;
        }
      }
      if (files.length > FILES_AT_ONCE) result.code ??= "documents_too_many";
      return result;
    },
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: ["documents", personId, "group", group.groupId],
      }),
  });
  return { ...send, number };
}
