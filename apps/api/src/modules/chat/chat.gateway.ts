// SPDX-License-Identifier: AGPL-3.0-only
// The real-time connection (P2.1, ADR 0016): a WebSocket at
// /api/v1/realtime?ticket=… (a single-use ticket from POST
// /realtime/tickets). It relays the events of the person's chats and of the
// person themselves (their chats changed, their permissions changed) from
// the Valkey bus, and typing signals between members. Events carry IDs
// only: clients fetch content through the API, where the policies and the
// presenter apply. Message texts never pass through here.
// The chat of a forum (P3.42 part C2) is listened to while the client has it on
// the screen: it says which, one at a time, and the forum module says who reads
// it, then and before every event. So a connection costs no more to open, and
// somebody who has left the forum hears nothing more from it.

import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";

import {
  REALTIME_PATH,
  realtimeChatChannel,
  RealtimeClientEventSchema,
  realtimeForumChatChannel,
  realtimePersonChannel,
  type RealtimeServerEvent,
} from "@laganda/shared";
import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import { type WebSocket, WebSocketServer } from "ws";

import { API_CONFIG, type ApiConfig } from "../../config.ts";
import { ForumChatService } from "../forum/index.ts";
import { RealtimeBus, RealtimeTickets } from "../realtime/index.ts";
import { ChatService } from "./chat.service.ts";

/** Seconds between pings; a connection that misses one is closed. */
const HEARTBEAT_MS = 30_000;
/** Typing signals per chat and connection. */
const TYPING_INTERVAL_MS = 2_000;
/** Forum chats that a connection opens in a minute: each asks the database once. */
const FORUM_CHATS_PER_MINUTE = 30;
/** Client frames are small JSON objects. */
const MAX_PAYLOAD = 1024;
/** Why a connection is refused (close codes 4000–4999 are the application's). */
type RefusalCode = 4401 | 4403 | 4429;
const REFUSALS: Record<RefusalCode, string> = {
  4401: "ticket",
  4403: "origin",
  4429: "too_many",
};

interface Connection {
  socket: WebSocket;
  personId: string;
  /** Chats the person is an active member of, with their clubs. */
  chats: Map<string, string>;
  alive: boolean;
  typedAt: Map<string, number>;
  /** The forum whose chat is on the screen. */
  forumId: string | null;
  /** When forum chats were opened, the last minute. */
  forumsOpened: number[];
}

@Injectable()
export class ChatGateway implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly adapterHost: HttpAdapterHost;
  private readonly bus: RealtimeBus;
  private readonly tickets: RealtimeTickets;
  private readonly chats: ChatService;
  private readonly forumChats: ForumChatService;
  private readonly maxPerPerson: number;
  private readonly origins: readonly string[];
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD });
  /** Connections by channel they listen to. */
  private readonly byChannel = new Map<string, Set<Connection>>();
  private readonly byPerson = new Map<string, Set<Connection>>();
  private heartbeat: NodeJS.Timeout | null = null;
  private server: Server | null = null;
  private readonly onUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    void this.upgrade(request, socket, head);
  };

  constructor(
    adapterHost: HttpAdapterHost,
    bus: RealtimeBus,
    tickets: RealtimeTickets,
    chats: ChatService,
    forumChats: ForumChatService,
    @Inject(API_CONFIG) config: ApiConfig,
  ) {
    this.adapterHost = adapterHost;
    this.bus = bus;
    this.tickets = tickets;
    this.chats = chats;
    this.forumChats = forumChats;
    this.maxPerPerson = config.REALTIME_MAX_CONNECTIONS_PER_PERSON;
    this.origins = config.CORS_ORIGINS;
  }

  onApplicationBootstrap(): void {
    const server = this.adapterHost.httpAdapter?.getHttpServer() as Server | undefined;
    if (!server) return;
    this.server = server;
    server.on("upgrade", this.onUpgrade);
    this.bus.listen((channel, event) => this.relay(channel, event));
    this.heartbeat = setInterval(() => this.beat(), HEARTBEAT_MS);
    this.heartbeat.unref();
  }

  onApplicationShutdown(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.server?.off("upgrade", this.onUpgrade);
    for (const client of this.wss.clients) client.close(1001, "shutdown");
    this.wss.close();
  }

  /** Connections open on this instance (metrics and tests). */
  get connectionCount(): number {
    return this.wss.clients.size;
  }

  /**
   * Refuses a connection so the client can tell why (P2.7c): a refused
   * handshake reaches browsers only as close code 1006, the same as a proxy
   * that never forwarded it. So the handshake completes and the connection
   * closes at once with an application code: 4401 no valid ticket, 4403 an
   * origin that is not the web app's, 4429 too many connections.
   */
  private refuse(request: IncomingMessage, socket: Duplex, head: Buffer, code: RefusalCode): void {
    this.wss.handleUpgrade(request, socket, head, (ws) => ws.close(code, REFUSALS[code]));
  }

  private async upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname !== REALTIME_PATH) {
      socket.destroy();
      return;
    }
    // Browsers send their origin: only the web app's (mobile apps send none).
    const origin = request.headers.origin;
    if (origin && !this.origins.includes(origin)) {
      this.refuse(request, socket, head, 4403);
      return;
    }
    const holder = await this.tickets.consume(url.searchParams.get("ticket") ?? "");
    if (!holder) {
      this.refuse(request, socket, head, 4401);
      return;
    }
    if ((this.byPerson.get(holder.personId)?.size ?? 0) >= this.maxPerPerson) {
      this.refuse(request, socket, head, 4429);
      return;
    }
    this.wss.handleUpgrade(request, socket, head, (ws) => {
      void this.open(ws, holder.personId);
    });
  }

  private async open(socket: WebSocket, personId: string): Promise<void> {
    const connection: Connection = {
      socket,
      personId,
      chats: new Map(),
      alive: true,
      typedAt: new Map(),
      forumId: null,
      forumsOpened: [],
    };
    const people = this.byPerson.get(personId) ?? new Set<Connection>();
    people.add(connection);
    this.byPerson.set(personId, people);
    socket.on("pong", () => {
      connection.alive = true;
    });
    socket.on("message", (data: Buffer) => this.receive(connection, data.toString("utf8")));
    socket.on("close", () => void this.close(connection));
    socket.on("error", () => socket.terminate());
    await this.listenTo(connection, [realtimePersonChannel(personId)]);
    await this.refreshChats(connection);
    this.send(connection, { type: "ready", personId });
  }

  private async close(connection: Connection): Promise<void> {
    const channels = [
      realtimePersonChannel(connection.personId),
      ...[...connection.chats.keys()].map(realtimeChatChannel),
      ...(connection.forumId ? [realtimeForumChatChannel(connection.forumId)] : []),
    ];
    connection.forumId = null;
    for (const channel of channels) this.byChannel.get(channel)?.delete(connection);
    this.byPerson.get(connection.personId)?.delete(connection);
    if (this.byPerson.get(connection.personId)?.size === 0) {
      this.byPerson.delete(connection.personId);
    }
    connection.chats.clear();
    await this.bus.unsubscribe(channels);
  }

  private async listenTo(connection: Connection, channels: readonly string[]): Promise<void> {
    for (const channel of channels) {
      const set = this.byChannel.get(channel) ?? new Set<Connection>();
      set.add(connection);
      this.byChannel.set(channel, set);
    }
    await this.bus.subscribe(channels);
  }

  /** The person's active chats now: listens to new ones, stops listening to old ones. */
  private async refreshChats(connection: Connection): Promise<void> {
    const rows = await this.chats.chatIdsOfPerson(connection.personId);
    if (connection.socket.readyState !== connection.socket.OPEN) return;
    const now = new Map(rows.filter((r) => r.status === "active").map((r) => [r.chatId, r.clubId]));
    const added = [...now.keys()].filter((id) => !connection.chats.has(id));
    const removed = [...connection.chats.keys()].filter((id) => !now.has(id));
    for (const id of removed) {
      connection.chats.delete(id);
      this.byChannel.get(realtimeChatChannel(id))?.delete(connection);
    }
    for (const [id, clubId] of now) connection.chats.set(id, clubId);
    await this.bus.unsubscribe(removed.map(realtimeChatChannel));
    await this.listenTo(connection, added.map(realtimeChatChannel));
  }

  private relay(channel: string, event: RealtimeServerEvent): void {
    const connections = this.byChannel.get(channel);
    if (!connections) return;
    if ("forumId" in event) {
      void this.relayToForum(channel, event).catch(() => undefined);
      return;
    }
    for (const connection of [...connections]) {
      // Typing is not echoed to the typist.
      if (event.type === "typing" && event.personId === connection.personId) continue;
      if (event.type === "chats.changed") void this.refreshChats(connection);
      this.send(connection, event);
    }
  }

  // --- A forum's chat -------------------------------------------------------------------------

  private async openForumChat(connection: Connection, forumId: string): Promise<void> {
    const now = Date.now();
    connection.forumsOpened = connection.forumsOpened.filter((at) => now - at < 60_000);
    if (connection.forumsOpened.length >= FORUM_CHATS_PER_MINUTE) return;
    connection.forumsOpened.push(now);
    if (connection.forumId !== forumId) await this.leaveForumChat(connection);
    // Closed meanwhile: nothing would take the channel away again.
    if (connection.socket.readyState !== connection.socket.OPEN) return;
    // Listened to first, so that nothing is lost while the question is asked;
    // every event asks it again.
    if (connection.forumId === null) {
      connection.forumId = forumId;
      await this.listenTo(connection, [realtimeForumChatChannel(forumId)]);
    }
    const readers = await this.forumChats.readers(forumId, [connection.personId]);
    if (connection.forumId !== forumId) return;
    if (readers.has(connection.personId)) {
      this.send(connection, { type: "forum_chat.opened", forumId });
    } else await this.closeForumChat(connection, forumId);
  }

  private async leaveForumChat(connection: Connection): Promise<void> {
    const { forumId } = connection;
    if (forumId === null) return;
    connection.forumId = null;
    const channel = realtimeForumChatChannel(forumId);
    this.byChannel.get(channel)?.delete(connection);
    await this.bus.unsubscribe([channel]);
  }

  private async closeForumChat(connection: Connection, forumId: string): Promise<void> {
    if (connection.forumId !== forumId) return;
    this.send(connection, { type: "forum_chat.closed", forumId });
    await this.leaveForumChat(connection);
  }

  /** To those who read the chat now: one question for all who listen here (G8). */
  private async relayToForum(
    channel: string,
    event: Extract<RealtimeServerEvent, { forumId: string }>,
  ): Promise<void> {
    const { forumId } = event;
    const listening = [...(this.byChannel.get(channel) ?? [])];
    const readers = await this.forumChats.readers(forumId, [
      ...new Set(listening.map((c) => c.personId)),
    ]);
    for (const connection of listening) {
      if (connection.forumId !== forumId) continue;
      if (readers.has(connection.personId)) this.send(connection, event);
      else await this.closeForumChat(connection, forumId);
    }
  }

  private receive(connection: Connection, data: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      return;
    }
    const result = RealtimeClientEventSchema.safeParse(parsed);
    if (!result.success) return;
    const event = result.data;
    if (event.type === "ping") {
      this.send(connection, { type: "pong" });
      return;
    }
    if (event.type === "forum_chat.open") {
      void this.openForumChat(connection, event.forumId).catch(() => undefined);
      return;
    }
    if (event.type === "forum_chat.close") {
      void this.leaveForumChat(connection).catch(() => undefined);
      return;
    }
    // Typing: only in chats the person is an active member of, at most every two seconds.
    const clubId = connection.chats.get(event.chatId);
    if (!clubId) return;
    const now = Date.now();
    if (now - (connection.typedAt.get(event.chatId) ?? 0) < TYPING_INTERVAL_MS) return;
    connection.typedAt.set(event.chatId, now);
    void this.bus.publish(realtimeChatChannel(event.chatId), {
      type: "typing",
      clubId,
      chatId: event.chatId,
      personId: connection.personId,
    });
  }

  private send(connection: Connection, event: RealtimeServerEvent): void {
    if (connection.socket.readyState === connection.socket.OPEN) {
      connection.socket.send(JSON.stringify(event));
    }
  }

  private beat(): void {
    for (const people of this.byPerson.values()) {
      for (const connection of people) {
        if (!connection.alive) {
          connection.socket.terminate();
          continue;
        }
        connection.alive = false;
        connection.socket.ping();
      }
    }
  }
}
