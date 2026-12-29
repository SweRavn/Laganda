// SPDX-License-Identifier: AGPL-3.0-only
// What is done to a film before anybody sees it (P4.1, ADR 0090 decision 14),
// with ffmpeg and ffprobe as programs of their own (docs/licensing.md): never
// a library in our process, never a shell, and only on a file on the disk.
// - The picture is copied, not made again: one core and little memory. Only a
//   film for a training programme that is larger than what is kept is made
//   smaller (`shrinkFilm`, P3.38), on one core too.
// - Everything else goes: where and when it was made, which phone, chapters,
//   subtitles, data tracks, and the sound unless whoever filmed kept it.
// - What comes out is looked at again; anything unexpected, and it is refused.
// - Each program gets so much memory and no more (`prlimit`, util-linux): a
//   file of some kB can say that it holds millions of pictures.
// A missing or failing program is an error, never "nothing to remove".

import { spawn } from "node:child_process";
import { open, rm } from "node:fs/promises";

import { FILM_LIMITS, type FilmCodec, z } from "@laganda/shared";

/** The film cannot be shown: not one, too long, or of a kind browsers and phones do not play. */
export class FilmRefusedError extends Error {
  readonly reason: "no_film" | "codec" | "too_long" | "not_clean";

  constructor(reason: FilmRefusedError["reason"]) {
    super(`film refused: ${reason}`);
    this.name = "FilmRefusedError";
    this.reason = reason;
  }
}

/** The program could not do its work (missing, stopped): try again. */
export class MediaProgramError extends Error {
  /** It ran, and was killed or fell over: the file can be the cause. */
  readonly stopped: boolean;

  constructor(program: string, why: string, stopped: boolean) {
    super(`${program}: ${why}`);
    this.name = "MediaProgramError";
    this.stopped = stopped;
  }
}

export interface MediaPrograms {
  ffmpeg: string;
  ffprobe: string;
  prlimit: string;
}
export const MEDIA_PROGRAMS: MediaPrograms = {
  ffmpeg: "ffmpeg",
  ffprobe: "ffprobe",
  prlimit: "prlimit",
};

const MB = 1024 * 1024;
/**
 * The address space of a program. Reading and copying ten minutes in 4K stays
 * under 384 MB; the still opens pictures of that size, several at a time.
 * Making a 4K film smaller takes up to 768 MB with ffmpeg 7, which keeps some
 * large pictures waiting.
 */
const MEMORY = { copy: 512 * MB, still: 768 * MB, shrink: 1024 * MB };

interface Result {
  code: number;
  stdout: string;
}

/**
 * Runs a program with arguments (no shell) and no environment of ours: it
 * reads what somebody sent us. Its own words are not logged, since they can
 * hold what is written in the file.
 */
function run(
  programs: MediaPrograms,
  name: "ffmpeg" | "ffprobe",
  args: readonly string[],
  { timeoutMs, memory }: { timeoutMs: number; memory: number },
): Promise<Result> {
  const program = programs[name];
  return new Promise((resolve, reject) => {
    // prlimit becomes the program: a signal reaches it.
    const child = spawn(programs.prlimit, [`--as=${memory}`, "--core=0", "--", program, ...args], {
      stdio: ["ignore", "pipe", "ignore"],
      env: { PATH: process.env.PATH, MALLOC_ARENA_MAX: "1" },
      timeout: timeoutMs,
      killSignal: "SIGKILL",
    });
    const chunks: Buffer[] = [];
    let size = 0;
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > 1_000_000) child.kill("SIGKILL");
      else chunks.push(chunk);
    });
    child.on("error", (error: NodeJS.ErrnoException) =>
      reject(new MediaProgramError(programs.prlimit, error.code ?? "could not start", false)),
    );
    child.on("close", (code, signal) => {
      if (code === null) reject(new MediaProgramError(program, signal ?? "stopped", true));
      // prlimit's own answer: there is no such program, or it cannot be run.
      else if (code === 126 || code === 127) {
        reject(new MediaProgramError(program, "could not start", false));
      } else resolve({ code, stdout: Buffer.concat(chunks).toString("utf8") });
    });
  });
}

const ProbeSchema = z.object({
  format: z.object({
    format_name: z.string(),
    duration: z.coerce.number().optional(),
    tags: z.record(z.string(), z.unknown()).default({}),
  }),
  chapters: z.array(z.unknown()).default([]),
  streams: z.array(
    z.object({
      codec_type: z.string().optional(),
      codec_name: z.string().optional(),
      width: z.number().optional(),
      height: z.number().optional(),
      side_data_list: z
        .array(z.object({ rotation: z.number().optional() }))
        .optional()
        .catch(undefined),
      disposition: z.object({ attached_pic: z.number().default(0) }).optional(),
      tags: z.record(z.string(), z.unknown()).default({}),
    }),
  ),
});
type Probe = z.infer<typeof ProbeSchema>;

const PROBE = [
  ...["-v", "quiet", "-protocol_whitelist", "file", "-f", "mov", "-print_format", "json"],
  ...["-show_format", "-show_streams", "-show_chapters"],
];

async function probe(programs: MediaPrograms, path: string): Promise<Probe | null> {
  const { code, stdout } = await run(programs, "ffprobe", [...PROBE, path], {
    ...{ timeoutMs: 60_000, memory: MEMORY.copy },
  });
  if (code !== 0) return null;
  try {
    return ProbeSchema.parse(JSON.parse(stdout));
  } catch {
    return null;
  }
}

const videoOf = (p: Probe) =>
  p.streams.filter((s) => s.codec_type === "video" && s.disposition?.attached_pic !== 1);

export interface FilmSize {
  width: number;
  height: number;
}

/** As it is shown: a phone films lying down and writes which way is up. */
function shownSize({ width = 0, height = 0, side_data_list }: Probe["streams"][number]): FilmSize {
  const turned = side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0;
  return Math.abs(turned) % 180 === 90 ? { width: height, height: width } : { width, height };
}

/** The longest index that is read into memory. */
const HEAD_MAX = 32 * MB;
/** Ten minutes at 240 pictures a second, and some more. */
const PICTURES_MAX = 200_000;
/** The boxes on the way to a track's list of samples. */
const CONTAINERS = new Set(["trak", "mdia", "minf", "stbl"]);

/** The most samples a picture track in this `moov` (its content) says it has. */
function declaredPictures(moov: Buffer): number {
  let most = 0;
  const walk = (from: number, to: number, track: { video: boolean; samples: number }) => {
    for (let at = from; at + 8 <= to;) {
      const size = moov.readUInt32BE(at);
      const type = moov.toString("latin1", at + 4, at + 8);
      const end = size < 8 ? to : Math.min(to, at + size);
      if (type === "trak") {
        const own = { video: false, samples: 0 };
        walk(at + 8, end, own);
        if (own.video) most = Math.max(most, own.samples);
      } else if (CONTAINERS.has(type)) walk(at + 8, end, track);
      else if (type === "hdlr" && at + 20 <= end) {
        track.video ||= moov.toString("latin1", at + 16, at + 20) === "vide";
      } else if ((type === "stsz" || type === "stz2") && at + 20 <= end) {
        track.samples = Math.max(track.samples, moov.readUInt32BE(at + 16));
      }
      at = end;
    }
  };
  walk(0, moov.length, { video: false, samples: 0 });
  return most;
}

/**
 * Refuses a file that says it holds more pictures than a film of ours can,
 * before a program makes room for them all. What does not read as boxes is
 * left to the program.
 */
async function checkDeclared(path: string): Promise<void> {
  const file = await open(path, "r");
  try {
    const head = Buffer.alloc(16);
    for (let at = 0, boxes = 0; boxes < 1000; boxes++) {
      const { bytesRead } = await file.read(head, 0, 16, at);
      if (bytesRead < 8) return;
      let size = head.readUInt32BE(0);
      const long = size === 1 && bytesRead === 16;
      if (long) size = Number(head.readBigUInt64BE(8));
      const start = long ? 16 : 8;
      if (head.toString("latin1", 4, 8) === "moov") {
        const length = size === 0 ? HEAD_MAX : size - start;
        if (length > HEAD_MAX) throw new FilmRefusedError("no_film");
        const moov = Buffer.alloc(Math.max(0, length));
        const read = await file.read(moov, 0, moov.length, at + start);
        if (declaredPictures(moov.subarray(0, read.bytesRead)) > PICTURES_MAX) {
          throw new FilmRefusedError("no_film");
        }
      }
      if (size < start) return;
      at += size;
    }
  } finally {
    await file.close();
  }
}

export interface FilmFacts {
  codec: FilmCodec;
  seconds: number;
  /** The same, not rounded. */
  duration: number;
  /** Sound in a form that plays everywhere is there. */
  sound: boolean;
}

/** What the file is, whatever its name and the sender say. Throws when it is no film for us. */
export async function inspectFilm(
  programs: MediaPrograms,
  path: string,
  maxSeconds: number = FILM_LIMITS.seconds,
): Promise<FilmFacts> {
  await checkDeclared(path);
  const found = await probe(programs, path);
  const video = found ? videoOf(found) : [];
  const duration = found?.format.duration;
  if (!found || video.length !== 1 || !duration || duration <= 0) {
    throw new FilmRefusedError("no_film");
  }
  const { codec_name: codec, width = 0, height = 0 } = video[0]!;
  if (codec !== "h264" && codec !== "hevc") throw new FilmRefusedError("codec");
  // 4K and a little more: larger is no phone's film, and dear to open.
  if (width < 16 || height < 16 || width * height > 4096 * 2304) {
    throw new FilmRefusedError("no_film");
  }
  // A phone stops at the longest time; the last picture comes a moment after.
  if (duration > maxSeconds + 5) throw new FilmRefusedError("too_long");
  return {
    codec,
    seconds: Math.min(maxSeconds, Math.max(1, Math.round(duration))),
    duration,
    sound: found.streams.some((s) => s.codec_type === "audio" && s.codec_name === "aac"),
  };
}

/** What a cleaned file may say about itself: how it is packed, and nothing else. */
const HARMLESS = new Set([
  ...["major_brand", "minor_version", "compatible_brands"],
  ...["handler_name", "vendor_id", "language"],
]);

/** Notes inside the picture's own stream, where a phone can write what it likes. */
const NOTES: Record<FilmCodec, string> = {
  h264: "filter_units=remove_types=6",
  hevc: "filter_units=remove_types=39|40",
};

/** SEI: prefix and suffix. */
const HEVC_NOTES = new Set([39, 40]);

/** A note of `size` bytes that says nothing (filler, H.265 D.2.4). */
function emptyNote(size: number): Buffer {
  // No length says exactly so many: one shorter, and a zero after its end.
  if ((size - 3) % 256 === 255) return Buffer.concat([emptyNote(size - 1), Buffer.alloc(1)]);
  const note = Buffer.alloc(size, 0xff);
  note[0] = 3;
  let at = 1;
  // The length, in steps of 255, then the filler and the stop bit.
  for (let left = size - 3; at < size - 1; left -= 256) {
    note[at++] = Math.min(left, 255);
    if (left < 255) break;
  }
  note[size - 1] = 0x80;
  return note;
}

/**
 * The same notes in HEVC's head (`hvcC`), which ffmpeg copies as it is: they
 * are written over in place, so that nothing else moves. Fails when the head
 * does not read as one.
 */
export function blankHevcNotes(head: Buffer): { at: number; bytes: Buffer }[] {
  const changes: { at: number; bytes: Buffer }[] = [];
  for (let box = head.indexOf("hvcC"); box >= 0; box = head.indexOf("hvcC", box + 4)) {
    const end = box - 4 + head.readUInt32BE(box - 4);
    let at = box + 4 + 22;
    for (let arrays = head.readUInt8(at++); arrays > 0; arrays--) {
      const type = head.readUInt8(at) & 0x3f;
      const units = head.readUInt16BE(at + 1);
      at += 3;
      for (let i = 0; i < units; i++) {
        const size = head.readUInt16BE(at);
        at += 2;
        if (at + size > end) throw new FilmRefusedError("not_clean");
        if (HEVC_NOTES.has(type) && size > 5) {
          changes.push({ at: at + 2, bytes: emptyNote(size - 2) });
        }
        at += size;
      }
    }
  }
  return changes;
}

/** The index is first (faststart): the head is what comes before the pictures. */
async function blankNotesInHead(path: string): Promise<void> {
  const file = await open(path, "r+");
  try {
    const boxes = Buffer.alloc(8);
    let end = 0;
    for (;;) {
      const { bytesRead } = await file.read(boxes, 0, 8, end);
      if (bytesRead < 8) throw new FilmRefusedError("not_clean");
      if (boxes.toString("latin1", 4, 8) === "mdat") break;
      end += Math.max(8, boxes.readUInt32BE(0));
      if (end > HEAD_MAX) throw new FilmRefusedError("not_clean");
    }
    const head = Buffer.alloc(end);
    await file.read(head, 0, end, 0);
    for (const { at, bytes } of blankHevcNotes(head)) await file.write(bytes, 0, bytes.length, at);
  } finally {
    await file.close();
  }
}

/**
 * Copies the picture (and the sound when `sound`) into a new file without
 * anything else, and looks at the result.
 */
export async function cleanFilm(
  programs: MediaPrograms,
  input: string,
  output: string,
  { codec, sound }: { codec: FilmCodec; sound: boolean },
): Promise<FilmSize> {
  const { code } = await run(
    programs,
    "ffmpeg",
    [
      ...["-nostdin", "-v", "quiet", "-y", "-threads", "1"],
      ...["-protocol_whitelist", "file", "-f", "mov", "-i", input],
      ...["-map", "0:v:0", ...(sound ? ["-map", "0:a:0"] : ["-an"]), "-sn", "-dn"],
      ...["-c", "copy", "-bsf:v", NOTES[codec]],
      ...["-map_metadata", "-1", "-map_metadata:s", "-1", "-map_chapters", "-1"],
      ...["-fflags", "+bitexact", "-flags:v", "+bitexact", "-flags:a", "+bitexact"],
      // HEVC under the name Apple's players know; the index first, so that it
      // starts to play before it is all fetched.
      ...(codec === "hevc" ? ["-tag:v", "hvc1"] : []),
      ...["-movflags", "+faststart", "-f", "mp4", output],
    ],
    { timeoutMs: 10 * 60_000, memory: MEMORY.copy },
  );
  if (code !== 0) throw new FilmRefusedError("no_film");
  if (codec === "hevc") await blankNotesInHead(output);
  return checkClean(programs, output, sound);
}

/** A film that is made smaller: its shorter side, pictures a second, and bits a second. */
const SHRUNK = { lines: 720, pictures: 30, bits: 2_600_000, soundBits: 96_000 };

/** How a film is made smaller: the most bits a second, and how many come at once. */
export interface FilmRate {
  bits: number;
  buffer: number;
}

/**
 * The rate at which a film of so many seconds is at most `bytes` large, with
 * its sound and what the file says about each picture. Of a short film less
 * may come at once: its first picture is a larger part of it.
 */
export function rateFor(bytes: number, seconds: number, sound: boolean): FilmRate {
  // Some room, since the encoder and the sound come close to their rates, not under them.
  const all = bytes * 8 * 0.94 - 40_000;
  const others = seconds * ((sound ? SHRUNK.soundBits : 0) + 10_000);
  const ahead = Math.min(2, seconds / 4);
  const bits = Math.max(50_000, Math.floor((all - others) / (seconds + ahead)));
  return { bits, buffer: Math.max(20_000, Math.floor(bits * ahead)) };
}

/**
 * Makes a cleaned film again as H.264, upright and with at most 720 lines
 * (counted across, whichever way up it is) and 30 pictures a second. The rate
 * is the most: one with little movement is far smaller.
 */
export async function shrinkFilm(
  programs: MediaPrograms,
  input: string,
  output: string,
  { sound, rate }: { sound: boolean; rate?: FilmRate },
): Promise<FilmSize> {
  const { lines, pictures, soundBits } = SHRUNK;
  const { bits, buffer } = rate ?? { bits: SHRUNK.bits, buffer: 2 * SHRUNK.bits };
  const made = `${output}.made`;
  const short = (side: string) => `2*trunc(min(${lines},${side})/2)`;
  const { code } = await run(
    programs,
    "ffmpeg",
    [
      ...["-nostdin", "-v", "quiet", "-y", "-threads", "1"],
      // Turned as the file says before it is scaled; the note about it goes.
      ...["-protocol_whitelist", "file", "-f", "mov", "-i", input],
      ...["-map", "0:v:0", "-sn", "-dn", ...(sound ? ["-map", "0:a:0"] : ["-an"])],
      ...(sound ? ["-c:a", "aac", "-b:a", String(soundBits), "-ac", "2"] : []),
      ...["-flags:a", "+bitexact"],
      ...["-vf", `scale=w='if(gt(iw,ih),-2,${short("iw")})':h='if(gt(iw,ih),${short("ih")},-2)'`],
      ...["-fpsmax", String(pictures), "-pix_fmt", "yuv420p", "-filter_threads", "1"],
      ...["-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-threads", "1"],
      ...["-maxrate", String(bits), "-bufsize", String(buffer)],
      ...["-map_metadata", "-1", "-map_chapters", "-1", "-f", "mp4", made],
    ],
    { timeoutMs: 40 * 60_000, memory: MEMORY.shrink },
  );
  if (code !== 0) throw new FilmRefusedError("no_film");
  // The encoder writes its own name and settings: taken away like a phone's notes.
  const size = await cleanFilm(programs, made, output, { codec: "h264", sound });
  await rm(made);
  return size;
}

/** Looks at what was made: one picture, the sound if it is to be there, and no words. */
async function checkClean(
  programs: MediaPrograms,
  output: string,
  sound: boolean,
): Promise<FilmSize> {
  const made = await probe(programs, output);
  const clean =
    made !== null &&
    made.chapters.length === 0 &&
    videoOf(made).length === 1 &&
    made.streams.length === (sound ? 2 : 1) &&
    (!sound || made.streams.some((s) => s.codec_type === "audio" && s.codec_name === "aac")) &&
    [made.format.tags, ...made.streams.map((s) => s.tags)].every((tags) =>
      Object.keys(tags).every((key) => HARMLESS.has(key.toLowerCase())),
    );
  if (!clean) throw new FilmRefusedError("not_clean");
  return shownSize(videoOf(made)[0]!);
}

/** A small picture from the film, for the list. */
export async function filmStill(
  programs: MediaPrograms,
  input: string,
  output: string,
  seconds: number,
): Promise<void> {
  const { code } = await run(
    programs,
    "ffmpeg",
    [
      ...["-nostdin", "-v", "quiet", "-y", "-threads", "1"],
      ...["-protocol_whitelist", "file", "-ss", seconds > 2 ? "1" : "0", "-i", input],
      ...["-map", "0:v:0", "-frames:v", "1", "-vf", "scale=w='min(640,iw)':h=-2"],
      ...["-map_metadata", "-1", "-fflags", "+bitexact", "-flags:v", "+bitexact"],
      ...["-q:v", "5", "-threads", "1", "-filter_threads", "1", "-f", "image2", output],
    ],
    { timeoutMs: 60_000, memory: MEMORY.still },
  );
  if (code !== 0) throw new FilmRefusedError("no_film");
}
