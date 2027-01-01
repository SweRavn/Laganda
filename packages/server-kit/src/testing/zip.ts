// SPDX-License-Identifier: AGPL-3.0-only
// Zip archives for tests, made here so that none are kept in the repository:
// the list of known vulnerabilities as OSV publishes it (S.8), and the ways
// such an archive can be wrong.

import { crc32, deflateRawSync } from "node:zlib";

export interface TestZipFile {
  name: string;
  data: Buffer | string;
}

export interface TestZipOptions {
  /** The sizes and the checksum after each file instead of before it ("data descriptor"). */
  descriptors?: boolean;
  /** Files as they are, not deflated. */
  stored?: boolean;
  /** The end of the archive in the 64-bit form, as the real list has it. */
  zip64?: boolean;
  /** How many files the table of contents says there are; the true number when left out. */
  listed?: number;
  /** A checksum that is wrong, for the file with this name. */
  wrongChecksum?: string;
}

/** A zip archive of the files. */
export function testZip(files: readonly TestZipFile[], options: TestZipOptions = {}): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name);
    const data = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data);
    const packed = options.stored ? data : deflateRawSync(data);
    const checksum = (crc32(data) ^ (options.wrongChecksum === file.name ? 1 : 0)) >>> 0;
    const flags = options.descriptors ? 0x8 : 0;
    const method = options.stored ? 0 : 8;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    if (!options.descriptors) {
      local.writeUInt32LE(checksum, 14);
      local.writeUInt32LE(packed.length, 18);
      local.writeUInt32LE(data.length, 22);
    }
    local.writeUInt16LE(name.length, 26);
    const own = [local, name, packed];
    if (options.descriptors) {
      const descriptor = Buffer.alloc(16);
      descriptor.writeUInt32LE(0x08074b50, 0);
      descriptor.writeUInt32LE(checksum, 4);
      descriptor.writeUInt32LE(packed.length, 8);
      descriptor.writeUInt32LE(data.length, 12);
      own.push(descriptor);
    }

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(flags, 8);
    entry.writeUInt16LE(method, 10);
    entry.writeUInt32LE(checksum, 16);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, name);

    for (const part of own) {
      parts.push(part);
      offset += part.length;
    }
  }
  const directory = Buffer.concat(central);
  const listed = options.listed ?? files.length;
  parts.push(directory);
  if (options.zip64) {
    const end64 = Buffer.alloc(56);
    end64.writeUInt32LE(0x06064b50, 0);
    end64.writeBigUInt64LE(44n, 4);
    end64.writeUInt16LE(45, 12);
    end64.writeUInt16LE(45, 14);
    end64.writeBigUInt64LE(BigInt(listed), 24);
    end64.writeBigUInt64LE(BigInt(listed), 32);
    end64.writeBigUInt64LE(BigInt(directory.length), 40);
    end64.writeBigUInt64LE(BigInt(offset), 48);
    const locator = Buffer.alloc(20);
    locator.writeUInt32LE(0x07064b50, 0);
    locator.writeBigUInt64LE(BigInt(offset + directory.length), 8);
    locator.writeUInt32LE(1, 16);
    parts.push(end64, locator);
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(options.zip64 ? 0xffff : listed, 8);
  end.writeUInt16LE(options.zip64 ? 0xffff : listed, 10);
  end.writeUInt32LE(options.zip64 ? 0xffffffff : directory.length, 12);
  end.writeUInt32LE(options.zip64 ? 0xffffffff : offset, 16);
  parts.push(end);
  return Buffer.concat(parts);
}

/** The archive as it would arrive: in pieces of `size` bytes. */
export async function* inPieces(archive: Buffer, size = 1000): AsyncGenerator<Buffer, void, void> {
  for (let at = 0; at < archive.length; at += size) {
    await Promise.resolve();
    yield archive.subarray(at, at + size);
  }
}

/** An advisory as OSV writes one for an npm library, with one range. */
export function testAdvisory(
  id: string,
  library: string,
  events: readonly Record<string, string>[],
  more: Record<string, unknown> = {},
): TestZipFile {
  return {
    name: `${id}.json`,
    data: JSON.stringify({
      schema_version: "1.7.3",
      id,
      modified: "2026-12-01T00:00:00Z",
      summary: `About ${library}`,
      affected: [
        { package: { ecosystem: "npm", name: library }, ranges: [{ type: "SEMVER", events }] },
      ],
      database_specific: { severity: "HIGH" },
      ...more,
    }),
  };
}
