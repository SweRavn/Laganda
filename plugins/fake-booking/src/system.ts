// SPDX-License-Identifier: AGPL-3.0-only
// The fake booking system itself (P3.15 part D): somebody else's halls, in
// memory, with an HTTP interface as such systems have. The plugin
// (index.ts) only knows the interface. Tests serve it over HTTPS and make it
// slow, refusing, rate limiting, failing, losing answers and changing its
// mind; in development the API answers with it for the plugin's host.
//
// It is as talkative as a real one: what it sends holds names and titles,
// which the plugin must leave behind.

import { createHmac, randomBytes, randomUUID } from "node:crypto";

export interface FakeRequest {
  method: string;
  /** Path and query. */
  path: string;
  headers: Readonly<Record<string, string>>;
  body: string;
}
export interface FakeResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

/** What is to go wrong with the next requests. */
export type Fault =
  /** Answers with this status and does nothing. */
  | { status: number; retryAfter?: string }
  /** Answers after this long. */
  | { slowMs: number }
  /** Does what it is asked, and the answer never comes. */
  | { lost: true }
  /** Sends the caller somewhere else. */
  | { redirect: string };

/** The answer was lost on the way (the connection is cut). */
export class FakeAnswerLost extends Error {
  override readonly name = "FakeAnswerLost";
}

interface Entry {
  ref: string;
  spaces: string[];
  startsAt: string;
  endsAt: string;
  status: "waiting" | "confirmed" | "declined" | "cancelled";
  /** The customer's key of something asked for through the interface; null: somebody else's. */
  key: string | null;
  /** The connected club's own, however it was booked. */
  own: boolean;
  customer: string;
  title: string;
  askedAt: number;
  /** When it last changed, as a number that only grows. */
  seq: number;
}

/** Halls and their parts: two spaces collide when they share a part. */
export const FAKE_SPACES = [
  { ref: "hall", name: "Sporthallen, hela", parts: [1, 2] },
  { ref: "hall-1", name: "Sporthallen, bana 1", parts: [1] },
  { ref: "hall-2", name: "Sporthallen, bana 2", parts: [2] },
] as const;

const PAGE = 100;
const TOKEN_SECONDS = 3600;
const DAY_MS = 86_400_000;
const partsOf = (spaces: readonly string[]) =>
  FAKE_SPACES.filter((s) => spaces.includes(s.ref)).flatMap((s) => [...s.parts] as number[]);

export class FakeBookingSystem {
  /** What the plugin has sent, for tests of what leaves the installation. */
  readonly received: FakeRequest[] = [];
  private readonly entries = new Map<string, Entry>();
  private readonly byKey = new Map<string, string>();
  private readonly tokens = new Map<string, number>();
  private faults: { fault: Fault; left: number; path: RegExp }[] = [];
  private webhook: { url: string; secret: string } | null = null;
  private epoch = randomUUID().slice(0, 8);
  private seq = 0;
  private apiKey: string | null;
  private readonly now: () => Date;
  private readonly decideAfterMs: number | null;

  constructor(
    options: {
      /** The only key that is let in; null: any. */
      apiKey?: string | null;
      now?: () => Date;
      /** Answers what waits after this long; null: only `answer` does. */
      decideAfterMs?: number | null;
    } = {},
  ) {
    this.apiKey = options.apiKey ?? null;
    this.now = options.now ?? (() => new Date());
    this.decideAfterMs = options.decideAfterMs ?? null;
  }

  // --- What happens in the municipality's office ------------------------------------

  /** Somebody else has a time; what the club had there is taken from it. */
  take(space: string, startsAt: string, endsAt: string, over: { own?: boolean } = {}): string {
    for (const e of this.entries.values()) {
      if (
        e.key !== null &&
        e.status === "confirmed" &&
        this.collide(e, [space], startsAt, endsAt)
      ) {
        this.change(e, { status: "cancelled" });
      }
    }
    return this.add({
      spaces: [space],
      startsAt,
      endsAt,
      own: over.own ?? false,
      status: "confirmed",
    }).ref;
  }

  /** A time is free again. */
  release(ref: string): void {
    this.change(this.entries.get(ref)!, { status: "cancelled" });
  }

  move(ref: string, startsAt: string, endsAt: string): void {
    this.change(this.entries.get(ref)!, { startsAt, endsAt });
  }

  /** Answers a request by its key. */
  answer(key: string, status: "confirmed" | "declined" | "cancelled"): void {
    this.change(this.entries.get(this.byKey.get(key)!)!, { status });
  }

  /** Loses a booking without a word about it. */
  forget(key: string): void {
    this.entries.delete(this.byKey.get(key)!);
    this.byKey.delete(key);
  }

  /** What was asked for with a key. */
  booking(key: string): Readonly<Entry> | undefined {
    return this.entries.get(this.byKey.get(key) ?? "");
  }

  /** How many bookings the club has asked for, whatever became of them. */
  get asked(): number {
    return this.byKey.size;
  }

  /** Forgets every cursor, as after an upgrade. */
  restart(): void {
    this.epoch = randomUUID().slice(0, 8);
  }

  /** Another key from now on; those logged in are logged out. */
  changeKey(apiKey: string): void {
    this.apiKey = apiKey;
    this.tokens.clear();
  }

  logOutAll(): void {
    this.tokens.clear();
  }

  /** The next `times` requests to paths that match go wrong. */
  fail(fault: Fault, times = 1, path = /./): void {
    this.faults.push({ fault, left: times, path });
  }

  heal(): void {
    this.faults = [];
  }

  /** The webhook request that says that something has changed; null: nobody listens. */
  hook(
    at: Date = this.now(),
  ): { url: string; headers: Record<string, string>; body: string } | null {
    if (!this.webhook) return null;
    const body = JSON.stringify({ type: "booking.changed", customer: "Somebody Else" });
    return { url: this.webhook.url, body, headers: signedHeaders(this.webhook.secret, body, at) };
  }

  /** The school has the first court on weekdays, for the demo. */
  fillWithSchool(days: number): void {
    const today = Math.floor(this.now().getTime() / DAY_MS);
    for (let day = today; day < today + days; day += 1) {
      const date = new Date(day * DAY_MS);
      if (date.getUTCDay() === 0 || date.getUTCDay() === 6) continue;
      const iso = date.toISOString().slice(0, 10);
      this.add({
        spaces: ["hall-1"],
        startsAt: `${iso}T12:00:00Z`,
        endsAt: `${iso}T14:30:00Z`,
        own: false,
        status: "confirmed",
      });
    }
  }

  // --- The interface ------------------------------------------------------------------

  async handle(request: FakeRequest): Promise<FakeResponse> {
    this.received.push(request);
    const url = new URL(request.path, "https://fake.invalid");
    const next = this.faults.find((f) => f.left > 0 && f.path.test(url.pathname));
    if (next) next.left -= 1;
    const fault = next?.fault;
    if (fault && "status" in fault) {
      return answer(fault.status, { error: "no" }, fault.retryAfter);
    }
    if (fault && "redirect" in fault) {
      return { status: 302, headers: { location: fault.redirect }, body: "" };
    }
    if (fault && "slowMs" in fault) {
      await new Promise((resolve) => setTimeout(resolve, fault.slowMs));
    }
    const response = this.route(request, url);
    if (fault && "lost" in fault) throw new FakeAnswerLost();
    return response;
  }

  private route(request: FakeRequest, url: URL): FakeResponse {
    const { method } = request;
    const { pathname } = url;
    if (method === "POST" && pathname === "/v1/token") {
      const { apiKey } = JSON.parse(request.body) as { apiKey: string };
      if (this.apiKey !== null && apiKey !== this.apiKey) return answer(401, {});
      const token = randomBytes(24).toString("base64url");
      this.tokens.set(token, this.now().getTime() + TOKEN_SECONDS * 1000);
      return answer(200, { token, expiresIn: TOKEN_SECONDS });
    }
    const token = /^Bearer (.+)$/.exec(request.headers.authorization ?? "")?.[1] ?? "";
    if ((this.tokens.get(token) ?? 0) <= this.now().getTime()) return answer(401, {});
    this.decide();
    if (method === "GET" && pathname === "/v1/spaces") {
      return answer(200, {
        spaces: FAKE_SPACES.map(({ ref, name }) => ({ id: ref, name, caretaker: "Somebody Else" })),
      });
    }
    if (method === "GET" && pathname === "/v1/changes") return this.changes(url.searchParams);
    if (pathname === "/v1/webhook") {
      this.webhook =
        method === "PUT" ? (JSON.parse(request.body) as { url: string; secret: string }) : null;
      return answer(200, {});
    }
    const key = /^\/v1\/bookings\/([0-9a-f-]{36})$/.exec(pathname)?.[1];
    if (key && method === "PUT") {
      const known = this.booking(key);
      const entry = known ?? this.ask(key, JSON.parse(request.body) as AskedFor);
      return answer(known ? 200 : 201, { id: entry.ref, status: entry.status });
    }
    if (key && method === "DELETE") {
      const known = this.booking(key);
      if (!known) return answer(404, {});
      if (known.status !== "cancelled") this.change(known, { status: "cancelled" });
      return answer(200, { status: "cancelled" });
    }
    return answer(404, {});
  }

  private ask(key: string, asked: AskedFor): Entry {
    const entry = this.add({
      spaces: [asked.space],
      startsAt: asked.startsAt,
      endsAt: asked.endsAt,
      own: true,
      status: "waiting",
      key,
      customer: asked.customer ?? "",
    });
    this.byKey.set(key, entry.ref);
    return entry;
  }

  private changes(query: URLSearchParams): FakeResponse {
    const spaces = (query.get("spaces") ?? "").split(",");
    const from = Date.parse(query.get("from") ?? "");
    const to = Date.parse(query.get("to") ?? "");
    const wanted = (e: Entry) =>
      e.spaces.some((s) => spaces.includes(s)) &&
      Date.parse(e.endsAt) > from &&
      Date.parse(e.startsAt) < to;
    const all = [...this.entries.values()];
    // "f": listing everything, from the reference after the last one; "c": what has changed.
    const [kind, epoch, seq, after = ""] = (
      query.get("cursor") || `f.${this.epoch}.${this.seq}`
    ).split(".");
    if (epoch !== this.epoch) return answer(410, {});
    const listing = kind === "f";
    const rows = listing
      ? all
          .filter((e) => e.ref > after && wanted(e) && (e.key !== null || e.status === "confirmed"))
          .sort((a, b) => (a.ref < b.ref ? -1 : 1))
      : all
          .filter((e) => e.seq > Number(seq) && (wanted(e) || e.status === "cancelled"))
          .sort((a, b) => a.seq - b.seq);
    const page = rows.slice(0, PAGE);
    const more = rows.length > PAGE;
    const cursor = listing
      ? more
        ? `f.${epoch}.${seq}.${page.at(-1)!.ref}`
        : `c.${epoch}.${seq}`
      : `c.${epoch}.${more ? page.at(-1)!.seq : this.seq}`;
    return answer(200, {
      cursor,
      more,
      bookings: page.map(({ ref: id, askedAt: _asked, seq: _seq, ...e }) => ({
        ...e,
        spaces: e.spaces.filter((s) => spaces.includes(s)),
        id,
      })),
    });
  }

  private decide(): void {
    if (this.decideAfterMs === null) return;
    for (const e of [...this.entries.values()]) {
      if (e.status !== "waiting" || this.now().getTime() - e.askedAt < this.decideAfterMs) continue;
      const taken = [...this.entries.values()].some(
        (x) =>
          x !== e && x.status === "confirmed" && this.collide(x, e.spaces, e.startsAt, e.endsAt),
      );
      this.change(e, { status: taken ? "declined" : "confirmed" });
    }
  }

  private collide(e: Entry, spaces: readonly string[], startsAt: string, endsAt: string): boolean {
    const parts = partsOf(spaces);
    return (
      partsOf(e.spaces).some((p) => parts.includes(p)) &&
      Date.parse(e.startsAt) < Date.parse(endsAt) &&
      Date.parse(startsAt) < Date.parse(e.endsAt)
    );
  }

  private add(
    e: Pick<Entry, "spaces" | "startsAt" | "endsAt" | "own" | "status"> & {
      key?: string;
      customer?: string;
    },
  ): Entry {
    this.seq += 1;
    const entry: Entry = {
      customer: "Somebody Else",
      title: "Birthday of Somebody Else",
      ...e,
      key: e.key ?? null,
      ref: `B${String(this.seq).padStart(6, "0")}`,
      askedAt: this.now().getTime(),
      seq: this.seq,
    };
    this.entries.set(entry.ref, entry);
    return entry;
  }

  private change(entry: Readonly<Entry>, to: Partial<Entry>): void {
    this.seq += 1;
    Object.assign(entry, to, { seq: this.seq });
  }
}

interface AskedFor {
  space: string;
  startsAt: string;
  endsAt: string;
  customer?: string;
}

const answer = (status: number, body: unknown, retryAfter?: string): FakeResponse => ({
  status,
  headers: {
    "content-type": "application/json",
    ...(retryAfter === undefined ? {} : { "retry-after": retryAfter }),
  },
  body: JSON.stringify(body),
});

/** The headers of Standard Webhooks: an ID, the time in seconds and an HMAC over both and the body. */
export function signedHeaders(secret: string, body: string, at: Date): Record<string, string> {
  const id = `msg_${randomBytes(12).toString("hex")}`;
  const timestamp = String(Math.floor(at.getTime() / 1000));
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const signature = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64");
  return {
    "content-type": "application/json",
    "webhook-id": id,
    "webhook-timestamp": timestamp,
    "webhook-signature": `v1,${signature}`,
  };
}
