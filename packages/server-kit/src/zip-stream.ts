// SPDX-License-Identifier: AGPL-3.0-only
// Reads a zip archive as it arrives, one file at a time (S.8, ADR 0111): the
// list of known vulnerabilities is some hundred megabytes and is neither kept
// on disk nor held in memory. What is held is one file and the bytes that have
// arrived but are not read yet.
//
// A zip has its table of contents last, so a stream is read from the files'
// own headers. The end is then checked against the table: as many files as it
// lists, and the archive's closing record. An archive that ends early, says
// something else than it holds, or holds a file that is too large is an error
// (`ZipError`), and whoever reads must not act on the files until the reader
// has finished.
//
// Understood: stored and deflated files, sizes in the header or after the file
// (a "data descriptor"), zip64 for the number of files. Not: encryption,
// archives in several parts.

import { crc32, inflateRawSync } from "node:zlib";

export type ZipErrorCode = "format" | "cut_off" | "too_large";

export class ZipError extends Error {
  readonly code: ZipErrorCode;

  constructor(code: ZipErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ZipError";
    this.code = code;
  }
}

export interface ZipEntry {
  name: string;
  data: Buffer;
}

export interface ZipLimits {
  /** One file, packed or unpacked. */
  maxEntryBytes: number;
  maxEntries: number;
}

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const DESCRIPTOR = 0x08074b50;
const END64 = 0x06064b50;
const LOCATOR64 = 0x07064b50;
const END = 0x06054b50;
const UNKNOWN32 = 0xffffffff;
/** More is asked for at a time than a file usually is, so that most are read in one go. */
const STEP = 64 * 1024;

/** The bytes that have arrived, and a place in them. */
class Window {
  private readonly source: AsyncIterator<Buffer>;
  private buffer: Buffer = Buffer.alloc(0);
  private at = 0;
  private ended = false;

  constructor(source: AsyncIterable<Buffer>) {
    this.source = source[Symbol.asyncIterator]();
  }

  get available(): number {
    return this.buffer.length - this.at;
  }

  /** Waits until `bytes` are there; false when the stream ends before. */
  async has(bytes: number): Promise<boolean> {
    if (this.available >= bytes) return true;
    const parts = [this.buffer.subarray(this.at)];
    let size = this.available;
    while (size < bytes && !this.ended) {
      const next = await this.source.next();
      if (next.done) this.ended = true;
      else if (next.value.length > 0) {
        parts.push(next.value);
        size += next.value.length;
      }
    }
    this.buffer = parts.length === 1 ? parts[0]! : Buffer.concat(parts, size);
    this.at = 0;
    return size >= bytes;
  }

  /** What is there, without moving. */
  peek(bytes = this.available): Buffer {
    return this.buffer.subarray(this.at, this.at + bytes);
  }

  take(bytes: number): Buffer {
    const taken = this.buffer.subarray(this.at, this.at + bytes);
    this.at += bytes;
    return taken;
  }

  async need(bytes: number): Promise<Buffer> {
    if (!(await this.has(bytes))) throw new ZipError("cut_off", "the archive ends early");
    return this.take(bytes);
  }
}

function inflate(packed: Buffer, limits: ZipLimits): { data: Buffer; read: number } | null {
  try {
    const result = inflateRawSync(packed, {
      info: true,
      maxOutputLength: limits.maxEntryBytes,
    }) as unknown as { buffer: Buffer; engine: { bytesWritten: number } };
    return { data: result.buffer, read: result.engine.bytesWritten };
  } catch (error) {
    const code = (error as { code?: string }).code;
    // The file goes on after what has arrived.
    if (code === "Z_BUF_ERROR") return null;
    if (code === "ERR_BUFFER_TOO_LARGE") {
      throw new ZipError("too_large", "a file in the archive is too large", { cause: error });
    }
    throw new ZipError("format", "a file in the archive cannot be unpacked", { cause: error });
  }
}

/** A file whose size is only said after it: unpacked from what has arrived, again with more until it ends. */
async function inflateUnknown(window: Window, limits: ZipLimits): Promise<Buffer> {
  for (let wanted = 1; ; wanted = window.available * 2) {
    const more = await window.has(Math.max(wanted, STEP));
    const result = inflate(window.peek(), limits);
    if (result) {
      window.take(result.read);
      return result.data;
    }
    if (!more) throw new ZipError("cut_off", "the archive ends in the middle of a file");
    if (window.available > limits.maxEntryBytes) {
      throw new ZipError("too_large", "a file in the archive is too large");
    }
  }
}

/** The sizes of a zip64 header, where the ordinary fields say "look there". */
function zip64Sizes(extra: Buffer, unpacked: number, packed: number): [number, number] {
  for (let at = 0; at + 4 <= extra.length;) {
    const id = extra.readUInt16LE(at);
    const size = extra.readUInt16LE(at + 2);
    if (id === 1) {
      let field = at + 4;
      const next = () => {
        if (field + 8 > at + 4 + size || field + 8 > extra.length) {
          throw new ZipError("format", "a zip64 header is too short");
        }
        const value = Number(extra.readBigUInt64LE(field));
        field += 8;
        return value;
      };
      const u = unpacked === UNKNOWN32 ? next() : unpacked;
      const p = packed === UNKNOWN32 ? next() : packed;
      return [u, p];
    }
    at += 4 + size;
  }
  throw new ZipError("format", "a zip64 header is missing");
}

/**
 * The files of a zip archive, in the order they lie in it. Throws a ZipError
 * when the archive is not whole: also after the last file, so act only when
 * the loop has ended.
 */
export async function* readZip(
  source: AsyncIterable<Buffer>,
  limits: ZipLimits,
): AsyncGenerator<ZipEntry, void, void> {
  const window = new Window(source);
  let entries = 0;

  for (;;) {
    if (!(await window.has(4))) {
      throw new ZipError(
        entries === 0 && window.available === 0 ? "format" : "cut_off",
        "the archive ends before its table of contents",
      );
    }
    const signature = window.peek(4).readUInt32LE(0);
    if (signature !== LOCAL) break;

    const header = await window.need(30);
    const flags = header.readUInt16LE(6);
    const method = header.readUInt16LE(8);
    let checksum = header.readUInt32LE(14);
    let packed = header.readUInt32LE(18);
    let unpacked = header.readUInt32LE(22);
    const name = (await window.need(header.readUInt16LE(26))).toString("utf8");
    const extra = await window.need(header.readUInt16LE(28));
    if (flags & 0x1) throw new ZipError("format", "the archive is encrypted");
    if (method !== 0 && method !== 8)
      throw new ZipError("format", "unknown packing in the archive");
    entries += 1;
    if (entries > limits.maxEntries) throw new ZipError("too_large", "too many files");

    const sizedLater = (flags & 0x8) !== 0;
    const zip64 = packed === UNKNOWN32 || unpacked === UNKNOWN32;
    if (zip64) [unpacked, packed] = zip64Sizes(extra, unpacked, packed);

    let data: Buffer;
    if (sizedLater && packed === 0 && unpacked === 0) {
      // Stored, with no size before it: only an empty file can be told from what follows.
      data = method === 8 ? await inflateUnknown(window, limits) : Buffer.alloc(0);
      // The descriptor: an optional signature, the checksum and the two sizes.
      if ((await window.has(4)) && window.peek(4).readUInt32LE(0) === DESCRIPTOR) window.take(4);
      const descriptor = await window.need(zip64 ? 20 : 12);
      checksum = descriptor.readUInt32LE(0);
      const said = zip64 ? Number(descriptor.readBigUInt64LE(12)) : descriptor.readUInt32LE(8);
      if (said !== data.length) throw new ZipError("format", "a file is not the size it says");
    } else {
      if (packed > limits.maxEntryBytes || unpacked > limits.maxEntryBytes) {
        throw new ZipError("too_large", "a file in the archive is too large");
      }
      const body = await window.need(packed);
      if (method === 0) data = Buffer.from(body);
      else {
        const result = inflate(body, limits);
        if (!result) throw new ZipError("format", "a file ends before its end");
        data = result.data;
      }
      if (data.length !== unpacked) throw new ZipError("format", "a file is not the size it says");
      if (sizedLater) {
        if ((await window.has(4)) && window.peek(4).readUInt32LE(0) === DESCRIPTOR) window.take(4);
        await window.need(zip64 ? 20 : 12);
      }
    }
    if (crc32(data) !== checksum) throw new ZipError("format", "a file's checksum is wrong");
    // A directory has a name and nothing else.
    if (!name.endsWith("/")) yield { name, data };
  }

  // The table of contents: one line per file, then how many there were.
  let listed = 0;
  let total: number | null = null;
  for (;;) {
    if (!(await window.has(4))) throw new ZipError("cut_off", "the archive has no end");
    const signature = window.peek(4).readUInt32LE(0);
    if (signature === CENTRAL) {
      const line = await window.need(46);
      await window.need(line.readUInt16LE(28) + line.readUInt16LE(30) + line.readUInt16LE(32));
      listed += 1;
      if (listed > limits.maxEntries) throw new ZipError("too_large", "too many files");
    } else if (signature === END64) {
      const record = await window.need(56);
      total = Number(record.readBigUInt64LE(32));
      const rest = Number(record.readBigUInt64LE(4)) - 44;
      if (rest < 0 || rest > STEP) throw new ZipError("format", "the archive's end is wrong");
      await window.need(rest);
    } else if (signature === LOCATOR64) {
      await window.need(20);
    } else if (signature === END) {
      const record = await window.need(22);
      const said = record.readUInt16LE(10);
      if (said !== 0xffff || total === null) total = said;
      await window.need(record.readUInt16LE(20));
      break;
    } else {
      throw new ZipError("format", "the archive is not a zip archive");
    }
  }
  if (await window.has(1)) throw new ZipError("format", "something follows the archive's end");
  if (listed !== entries || total !== entries) {
    throw new ZipError("format", "the archive does not hold what its table of contents says");
  }
}
