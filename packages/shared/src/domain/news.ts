// SPDX-License-Identifier: AGPL-3.0-only
// What is new in the product (P3.49, ADR 0112): short texts that come with a
// version, chosen by the server for each reader. The account keeps the number
// of the last one seen; nothing is ever sent to anybody.
import { z } from "../zod.ts";

/** How many GET /news answers with: the newest that concern the reader. */
export const NEWS_SHOWN = 10;

export const NewsItemSchema = z
  .object({
    /** Only grows; what POST /me/news/seen takes. */
    number: z.int().positive(),
    /** The day it came. */
    date: z.iso.date(),
    title: z.string(),
    /** Plain text, in the reader's language. */
    text: z.string(),
    /** The help page, and the section of it, that tells more; null: none. */
    help: z.object({ page: z.string(), section: z.string().nullable() }).nullable(),
    /** The reader has not seen it, and it came after their account. */
    new: z.boolean(),
  })
  .openapi("NewsItem");
export type NewsItem = z.infer<typeof NewsItemSchema>;

export const NewsListSchema = z
  .object({
    /** The newest first. */
    items: z.array(NewsItemSchema),
    /** The language the texts are in. */
    locale: z.string(),
  })
  .openapi("NewsList");
export type NewsList = z.infer<typeof NewsListSchema>;

export const NewsSeenSchema = z
  .object({
    /** The highest number the reader has been shown; a lower one than before changes nothing. */
    upTo: z.int().positive().max(1_000_000),
  })
  .openapi("NewsSeen");
export type NewsSeenInput = z.infer<typeof NewsSeenSchema>;
