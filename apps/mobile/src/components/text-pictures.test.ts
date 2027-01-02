// SPDX-License-Identifier: AGPL-3.0-only
// Pictures for the page with the text editor (P3.28 part D): small, as data,
// and no file of them is left on the phone.
import { pageImage } from "./text-pictures.ts";

const mockFiles = new Set<string>();
const mockResize = jest.fn();
let mockBase64: string | undefined = "AAAA";
jest.mock("expo-crypto", () => ({ randomUUID: () => "u" }));
jest.mock("expo-image-picker", () => ({}));
jest.mock("../api/match-notes-outbox.ts", () => ({
  temporaryFile: (name: string) => ({ uri: `file:///tmp/${name}` }),
}));
jest.mock("expo-file-system", () => {
  class File {
    uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    get exists() {
      return mockFiles.has(this.uri);
    }
    delete() {
      mockFiles.delete(this.uri);
    }
    static downloadFileAsync(url: string, to: { uri: string }) {
      if (url.endsWith("gone")) return Promise.reject(new Error("404"));
      mockFiles.add(to.uri);
      return Promise.resolve(new File(to.uri));
    }
  }
  return { File };
});
jest.mock("expo-image-manipulator", () => ({
  SaveFormat: { JPEG: "jpeg" },
  ImageManipulator: {
    manipulate: () => ({
      resize(size: unknown) {
        mockResize(size);
        return {
          renderAsync: () =>
            Promise.resolve({
              saveAsync: () => {
                mockFiles.add("file:///small.jpg");
                return Promise.resolve({ uri: "file:///small.jpg", base64: mockBase64 });
              },
            }),
        };
      },
    }),
  },
}));

beforeEach(() => {
  mockFiles.clear();
  mockBase64 = "AAAA";
});

it("is small data, and leaves no file", async () => {
  await expect(pageImage("https://files.example/a")).resolves.toBe("data:image/jpeg;base64,AAAA");
  expect(mockResize).toHaveBeenCalledWith({ width: 480 });
  expect(mockFiles.size).toBe(0);
});

it("leaves the picture that is kept on the phone where it is", async () => {
  mockFiles.add("file:///kept.webp");
  await pageImage("file:///kept.webp");
  expect([...mockFiles]).toEqual(["file:///kept.webp"]);
});

it("is nothing when it cannot be read, or is too large still", async () => {
  await expect(pageImage("https://files.example/gone")).resolves.toBeNull();
  mockBase64 = "A".repeat(500_000);
  await expect(pageImage("file:///kept.webp")).resolves.toBeNull();
  expect(mockFiles.size).toBe(0);
});
