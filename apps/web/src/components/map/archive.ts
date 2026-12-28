// SPDX-License-Identifier: AGPL-3.0-only
// Reads the map file piece by piece (range requests, PMTiles) from our own
// host (P3.30). Without the session's cookies and without saying which page
// asks: the piece says where somebody looks.
import { PMTiles, type RangeResponse, type Source } from "pmtiles";

class OwnFile implements Source {
  private readonly path: string;

  constructor(path: string) {
    this.path = path;
  }

  getKey(): string {
    return this.path;
  }

  async getBytes(offset: number, length: number, signal?: AbortSignal): Promise<RangeResponse> {
    const answer = await fetch(this.path, {
      headers: { range: `bytes=${offset}-${offset + length - 1}` },
      credentials: "omit",
      referrerPolicy: "no-referrer",
      ...(signal ? { signal } : {}),
    });
    // 200 would be the whole file, gigabytes of it.
    if (answer.status !== 206) {
      await answer.body?.cancel();
      throw new Error(`map file: ${answer.status}`);
    }
    return { data: await answer.arrayBuffer() };
  }
}

const archives = new Map<string, PMTiles>();
/** One per file for the page: what is known about it is read once. */
export function archiveOf(path: string): PMTiles {
  const archive = archives.get(path) ?? new PMTiles(new OwnFile(path));
  archives.set(path, archive);
  return archive;
}
export const forgetArchive = (path: string): boolean => archives.delete(path);
