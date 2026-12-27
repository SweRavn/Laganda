// SPDX-License-Identifier: AGPL-3.0-only
// Personal data breaches (P3.31 part C, ADR 0091): the club's record, the 72
// hours to tell the authority, whom else to tell, and the two texts the club
// sends itself. Laganda sends nothing to the authority or to those affected.
// What is written is sealed and opened here only; the clock starts when the
// club got to know, which it can correct.

import { getCountryPack, isSupportedCountry } from "@laganda/country-packs";
import { audit, type Database, outbox, type TenantContext, type Tx } from "@laganda/db";
import {
  type BreachAuthority,
  BREACHES_OPEN_MAX,
  type BreachesQuery,
  type BreachLetter,
  breachMissing,
  type BreachTelling,
  privacyCaseReference,
  type RecordBreachInput,
  RecordBreachSchema,
  type TellBreachInput,
  TellBreachSchema,
  type UpdateBreachInput,
  UpdateBreachSchema,
  uuidv7,
} from "@laganda/shared";

import type { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, definedOnly, parseInput } from "../../platform/domain/run.ts";
import type { Club, ClubsService } from "../clubs/index.ts";
import { authorityLetter, peopleLetter } from "./breach-letters.ts";
import * as repo from "./privacy-breaches.repository.ts";
import { plainText } from "./privacy-cases.service.ts";

export type { BreachRow } from "./privacy-breaches.repository.ts";

const RESOURCE = "privacy_breach";
const HOUR_MS = 3_600_000;
/** The clocks of two devices differ a little: "now" from a phone is not the future. */
const CLOCK_SKEW_MS = 5 * 60_000;

/** What is sealed. */
export interface BreachDetails {
  what: string | null;
  consequences: string | null;
  measures: string | null;
  authorityReason: string | null;
  peopleReason: string | null;
}
const NOTHING: BreachDetails = {
  what: null,
  consequences: null,
  measures: null,
  authorityReason: null,
  peopleReason: null,
};
const detailsAad = (id: string) => `privacy_breaches.details:${id}`;

const packOf = (club: Pick<Club, "country">) =>
  getCountryPack(isSupportedCountry(club.country) ? club.country : "SE").dataProtection;

function authorityOf(club: Pick<Club, "country">): BreachAuthority {
  const { authority, answerMonths, breach } = packOf(club);
  return { ...authority, answerMonths, hours: breach.hours };
}

const dueAfter = (knownAt: Date, club: Pick<Club, "country">) =>
  new Date(knownAt.getTime() + packOf(club).breach.hours * HOUR_MS);

const clean = (text: string | null | undefined): string | null | undefined => {
  if (text === undefined || text === null) return text;
  return plainText(text) || null;
};

function past(value: string): Date {
  const time = new Date(value);
  if (time.getTime() > Date.now() + CLOCK_SKEW_MS) throw new DomainError("invalid_input");
  return time;
}

export class PrivacyBreachesService {
  private readonly db: Database;
  private readonly clubs: ClubsService;
  private readonly encryption: FieldEncryption;

  constructor(db: Database, deps: { clubs: ClubsService; encryption: FieldEncryption }) {
    this.db = db;
    this.clubs = deps.clubs;
    this.encryption = deps.encryption;
  }

  list(
    context: TenantContext,
    query: BreachesQuery,
  ): Promise<{ items: repo.BreachRow[]; nextCursor: string | null }> {
    return this.db.withTenant(context, async (tx) => {
      const rows = await repo.list(tx, context.clubId, { ...query, limit: query.limit + 1 });
      const items = rows.slice(0, query.limit);
      return { items, nextCursor: rows.length > query.limit ? items.at(-1)!.id : null };
    });
  }

  breach(
    context: TenantContext,
    id: string,
  ): Promise<{ row: repo.BreachRow; details: BreachDetails; authority: BreachAuthority }> {
    return this.db.withTenant(context, async (tx) => {
      const row = await repo.find(tx, context.clubId, id);
      if (!row) throw new DomainError("not_found");
      const club = await this.clubs.getClubInTx(tx, context.clubId);
      return { row, details: await this.open(tx, row), authority: authorityOf(club) };
    });
  }

  private async open(tx: Tx, row: repo.BreachRow): Promise<BreachDetails> {
    if (!row.detailsSealed) return NOTHING;
    const text = await this.encryption.decrypt(tx, row.detailsSealed, detailsAad(row.id));
    return { ...NOTHING, ...(JSON.parse(text) as Partial<BreachDetails>) };
  }

  private seal(tx: Tx, clubId: string, id: string, details: BreachDetails): Promise<string> {
    return this.encryption.encrypt(tx, clubId, JSON.stringify(details), detailsAad(id));
  }

  /** The least that starts the clock; the rest is filled in on the way. */
  async record(context: TenantContext, input: RecordBreachInput): Promise<string> {
    const data = parseInput(RecordBreachSchema, input);
    const what = plainText(data.what);
    if (what === "") throw new DomainError("invalid_input");
    const knownAt = past(data.knownAt);
    const by = actorPersonId(context);
    return this.db.withTenant(context, async (tx) => {
      const { clubId } = context;
      if ((await repo.countOpen(tx, clubId)) >= BREACHES_OPEN_MAX) {
        throw new DomainError("privacy_breaches_full");
      }
      const club = await this.clubs.getClubInTx(tx, clubId);
      const id = uuidv7();
      await repo.insert(tx, {
        ...{ id, clubId, knownAt, by },
        dueAt: dueAfter(knownAt, club),
        detailsSealed: await this.seal(tx, clubId, id, { ...NOTHING, what }),
      });
      await audit.record(tx, {
        action: "privacy_breach.recorded",
        resourceType: RESOURCE,
        resourceId: id,
      });
      await outbox.publish(tx, "privacy_breach.recorded", { clubId, breachId: id });
      return id;
    });
  }

  /** Reads a breach that is open, lets `change` change it, and writes it with what changed. */
  private async changeInTx(
    tx: Tx,
    clubId: string,
    id: string,
    action: "privacy_breach.changed" | "privacy_breach.told" | "privacy_breach.closed",
    change: (row: repo.BreachRow, details: BreachDetails, club: Club) => string[],
  ): Promise<void> {
    const row = await repo.find(tx, clubId, id, { lock: true });
    if (!row) throw new DomainError("not_found");
    if (row.state === "closed") throw new DomainError("privacy_breach_closed");
    const details = await this.open(tx, row);
    const before = JSON.stringify(details);
    const changedFields = change(row, details, await this.clubs.getClubInTx(tx, clubId));
    if (changedFields.length === 0) return;
    if (JSON.stringify(details) !== before) {
      row.detailsSealed = await this.seal(tx, clubId, id, details);
    }
    await repo.update(tx, row);
    await audit.record(tx, { action, resourceType: RESOURCE, resourceId: id, changedFields });
  }

  async update(context: TenantContext, id: string, input: UpdateBreachInput): Promise<void> {
    const data = definedOnly(parseInput(UpdateBreachSchema, input));
    await this.db.withTenant(context, (tx) =>
      this.changeInTx(tx, context.clubId, id, "privacy_breach.changed", (row, details, club) => {
        const { knownAt, happenedAt, what, consequences, measures, ...plain } = data;
        const next = {
          ...row,
          ...plain,
          ...(knownAt === undefined ? {} : { knownAt: past(knownAt) }),
          ...(happenedAt === undefined ? {} : { happenedAt: happenedAt && past(happenedAt) }),
        };
        if (knownAt !== undefined) next.dueAt = dueAfter(next.knownAt, club);
        const changed = (
          ["happenedAt", "knownAt", "dataKinds", "peopleCount", "risk"] as const
        ).filter((key) => JSON.stringify(next[key]) !== JSON.stringify(row[key]));
        Object.assign(row, next);
        const texts = definedOnly({
          what: clean(what),
          consequences: clean(consequences),
          measures: clean(measures),
        });
        const written = (Object.keys(texts) as (keyof typeof texts)[]).filter(
          (key) => texts[key] !== details[key],
        );
        Object.assign(details, texts);
        return [...changed, ...written];
      }),
    );
  }

  /**
   * What was done about the authority or the people. Choosing not to tell,
   * and telling the authority after the last hour, need the reason: the
   * club must be able to show it (GDPR art. 33(1) and 33(5)).
   */
  async tell(context: TenantContext, id: string, input: TellBreachInput): Promise<void> {
    const data = parseInput(TellBreachSchema, input);
    const reason = clean(data.reason) ?? null;
    await this.db.withTenant(context, (tx) =>
      this.changeInTx(tx, context.clubId, id, "privacy_breach.told", (row, details) => {
        const told = (status: BreachTelling) =>
          status === "told" ? (data.at ? past(data.at) : new Date()) : null;
        const time = told(data.status);
        const late = data.who === "authority" && time !== null && time > row.dueAt;
        if ((data.status === "not_needed" || late) && reason === null) {
          throw new DomainError("privacy_breach_reason_needed");
        }
        if (data.who === "authority") {
          row.authority = data.status;
          row.authorityAt = time;
          details.authorityReason = reason;
        } else {
          row.people = data.status;
          row.peopleAt = time;
          details.peopleReason = reason;
        }
        return [data.who];
      }),
    );
  }

  async close(context: TenantContext, id: string): Promise<void> {
    await this.db.withTenant(context, (tx) =>
      this.changeInTx(tx, context.clubId, id, "privacy_breach.closed", (row) => {
        if (breachMissing(row).length > 0) throw new DomainError("privacy_breach_not_finished");
        row.state = "closed";
        row.closedAt = new Date();
        return ["state"];
      }),
    );
  }

  /** More came to light: it is open again, with the same clock. */
  async reopen(context: TenantContext, id: string): Promise<void> {
    await this.db.withTenant(context, async (tx) => {
      const row = await repo.find(tx, context.clubId, id, { lock: true });
      if (!row) throw new DomainError("not_found");
      if (row.state === "open") return;
      await repo.update(tx, { ...row, state: "open", closedAt: null });
      await audit.record(tx, {
        action: "privacy_breach.reopened",
        resourceType: RESOURCE,
        resourceId: id,
        changedFields: ["state"],
      });
    });
  }

  /** The text for the authority, or for those affected, in the authority's language. Logged. */
  letter(
    context: TenantContext,
    id: string,
    letter: BreachLetter,
  ): Promise<{ fileName: string; text: string }> {
    return this.db.withTenant(context, async (tx) => {
      const row = await repo.find(tx, context.clubId, id);
      if (!row) throw new DomainError("not_found");
      const club = await this.clubs.getClubInTx(tx, context.clubId);
      const details = await this.open(tx, row);
      const { authority, breach } = packOf(club);
      const reference = privacyCaseReference(id);
      const facts = { row, details, club, reference, authority, rules: breach };
      await audit.record(tx, {
        action: "privacy_breach.letter_made",
        resourceType: RESOURCE,
        resourceId: id,
      });
      return {
        fileName: `${letter}-${reference}.txt`,
        text: letter === "authority" ? authorityLetter(facts) : peopleLetter(facts),
      };
    });
  }
}
