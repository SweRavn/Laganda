// SPDX-License-Identifier: AGPL-3.0-only
// Messages that are kept sealed: the conversation in a plan for somebody's
// development (P3.41 part B, ADR 0103; migration 0221). They are the chat's
// messages (every earlier text is kept, a message is hidden and never
// removed, and they can be reported), without anything that finds or repeats
// their words: no search, no names with "@", no excerpt in a list. The caller
// has decided who may do what; row-level security holds who reads them.
//
// What a message says, as whom it was written and the goal it points at are
// one sealed value, bound to the message's ID.

import type { Tx } from "@laganda/db";
import { CHAT_CLIENT_ID_MAX_SKEW_MS, uuidv7 } from "@laganda/shared";

import type { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DomainError } from "../../platform/domain/domain-error.ts";
import * as repo from "./chat.repository.ts";
import { uuidv7Time } from "./message-id.ts";

/** What is sealed. */
export interface SealedWords {
  text: string;
  /** Who the writer was to the plan. */
  as: string;
  goalId: string | null;
}
export interface OpenedMessage extends SealedWords {
  id: string;
  senderId: string;
  /** Null: shown. The text of a hidden one is still here: the caller leaves it out. */
  hidden: "sender" | "moderator" | null;
  earlier: { text: string; writtenAt: Date }[];
  createdAt: Date;
  editedAt: Date | null;
}

const aad = (messageId: string) => `chat_messages:${messageId}`;
const UNREAD_CAP = 99;

export class SealedMessages {
  private readonly encryption: FieldEncryption;

  constructor(encryption: FieldEncryption) {
    this.encryption = encryption;
  }

  private async seal(tx: Tx, clubId: string, id: string, words: SealedWords): Promise<string> {
    return this.encryption.encrypt(tx, clubId, JSON.stringify(words), aad(id));
  }

  private async open(tx: Tx, id: string, sealed: string): Promise<SealedWords> {
    return JSON.parse(await this.encryption.decrypt(tx, sealed, aad(id))) as SealedWords;
  }

  /** The words of a reported conversation, for an officer with a confirmed read. */
  async bodiesInTx(tx: Tx, rows: readonly repo.MessageRow[]): Promise<repo.MessageRow[]> {
    const opened: repo.MessageRow[] = [];
    for (const row of rows) {
      opened.push(
        row.sealed === null
          ? row
          : { ...row, body: (await this.open(tx, row.id, row.sealed)).text },
      );
    }
    return opened;
  }

  private async opened(tx: Tx, rows: readonly repo.MessageRow[]): Promise<OpenedMessage[]> {
    const changed = rows.filter((m) => m.editedAt && !m.hiddenAt).map((m) => m.id);
    const versions = await repo.sealedVersions(tx, changed);
    const messages: OpenedMessage[] = [];
    for (const m of rows) {
      if (m.sealed === null || m.senderPersonId === null) continue;
      const earlier: OpenedMessage["earlier"] = [];
      for (const v of versions.filter((x) => x.messageId === m.id)) {
        const { text } = await this.open(tx, m.id, v.sealed);
        earlier.push({ text, writtenAt: v.writtenAt });
      }
      messages.push({
        ...(await this.open(tx, m.id, m.sealed)),
        id: m.id,
        senderId: m.senderPersonId,
        hidden: m.hiddenAt ? (m.hiddenReason ?? "sender") : null,
        earlier,
        createdAt: m.createdAt,
        editedAt: m.editedAt,
      });
    }
    return messages;
  }

  /** Newest first, of what was written from `from` on (null: all of it). */
  async pageInTx(
    tx: Tx,
    chatId: string,
    page: { from: Date | null; cursor: string | null; limit: number },
  ): Promise<{ items: OpenedMessage[]; nextCursor: string | null }> {
    const rows = await repo.messagesFrom(tx, chatId, { ...page, limit: page.limit + 1 });
    const items = await this.opened(tx, rows.slice(0, page.limit));
    return { items, nextCursor: rows.length > page.limit ? items.at(-1)!.id : null };
  }

  /** What others have written since `after`, at most 99. */
  unreadInTx(
    tx: Tx,
    chatId: string,
    reader: { personId: string; after: string | null; from: Date | null },
  ): Promise<number> {
    return repo.unreadFrom(tx, chatId, { ...reader, cap: UNREAD_CAP });
  }

  /** One that can be answered for: in this chat, from `from` on. Hidden ones too. */
  async findInTx(
    tx: Tx,
    chatId: string | null,
    messageId: string,
    from: Date | null,
  ): Promise<repo.MessageRow> {
    const message = chatId ? await repo.findMessage(tx, messageId) : null;
    if (!message || message.chatId !== chatId || (from && message.createdAt < from)) {
      throw new DomainError("not_found");
    }
    return message;
  }

  /** The conversation itself, with its first message. */
  async createInTx(tx: Tx, clubId: string): Promise<string> {
    return (await repo.insertChat(tx, { clubId, kind: "development" }, [])).id;
  }

  /** Whether it was written now; the same `id` again from the same writer is the one there. */
  async writeInTx(
    tx: Tx,
    chat: { clubId: string; chatId: string; hasChildren: boolean },
    writerId: string,
    input: SealedWords & { id: string | undefined },
  ): Promise<{ id: string; created: boolean }> {
    const { id = uuidv7(), ...words } = input;
    const at = uuidv7Time(id);
    if (at === null || Math.abs(at - Date.now()) > CHAT_CLIENT_ID_MAX_SKEW_MS) {
      throw new DomainError("invalid_input");
    }
    await repo.setHasChildren(tx, chat.chatId, chat.hasChildren);
    const { message, created } = await repo.insertMessage(tx, {
      id,
      clubId: chat.clubId,
      chatId: chat.chatId,
      senderPersonId: writerId,
      kind: "text",
      body: "",
      sealed: await this.seal(tx, chat.clubId, id, words),
    });
    if (!created && (message?.senderPersonId !== writerId || message.chatId !== chat.chatId)) {
      throw new DomainError("chat_message_conflict");
    }
    return { id, created };
  }

  /** The writer's own. The earlier text is kept and shown (ADR 0047). */
  async changeInTx(
    tx: Tx,
    chatId: string | null,
    message: { id: string; from: Date | null; writerId: string; text: string },
  ): Promise<boolean> {
    const row = await this.ownInTx(tx, chatId, message);
    if (row.hiddenAt) throw new DomainError("chat_message_hidden");
    const words = await this.open(tx, row.id, row.sealed!);
    if (words.text === message.text) return false;
    const sealed = await this.seal(tx, row.clubId, row.id, { ...words, text: message.text });
    await repo.editMessage(tx, row, { sealed });
    return true;
  }

  /** Hidden from everybody; kept as the record, for as long as the rest. */
  async hideInTx(
    tx: Tx,
    chatId: string | null,
    message: { id: string; from: Date | null; writerId: string },
  ): Promise<boolean> {
    const row = await this.ownInTx(tx, chatId, message);
    if (row.hiddenAt) return false;
    await repo.hideMessage(tx, row.id, message.writerId, "sender");
    return true;
  }

  private async ownInTx(
    tx: Tx,
    chatId: string | null,
    message: { id: string; from: Date | null; writerId: string },
  ): Promise<repo.MessageRow> {
    const row = await this.findInTx(tx, chatId, message.id, message.from);
    if (row.senderPersonId !== message.writerId) throw new DomainError("not_allowed");
    return row;
  }

  /** These, in the order of their IDs. */
  async openInTx(tx: Tx, messageIds: readonly string[]): Promise<OpenedMessage[]> {
    const rows = await repo.findMessages(tx, messageIds);
    return this.opened(
      tx,
      rows.sort((a, b) => (a.id < b.id ? -1 : 1)),
    );
  }
}
