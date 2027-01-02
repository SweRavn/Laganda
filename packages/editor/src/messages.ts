// SPDX-License-Identifier: AGPL-3.0-only
// What the app and its page with the editor say to each other (P3.28 part D,
// ADR 0088). Whoever receives a message checks it here; one that is not
// exactly as written below is dropped. Nothing else reaches the page: no
// token, no club, no person, no address. Zod without what the API's
// descriptions need, since the page carries it.
import { safeHref } from "@laganda/shared/markdown";
import * as z from "zod/mini";

import { TOOLS } from "./tools.ts";

export type { Tool } from "./tools.ts";

/** More than any of our texts can hold; the field's own limit is less. */
const TEXT = z.string().check(z.maxLength(200_000));
const LINK_TEXT = z.string().check(z.maxLength(200_000));
const LABEL = z.string().check(z.maxLength(200));
const ALT = z.string().check(z.maxLength(1000));
const PICTURE_ID = z.string().check(z.regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/));
const COLOUR = z.string().check(z.regex(/^#[0-9a-f]{6}$/i));

/** How large a picture's address may be: the app makes them small first. */
export const IMAGE_MAX = 400_000;
/** A picture as the app hands it in: never an address to fetch. */
const IMAGE = z
  .string()
  .check(
    z.maxLength(IMAGE_MAX),
    z.regex(/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/),
  );

const LookSchema = z.strictObject({
  dark: z.boolean(),
  /** In CSS pixels, with the phone's own size of texts in it. */
  size: z.number().check(z.gte(8), z.lte(80)),
  fg: COLOUR,
  bg: COLOUR,
  muted: COLOUR,
  border: COLOUR,
  accent: COLOUR,
  accentSoft: COLOUR,
});
export type PageLook = z.infer<typeof LookSchema>;

const ImagesSchema = z
  .array(z.strictObject({ id: PICTURE_ID, alt: ALT, src: z.nullable(IMAGE) }))
  .check(z.maxLength(50));
export type PageImages = z.infer<typeof ImagesSchema>;

const ASKED = ["link", "picture"] as const;

/** From the app to the page. */
export const AppMessageSchema = z.discriminatedUnion("type", [
  /** The answer to `ready`: the field, and how it looks. */
  z.strictObject({
    type: z.literal("start"),
    text: TEXT,
    maxLength: z.int().check(z.positive()),
    headings: z.boolean(),
    pictures: z.boolean(),
    /** For hyphens and the keyboard's spelling. */
    locale: z.string().check(z.regex(/^[a-z]{2}(?:-[A-Z]{2})?$/)),
    /** What the field is called, for who hears it. */
    label: LABEL,
    /** Beside the pictures without a description. */
    noAlt: LABEL,
    /** It was pressed to be written in. */
    focus: z.boolean(),
    look: LookSchema,
    images: ImagesSchema,
  }),
  /** Something else has written in the field. */
  z.strictObject({ type: z.literal("text"), text: TEXT }),
  z.strictObject({ type: z.literal("look"), look: LookSchema }),
  z.strictObject({ type: z.literal("images"), images: ImagesSchema }),
  z.strictObject({ type: z.literal("run"), tool: z.enum(TOOLS) }),
  /** A question about a link or a picture is opened: what is there now? */
  z.strictObject({ type: z.literal("ask"), what: z.enum(ASKED) }),
  /** The answers; `close` is the one that changes nothing. */
  z.strictObject({
    type: z.literal("link"),
    href: z.nullable(
      z.string().check(
        z.maxLength(2000),
        z.refine((href) => safeHref(href) === href),
      ),
    ),
    text: LINK_TEXT,
  }),
  z.strictObject({
    type: z.literal("picture"),
    picture: z.nullable(z.strictObject({ id: PICTURE_ID, alt: ALT })),
  }),
  z.strictObject({ type: z.literal("close") }),
]);
export type AppMessage = z.infer<typeof AppMessageSchema>;

const PRESSED = z.optional(z.boolean());
const tools = Object.fromEntries(TOOLS.map((tool) => [tool, PRESSED])) as Record<
  (typeof TOOLS)[number],
  typeof PRESSED
>;

/** From the page to the app. */
export const PageMessageSchema = z.discriminatedUnion("type", [
  /** The page can be spoken to. */
  z.strictObject({ type: z.literal("ready") }),
  /** The editor is there and can be written in. */
  z.strictObject({ type: z.literal("started") }),
  /** It could not be made: the plain field is needed. */
  z.strictObject({ type: z.literal("failed") }),
  /** The whole text, at every change. */
  z.strictObject({ type: z.literal("text"), text: TEXT }),
  z.strictObject({ type: z.literal("tooLong") }),
  z.strictObject({ type: z.literal("focus") }),
  z.strictObject({
    type: z.literal("status"),
    pressed: z.strictObject({ ...tools, link: PRESSED, picture: PRESSED }),
    disabled: z.strictObject({ ...tools, link: PRESSED }),
  }),
  /** How high the text is, in CSS pixels. */
  z.strictObject({ type: z.literal("height"), height: z.number().check(z.gte(0), z.lte(1e6)) }),
  z.strictObject({
    type: z.literal("link"),
    /** Null: there can be none where the cursor is. */
    link: z.nullable(
      z.strictObject({ href: z.string().check(z.maxLength(2000)), text: LINK_TEXT }),
    ),
  }),
  z.strictObject({
    type: z.literal("picture"),
    /** The one that is chosen. */
    chosen: z.nullable(z.strictObject({ id: PICTURE_ID, alt: ALT })),
  }),
]);
export type PageMessage = z.infer<typeof PageMessageSchema>;

/** The message in what was received; null for anything else, which is dropped. */
export function readMessage<T>(
  schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } },
  received: unknown,
): T | null {
  if (typeof received !== "string") return null;
  let value: unknown;
  try {
    value = JSON.parse(received);
  } catch {
    return null;
  }
  const read = schema.safeParse(value);
  return read.success ? read.data : null;
}
