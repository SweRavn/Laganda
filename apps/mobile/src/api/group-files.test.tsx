// SPDX-License-Identifier: AGPL-3.0-only
// Files put on a group from the phone (P3.29): one after the other, one that
// is refused does not stop the rest, and a chosen file is never deleted.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react-native";
import type { ReactNode } from "react";

import { FILES_AT_ONCE, useSendFiles } from "./group-files.ts";

const mockPost = jest.fn();
const mockDeleted: string[] = [];
let mockSize = 100;
jest.mock("../state/session.tsx", () => ({
  useSession: () => ({ personId: "me", api: { POST: mockPost } }),
}));
jest.mock("./queries.ts", () => ({
  data: (result: { data: unknown }) => result.data,
}));
jest.mock("expo-image-manipulator", () => ({
  SaveFormat: { JPEG: "jpeg" },
  ImageManipulator: {
    manipulate: () => ({
      resize: jest.fn(),
      renderAsync: () =>
        Promise.resolve({ saveAsync: () => Promise.resolve({ uri: "file:///cache/new.jpg" }) }),
    }),
  },
}));
jest.mock("expo-file-system", () => ({
  UploadType: { BINARY_CONTENT: 0 },
  File: class {
    uri: string;
    exists = true;
    constructor(uri: string) {
      this.uri = uri;
    }
    get size() {
      return mockSize;
    }
    delete() {
      mockDeleted.push(this.uri);
    }
    createUploadTask() {
      return { uploadAsync: () => Promise.resolve({ status: 200 }) };
    }
  },
}));

const client = new QueryClient({ defaultOptions: { mutations: { gcTime: 0 } } });
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
const started = { documentId: "d", versionId: "v", uploadUrl: "https://files", headers: {} };
const uploads = () =>
  mockPost.mock.calls
    .filter(([path]) => String(path).endsWith("/files"))
    .map(([, options]) => (options as { body: { fileName: string } }).body.fileName);

beforeEach(() => {
  mockSize = 100;
  mockDeleted.length = 0;
  mockPost.mockReset().mockResolvedValue({ data: started });
});
afterAll(() => client.clear());

async function send(files: Parameters<ReturnType<typeof useSendFiles>["mutateAsync"]>[0]) {
  const { result } = renderHook(() => useSendFiles({ clubId: "c", groupId: "g" }), {
    wrapper,
  });
  let sent: Awaited<ReturnType<typeof result.current.mutateAsync>> | undefined;
  await act(async () => {
    sent = await result.current.mutateAsync(files);
  });
  return sent;
}

it("sends each file, and one of a kind that is not taken does not stop the others", async () => {
  const files = ["a.pdf", "b.exe", "c.pdf"].map((name) => ({ uri: `file:///${name}`, name }));
  expect(await send(files)).toEqual({ sent: 2, code: "document_type_not_allowed" });
  expect(uploads()).toEqual(["a.pdf", "c.pdf"]);
  expect(mockDeleted).toEqual([]);
});

it("draws a picture anew and deletes only its own copy", async () => {
  const picture = { uri: "file:///IMG.heic", name: "IMG.heic", picture: { width: 10, height: 10 } };
  expect(await send([picture])).toEqual({ sent: 1, code: null });
  expect(uploads()).toEqual(["IMG.jpg"]);
  expect(mockDeleted).toEqual(["file:///cache/new.jpg"]);
});

it("takes so many at once, and says so", async () => {
  const files = Array.from({ length: FILES_AT_ONCE + 1 }, (_, i) => ({
    uri: `file:///${i}.pdf`,
    name: `${i}.pdf`,
  }));
  expect(await send(files)).toEqual({ sent: FILES_AT_ONCE, code: "documents_too_many" });
});

it("an empty file is not sent", async () => {
  mockSize = 0;
  expect(await send([{ uri: "file:///a.pdf", name: "a.pdf" }])).toEqual({
    sent: 0,
    code: "document_upload_failed",
  });
  expect(uploads()).toEqual([]);
});
