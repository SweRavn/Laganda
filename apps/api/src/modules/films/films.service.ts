// SPDX-License-Identifier: AGPL-3.0-only
// Films for the team's own learning (P4.1 part A, ADR 0090 decisions 11 to 19):
// what may be filmed, sending a film in parts straight to the storage, and
// watching it for as long as one is in its audience.
// - Nothing here reads or passes on a film: the storage is reached with signed
//   addresses, and none of them is ever logged.
// - Whether a film is shown is worked out each time from the activity's facts
//   (packages/shared, film.ts): a new no hides it with the next question.
// - An objection and a protected identity are one answer, `refuses`, in every
//   row this service gets. It cannot tell them apart, and says so to nobody.

import { createHash, randomBytes } from "node:crypto";

import { getCountryPack, isSupportedCountry } from "@laganda/country-packs";
import { audit, type Database, outbox, type TenantContext, type Tx } from "@laganda/db";
import { isSwitchedOn, type Switch } from "@laganda/server-kit/features";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import {
  type AnswerPublicFilmAgreementInput,
  AnswerPublicFilmAgreementSchema,
  appliedFilmSettings,
  type AskFilmAgreementInput,
  AskFilmAgreementSchema,
  type CreateFilmInput,
  type CreateFilmRemovalInput,
  CreateFilmRemovalSchema,
  type CreateFilmResult,
  CreateFilmSchema,
  type EntitlementFeature,
  type EntitlementLimit,
  FILM_AGREEMENT_DAYS,
  FILM_LEARNING_AGE,
  FILM_LIMITS,
  FILM_UPLOAD_SECONDS,
  FILM_WATCH_SECONDS,
  type FilmCheckLine,
  filmCheckOf,
  type FilmFactsRow,
  filmObjectKey,
  filmParts,
  type FilmRequestKind,
  type FilmRequestOutcome,
  type FilmStanding,
  filmStanding,
  filmStillKey,
  filmUploadKey,
  filmWaitsFor,
  type FilmWatch,
  filmWindowOpen,
  isFilmHidden,
  type KeepFilmInput,
  type KeepFilmLongerInput,
  KeepFilmLongerSchema,
  KeepFilmSchema,
  localDate,
  type ReportFilmInput,
  ReportFilmSchema,
  type UpdateClubFilmSettingsInput,
  UpdateClubFilmSettingsSchema,
  type UpdateGroupFilmSettingsInput,
  UpdateGroupFilmSettingsSchema,
  uuidv7,
  type WithoutAssessment,
  yearsOld,
} from "@laganda/shared";

import type { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, type Context, definedOnly, parseInput } from "../../platform/domain/run.ts";
import * as repo from "./films.repository.ts";

export type {
  AgreementRow,
  KeyRow,
  ObjectionRow,
  OpponentRow,
  QuestionRow,
} from "./films.repository.ts";

/** Who the caller is at the activity, from the policies (never from the client). */
export interface FilmCaller {
  personId: string;
  leads: boolean;
  tookPart: boolean;
  mayFilm: boolean;
  /** Handles safeguarding and looks at a reported film. */
  officer: boolean;
}
/** The activity as the policies loaded it. */
export interface FilmingContext {
  clubId: string;
  activityId: string;
  facts: FilmFactsRow;
  standing: FilmStanding;
  learningAge: number;
}

export interface FilmView {
  row: repo.FilmRow;
  mine: boolean;
  state: "uploading" | "processing" | "ready" | "hidden" | "refused";
  stillUrl: string | null;
  canWatch: boolean;
  canTakeDown: boolean;
  look: FilmLookView | null;
}
/** For leaders, while it is hidden: what it waits for. */
export interface FilmLookView {
  refusing: string[];
  underAge: number;
  opponent: boolean;
  reason: boolean;
  removalAsked: boolean;
  seen: string;
}
/** An answer as the asking club's leaders may read it. */
export interface AgreementView {
  row: repo.AgreementRow;
  answeredBy: { name: string; role: string } | null;
}
export interface FilmListView {
  on: boolean;
  canFilm: boolean | null;
  windowOpen: boolean;
  keepDays: number;
  check: { missing: FilmCheckLine[]; refusing: string[] } | null;
  agreement: AgreementView | null;
  films: FilmView[];
}

export interface FilmsDeps {
  /** FEATURE_FILM, and a storage to keep films in. */
  enabled: Switch;
  /** The films' own bucket. */
  storage: ObjectStorage | null;
  entitlements: {
    has(clubId: string, feature: EntitlementFeature): Promise<boolean>;
    limit(clubId: string, key: EntitlementLimit): Promise<number | null>;
  };
  assessments: {
    turnOnInTx(
      tx: Tx,
      context: TenantContext,
      fn: "film_learning",
      without: WithoutAssessment | undefined,
    ): Promise<void>;
  };
  encryption: FieldEncryption;
  webUrl: string;
  now?: () => Date;
}

const HOUR = 3600;
const hashKey = (key: string) => createHash("sha256").update(key).digest("hex");
const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const learningAgeOf = (country: string) =>
  isSupportedCountry(country) ? getCountryPack(country).film.learningAge : FILM_LEARNING_AGE;
const aadOf = (requestId: string, field: "about" | "contact") =>
  `film_removal_requests:${requestId}:${field}`;
const agreementAad = (agreementId: string, field: "name" | "role") =>
  `film_agreements:${agreementId}:${field}`;

/** Taken down, or past its last day: nobody sees it, whether or not its files are deleted yet. */
const isFilmGone = (film: repo.FilmRow, facts: Pick<FilmFactsRow, "today">) =>
  film.state === "taken_down" || film.keepUntil < facts.today;

export class FilmsService {
  private readonly db: Database;
  private readonly deps: FilmsDeps;

  constructor(db: Database, deps: FilmsDeps) {
    this.db = db;
    this.deps = deps;
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  /** Off for the whole service: nothing about film exists. */
  requireService(): void {
    if (!isSwitchedOn(this.deps.enabled) || !this.deps.storage) throw new DomainError("not_found");
  }
  private get storage(): ObjectStorage {
    this.requireService();
    return this.deps.storage!;
  }

  // --- The club's settings ----------------------------------------------------------------

  async clubSettings(
    context: TenantContext,
  ): Promise<repo.ClubRow & { hours: { used: number; limit: number | null }; infoUrl: string }> {
    this.requireService();
    const row = await this.db.withTenant(context, (tx) => repo.clubSettings(tx, context.clubId));
    if (!row) throw new DomainError("not_found");
    return {
      ...row,
      hours: {
        used: Math.round((row.seconds / HOUR) * 10) / 10,
        limit: await this.deps.entitlements.limit(context.clubId, "streaming_hours"),
      },
      infoUrl: `${this.deps.webUrl}/filming/${encodeURIComponent(row.slug)}`,
    };
  }

  async updateClubSettings(
    context: TenantContext,
    input: UpdateClubFilmSettingsInput,
  ): Promise<void> {
    this.requireService();
    const { withoutAssessment, ...data } = parseInput(UpdateClubFilmSettingsSchema, input);
    await this.db.withTenant(context, async (tx) => {
      const { clubId } = context;
      const before = (await repo.clubSettings(tx, clubId))?.settings;
      if (!before) throw new DomainError("not_found");
      const after = { ...before, ...definedOnly(data) };
      const changed = (["learningOn", "whoMayFilm", "keepDays"] as const).filter(
        (key) => (before[key] ?? (key === "learningOn" ? false : null)) !== after[key],
      );
      if (changed.length === 0) return;
      if (after.learningOn === true && before.learningOn !== true) {
        await this.deps.assessments.turnOnInTx(tx, context, "film_learning", withoutAssessment);
      }
      await repo.putSettings(tx, clubId, null, { ...after, underAgeReason: null });
      if (after.keepDays !== null && changed.includes("keepDays")) {
        await repo.shortenFilms(tx, clubId, after.keepDays);
      }
      await audit.record(tx, {
        action: "club.film_settings.changed",
        resourceType: "club",
        resourceId: clubId,
        changedFields: changed,
      });
    });
  }

  // --- The group's settings ---------------------------------------------------------------

  async groupSettings(context: TenantContext, groupId: string) {
    this.requireService();
    const row = await this.db.withTenant(context, (tx) =>
      repo.groupSettings(tx, context.clubId, groupId, learningAgeOf),
    );
    if (!row) throw new DomainError("not_found");
    const own = row.chain.find((c) => c.own) ?? null;
    return { ...row, own, applied: appliedFilmSettings(row.club, row.chain) };
  }

  async updateGroupSettings(
    context: TenantContext,
    groupId: string,
    input: UpdateGroupFilmSettingsInput,
  ): Promise<void> {
    this.requireService();
    const { chosenPersonIds, ...data } = parseInput(UpdateGroupFilmSettingsSchema, input);
    await this.db.withTenant(context, async (tx) => {
      const { clubId } = context;
      const row = await repo.groupSettings(tx, clubId, groupId, learningAgeOf);
      if (!row) throw new DomainError("not_found");
      const own = row.chain.find((c) => c.own);
      const before = {
        learningOn: own?.learningOn ?? null,
        whoMayFilm: own?.whoMayFilm ?? null,
        keepDays: own?.keepDays ?? null,
        underAgeReason: row.underAgeReason,
      };
      const patch = definedOnly(data);
      const after = {
        ...before,
        ...patch,
        ...(patch.underAgeReason === "" ? { underAgeReason: null } : {}),
      };
      const changed: string[] = (Object.keys(before) as (keyof typeof before)[]).filter(
        (key) => before[key] !== after[key],
      );
      if (changed.length > 0) await repo.putSettings(tx, clubId, groupId, after);
      if (chosenPersonIds && [...chosenPersonIds].sort().join() !== [...row.chosen].sort().join()) {
        if (!(await repo.setChosen(tx, clubId, groupId, chosenPersonIds))) {
          throw new DomainError("film_maker_not_in_group");
        }
        changed.push("chosen");
      }
      if (changed.length === 0) return;
      await audit.record(tx, {
        action: "group.film_settings.changed",
        resourceType: "group",
        resourceId: groupId,
        changedFields: changed,
      });
      const was = appliedFilmSettings(row.club, row.chain).on;
      const is = appliedFilmSettings(row.club, [after, ...row.chain.filter((c) => !c.own)]).on;
      // The members and the children's guardians are told, and that they may say no.
      if (is && !was) await outbox.publish(tx, "film.turned_on", { clubId, groupId });
    });
  }

  // --- "Ska inte filmas" ------------------------------------------------------------------

  /** The clubs that film where the person is, with their answer. Never whether an identity is protected. */
  async objections(
    context: Context,
    personId: string,
    caller: "self" | "guardian",
  ): Promise<(repo.ObjectionRow & { canChange: boolean })[]> {
    this.requireService();
    return this.db.withActor(context, async (tx) => {
      const person = await repo.whoDecides(tx, personId);
      if (!person) throw new DomainError("not_found");
      const rows = await repo.objections(tx, personId);
      return rows.map((r) => ({
        ...r,
        canChange: this.mayChange(caller, person, r, !r.objected),
      }));
    });
  }

  /**
   * A no can come from either: the person from the country's age of consent,
   * a guardian until the person is an adult. Taking it back is for whoever
   * decides: the guardian below that age, the person from it. Without a birth
   * date either may say no, and the guardian takes it back; only somebody who
   * has no guardian does that alone.
   */
  private mayChange(
    caller: "self" | "guardian",
    { birthDate, hasGuardian }: repo.DecidingRow,
    { country, timeZone }: Pick<repo.ObjectionRow, "country" | "timeZone">,
    objecting: boolean,
  ): boolean {
    const rules = isSupportedCountry(country)
      ? getCountryPack(country).ageRules
      : { consentAge: 13, adultAge: 18 };
    if (birthDate === null) return caller === "guardian" || objecting || !hasGuardian;
    const age = yearsOld(birthDate, localDate(this.now(), timeZone));
    return caller === "self"
      ? age >= rules.consentAge
      : age < (objecting ? rules.adultAge : rules.consentAge);
  }

  /** Says no, or takes it back. The club is not told: the event is the person's own. */
  async putObjection(
    context: Context,
    personId: string,
    caller: "self" | "guardian",
    input: { clubId: string; objected: boolean },
  ): Promise<void> {
    this.requireService();
    await this.db.withActor(context, async (tx) => {
      const person = await repo.whoDecides(tx, personId);
      const club = (await repo.objections(tx, personId)).find((o) => o.clubId === input.clubId);
      if (!person || !club) throw new DomainError("not_found");
      if (!this.mayChange(caller, person, club, input.objected)) {
        throw new DomainError("not_allowed");
      }
      if (!(await repo.setObjection(tx, input.clubId, personId, input.objected))) return;
      await audit.record(tx, {
        action: input.objected ? "film_objection.made" : "film_objection.withdrawn",
        resourceType: "film_objection",
        resourceId: personId,
      });
    });
  }

  // --- An activity's films ----------------------------------------------------------------

  private missing(filming: FilmingContext, mayFilm: boolean): FilmCheckLine[] {
    return filmCheckOf(filming.facts, filming.standing, {
      service: true,
      mayFilm,
      learningAge: filming.learningAge,
    });
  }

  async list(
    context: TenantContext,
    filming: FilmingContext,
    caller: FilmCaller,
  ): Promise<FilmListView> {
    this.requireService();
    const { clubId, activityId, facts, standing } = filming;
    const off: FilmListView = {
      ...{ on: false, canFilm: null, windowOpen: false, keepDays: standing.keepDays },
      ...{ check: null, agreement: null, films: [] },
    };
    if (!standing.on || !(await this.deps.entitlements.has(clubId, "streaming"))) return off;
    const { rows, agreement } = await this.db.withTenant(context, async (tx) => ({
      rows: await repo.films(tx, clubId, activityId),
      agreement:
        caller.leads && standing.opponentAgreed !== null
          ? await this.agreementInTx(tx, clubId, activityId)
          : null,
    }));
    const missing = this.missing(filming, caller.mayFilm);
    const windowOpen = filmWindowOpen(
      {
        startsAt: new Date(facts.startsAt),
        endsAt: new Date(facts.endsAt),
        status: facts.status,
      },
      this.now(),
    );
    return {
      on: true,
      canFilm: caller.mayFilm ? missing.length === 0 : null,
      windowOpen,
      keepDays: standing.keepDays,
      check: caller.leads ? { missing, refusing: [...standing.refusing] } : null,
      agreement,
      films: rows.flatMap((row) => this.view(row, filming, caller) ?? []),
    };
  }

  private async agreementInTx(
    tx: Tx,
    clubId: string,
    activityId: string,
  ): Promise<AgreementView | null> {
    const row = await repo.agreement(tx, clubId, activityId);
    if (!row) return null;
    const open = (sealed: string, field: "name" | "role") =>
      this.deps.encryption.decrypt(tx, sealed, agreementAad(row.id, field));
    return {
      row,
      answeredBy:
        row.nameSealed && row.roleSealed
          ? { name: await open(row.nameSealed, "name"), role: await open(row.roleSealed, "role") }
          : null,
    };
  }

  /**
   * What a hidden film waits for, with a mark of exactly the people the
   * leader is shown. The mark is made with a key of the service: whoever
   * knows the team's IDs cannot try their way to who it stands for, or why.
   */
  private lookOf(row: repo.FilmRow, standing: FilmStanding): FilmLookView {
    const waiting = new Set(filmWaitsFor(standing, new Set(row.cleared)));
    const refusing = standing.refusing.filter((id) => waiting.has(id)).sort();
    const young = standing.tooYoung.filter((id) => waiting.has(id)).sort();
    return {
      refusing,
      underAge: young.filter((id) => !refusing.includes(id)).length,
      opponent: standing.opponentAgreed === false,
      reason: standing.otherYoung,
      removalAsked: standing.removalAsked,
      seen: this.deps.encryption.blindIndex("film_look", JSON.stringify([row.id, refusing, young])),
    };
  }

  /** The film as the caller sees it, or null: not at all. */
  private view(
    row: repo.FilmRow,
    { facts, standing }: FilmingContext,
    caller: FilmCaller,
  ): FilmView | null {
    if (isFilmGone(row, facts)) return null;
    const mine = row.madeBy === caller.personId;
    const hidden = row.state === "ready" && isFilmHidden(standing, new Set(row.cleared));
    const state = hidden ? "hidden" : (row.state as Exclude<repo.FilmRow["state"], "taken_down">);
    const canWatch =
      (state === "ready" && (caller.tookPart || caller.leads)) ||
      (state === "hidden" && caller.leads);
    if (!canWatch && !mine && !caller.leads) return null;
    return {
      row,
      mine,
      state,
      stillUrl: canWatch
        ? this.storage.presignView(filmStillKey(row.id), {
            expiresSeconds: FILM_WATCH_SECONDS,
            signedAt: this.now(),
            query: { "response-cache-control": "private, max-age=300" },
          })
        : null,
      canWatch,
      canTakeDown: mine || caller.leads,
      look: caller.leads && hidden ? this.lookOf(row, standing) : null,
    };
  }

  /** The facts as they are now, in the transaction that decides. */
  private async standingInTx(tx: Tx, clubId: string, activityId: string) {
    const facts = await repo.facts(tx, clubId, activityId);
    if (!facts) throw new DomainError("not_found");
    const learningAge = learningAgeOf(facts.country);
    return { clubId, activityId, facts, learningAge, standing: filmStanding(facts, learningAge) };
  }

  /**
   * Starts sending a film, or goes on with one: the answer holds the parts
   * the storage has not received, each with an address of its own. Asked
   * again after a lost network, it says what is left.
   */
  async create(
    context: TenantContext,
    activityId: string,
    input: CreateFilmInput,
  ): Promise<CreateFilmResult> {
    const storage = this.storage;
    const data = parseInput(CreateFilmSchema, input);
    const { clubId } = context;
    const madeBy = actorPersonId(context);
    const limit = await this.deps.entitlements.limit(clubId, "streaming_hours");
    const film = await this.db.withTenant(context, async (tx) => {
      await repo.lockActivity(tx, activityId);
      const known = await repo.film(tx, clubId, data.id, true);
      if (known) {
        if (known.madeBy !== madeBy || known.activityId !== activityId) {
          throw new DomainError("not_found");
        }
        return known;
      }
      const filming = await this.standingInTx(tx, clubId, activityId);
      // Whoever may film is decided by the policy; the rest is one answer.
      if (this.missing(filming, true).length > 0) throw new DomainError("film_not_allowed");
      const { facts, standing } = filming;
      if (
        !filmWindowOpen(
          {
            startsAt: new Date(facts.startsAt),
            endsAt: new Date(facts.endsAt),
            status: facts.status,
          },
          this.now(),
        )
      ) {
        throw new DomainError("film_too_late");
      }
      const filled = await repo.filled(tx, clubId, activityId);
      if (filled.films >= FILM_LIMITS.perActivity) throw new DomainError("film_limit");
      if (limit !== null && filled.seconds + data.seconds > limit * HOUR) {
        throw new DomainError("film_hours_full");
      }
      const inserted = await repo.insertFilm(tx, {
        ...{ id: data.id, clubId, activityId, madeBy, contentType: data.contentType },
        ...{ size: data.size, seconds: data.seconds, hasSound: data.sound },
        keepUntil: addDays(facts.today, standing.keepDays),
      });
      if (!inserted) throw new DomainError("not_found");
      await audit.record(tx, {
        action: "film.sent",
        resourceType: "film",
        resourceId: data.id,
      });
      return (await repo.film(tx, clubId, data.id))!;
    });
    if (film.state !== "uploading") return { id: film.id, upload: null };

    // No transaction is held while the storage answers.
    const key = filmUploadKey(film.id);
    let { uploadId } = film;
    let received = uploadId ? await storage.listParts(key, uploadId) : null;
    if (!uploadId || received === null) {
      uploadId = await storage.createMultipartUpload(key, film.contentType);
      received = [];
      const upload = uploadId;
      await this.db.withTenant(context, (tx) => repo.setUpload(tx, clubId, film.id, upload));
    }
    const there = new Map(received.map((p) => [p.partNumber, p.size]));
    const upload = uploadId;
    return {
      id: film.id,
      upload: {
        partBytes: FILM_LIMITS.partBytes,
        parts: filmParts(film.size)
          .filter((p) => there.get(p.number) !== p.size)
          .map((p) => ({
            ...p,
            url: storage.presignPart(key, {
              uploadId: upload,
              partNumber: p.number,
              size: p.size,
              expiresSeconds: FILM_UPLOAD_SECONDS,
            }),
          })),
        expiresAt: new Date(this.now().getTime() + FILM_UPLOAD_SECONDS * 1000).toISOString(),
      },
    };
  }

  /** Every part is received: the worker looks at the film before anybody else does. */
  async complete(context: TenantContext, filmId: string): Promise<void> {
    const storage = this.storage;
    const { clubId } = context;
    const film = await this.db.withTenant(context, (tx) => repo.film(tx, clubId, filmId));
    if (!film || film.state === "taken_down") throw new DomainError("not_found");
    if (film.state !== "uploading") return;
    const key = filmUploadKey(film.id);
    const received = film.uploadId ? await storage.listParts(key, film.uploadId) : null;
    if (film.uploadId && received) {
      const sizes = new Map(received.map((p) => [p.partNumber, p.size]));
      const parts = filmParts(film.size);
      if (parts.some((p) => sizes.get(p.number) !== p.size)) {
        throw new DomainError("film_upload_incomplete");
      }
      await storage.completeMultipartUpload(
        key,
        film.uploadId,
        received
          .filter((p) => p.partNumber <= parts.length)
          .sort((a, b) => a.partNumber - b.partNumber),
      );
    } else if ((await storage.readRange(key, 0, 1))?.size !== film.size) {
      // Neither an upload nor the whole object of one completed a moment ago.
      throw new DomainError("film_upload_incomplete");
    }
    await this.db.withTenant(context, async (tx) => {
      if (!(await repo.setReceived(tx, clubId, filmId))) return;
      await outbox.publish(tx, "film.uploaded", { clubId, filmId });
    });
  }

  /** An address to one film, for some minutes. Asked for again while it plays. */
  async watch(
    context: TenantContext,
    filming: FilmingContext,
    filmId: string,
    caller: FilmCaller,
  ): Promise<FilmWatch> {
    const storage = this.storage;
    const { clubId, standing, facts } = filming;
    const film = await this.db.withTenant(context, async (tx) => {
      const row = await repo.film(tx, clubId, filmId);
      if (!row?.codec || isFilmGone(row, facts)) return null;
      const seen = standing.on ? this.view(row, filming, caller) : null;
      if (seen?.canWatch) return row;
      if (!caller.officer || row.state !== "ready") return null;
      await audit.record(tx, {
        action: "film.viewed_by_officer",
        resourceType: "film",
        resourceId: filmId,
      });
      return row;
    });
    if (!film) throw new DomainError("not_found");
    const now = this.now();
    return {
      url: storage.presignView(filmObjectKey(film.id), {
        expiresSeconds: FILM_WATCH_SECONDS,
        signedAt: now,
        query: {
          "response-cache-control": "private, no-store",
          "response-content-type": "video/mp4",
        },
      }),
      expiresAt: new Date(now.getTime() + FILM_WATCH_SECONDS * 1000).toISOString(),
      codec: film.codec!,
    };
  }

  /** Gone for everybody at once; the worker deletes the file. */
  async takeDown(context: TenantContext, filmId: string): Promise<void> {
    this.requireService();
    await this.db.withTenant(context, (tx) => this.takeDownInTx(tx, context.clubId, filmId));
  }
  private async takeDownInTx(tx: Tx, clubId: string, filmId: string): Promise<void> {
    if (!(await repo.setTakenDown(tx, clubId, filmId))) return;
    await audit.record(tx, {
      action: "film.taken_down",
      resourceType: "film",
      resourceId: filmId,
    });
    await outbox.publish(tx, "film.taken_down", { clubId, filmId });
  }

  /**
   * A leader has looked: none of those they were shown is in the picture.
   * Somebody more since then, and they have to look again.
   */
  async keep(
    context: TenantContext,
    filming: FilmingContext,
    filmId: string,
    input: KeepFilmInput,
  ): Promise<void> {
    this.requireService();
    const { seen } = parseInput(KeepFilmSchema, input);
    const { clubId, activityId } = filming;
    const by = actorPersonId(context);
    await this.db.withTenant(context, async (tx) => {
      const film = await repo.film(tx, clubId, filmId, true);
      if (!film || isFilmGone(film, filming.facts)) throw new DomainError("not_found");
      const { standing } = await this.standingInTx(tx, clubId, activityId);
      const waiting = filmWaitsFor(standing, new Set(film.cleared));
      if (waiting.length === 0) return;
      if (this.lookOf(film, standing).seen !== seen) throw new DomainError("film_look_again");
      await repo.insertClearances(tx, clubId, filmId, waiting, by);
      await audit.record(tx, { action: "film.cleared", resourceType: "film", resourceId: filmId });
      // Those who took part were not told while it was hidden.
      if (film.state === "ready") await outbox.publish(tx, "film.ready", { clubId, filmId });
    });
  }

  /** Kept until a day of its own, by the leaders, who take it over with that. */
  async keepLonger(
    context: TenantContext,
    filming: FilmingContext,
    filmId: string,
    input: KeepFilmLongerInput,
  ): Promise<void> {
    this.requireService();
    const { keepUntil } = parseInput(KeepFilmLongerSchema, input);
    const { clubId, facts } = filming;
    const by = actorPersonId(context);
    await this.db.withTenant(context, async (tx) => {
      const film = await repo.film(tx, clubId, filmId, true);
      if (!film || isFilmGone(film, facts)) throw new DomainError("not_found");
      // A year from when it was sent, however often it is asked for.
      if (keepUntil < facts.today || keepUntil > addDays(film.sentOn, FILM_LIMITS.keepLongerDays)) {
        throw new DomainError("film_keep_date");
      }
      // The other club said yes to a number of days.
      if (
        filming.standing.opponentAgreed !== null &&
        keepUntil > addDays(film.sentOn, facts.agreement?.keepDays ?? 0)
      ) {
        throw new DomainError("film_keep_agreed");
      }
      await repo.keepLonger(tx, clubId, filmId, keepUntil, by);
      await audit.record(tx, {
        action: "film.kept_longer",
        resourceType: "film",
        resourceId: filmId,
        changedFields: ["keep_until"],
      });
    });
  }

  // --- The other club ---------------------------------------------------------------------

  /** Asks the other team: its leaders in the app, or with a link to send. */
  async ask(
    context: TenantContext,
    filming: FilmingContext,
    input: AskFilmAgreementInput,
  ): Promise<{ agreement: AgreementView; link: string | null }> {
    this.requireService();
    const { team } = parseInput(AskFilmAgreementSchema, input);
    const { clubId, activityId, facts, standing } = filming;
    if (!standing.on || standing.opponentAgreed === null) throw new DomainError("not_allowed");
    if (this.now().getTime() > Date.parse(facts.endsAt) || facts.status !== "scheduled") {
      throw new DomainError("film_too_late");
    }
    const key = team ? null : randomBytes(32).toString("base64url");
    return this.db.withTenant(context, async (tx) => {
      // As the group keeps them now, not as an earlier question said.
      const keepDays = filmStanding({ ...facts, agreement: null }, filming.learningAge).keepDays;
      if (team) {
        if (team.clubId === clubId) throw new DomainError("not_allowed");
      }
      const id = await repo.ask(tx, {
        ...{ clubId, activityId, askedBy: actorPersonId(context), keepDays, team },
        keyHash: key ? hashKey(key) : null,
      });
      await audit.record(tx, {
        action: "film_agreement.asked",
        resourceType: "film_agreement",
        resourceId: id,
      });
      const agreement = await this.agreementInTx(tx, clubId, activityId);
      // A team that is not there: nothing is asked.
      if (!agreement || (team && !agreement.row.team)) throw new DomainError("not_found");
      if (team) {
        await outbox.publish(tx, "film.agreement.asked", {
          clubId: team.clubId,
          groupId: team.groupId,
          agreementId: id,
        });
      }
      return { agreement, link: key ? `${this.deps.webUrl}/film-answer/${key}` : null };
    });
  }

  opponents(context: TenantContext, query: string): Promise<repo.OpponentRow[]> {
    this.requireService();
    return this.db.withTenant(context, (tx) => repo.opponents(tx, query));
  }

  /** What other clubs ask a team of ours, and who of ours "ska inte filmas". */
  questions(
    context: TenantContext,
    groupId: string,
  ): Promise<{ questions: repo.QuestionRow[]; refusing: string[] }> {
    this.requireService();
    return this.db.withTenant(context, async (tx) => {
      const all = await repo.questions(tx, groupId);
      const since = this.now().getTime() - FILM_AGREEMENT_DAYS * 86_400_000;
      return {
        questions: all.filter((q) => q.endsAt.getTime() > since),
        refusing: await repo.refusingIn(tx, context.clubId, groupId),
      };
    });
  }

  async answer(
    context: TenantContext,
    groupId: string,
    agreementId: string,
    answer: "yes" | "no",
  ): Promise<void> {
    this.requireService();
    await this.db.withTenant(context, async (tx) => {
      if (!(await repo.answerQuestion(tx, groupId, agreementId, answer))) {
        throw new DomainError("not_found");
      }
      await audit.record(tx, {
        action: "film_agreement.answered",
        resourceType: "film_agreement",
        resourceId: agreementId,
      });
    });
  }

  // --- Without an account -----------------------------------------------------------------

  async agreementByKey(key: string): Promise<repo.KeyRow & { open: boolean }> {
    this.requireService();
    const row = await this.db.withActor(ANYBODY, (tx) => repo.agreementByKey(tx, hashKey(key)));
    if (!row) throw new DomainError("not_found");
    return { ...row, open: row.endsAt > this.now() };
  }

  async answerByKey(key: string, input: AnswerPublicFilmAgreementInput): Promise<void> {
    const data = parseInput(AnswerPublicFilmAgreementSchema, input);
    const row = await this.agreementByKey(key);
    const { clubId, id: agreementId } = row;
    if (!row.open) throw new DomainError("film_too_late");
    await this.db.withSystem("films:agreement", { clubId }, async (tx) => {
      const seal = (text: string, field: "name" | "role") =>
        this.deps.encryption.encrypt(tx, clubId, text, agreementAad(agreementId, field));
      await repo.answerByKey(tx, clubId, agreementId, {
        answer: data.answer,
        nameSealed: await seal(data.name, "name"),
        roleSealed: await seal(data.role, "role"),
      });
      await audit.record(tx, {
        action: "film_agreement.answered",
        resourceType: "film_agreement",
        resourceId: agreementId,
      });
      await outbox.publish(tx, "film.agreement.answered", { clubId, agreementId });
    });
  }

  async info(slug: string) {
    this.requireService();
    const info = await this.db.withActor(ANYBODY, (tx) => repo.info(tx, slug));
    if (!info) throw new DomainError("not_found");
    return info;
  }

  /**
   * Somebody without an account wants a film away. With the other club's link
   * the match is known, and its films are hidden until somebody has looked:
   * those sent later too, as long as the request waits.
   */
  async requestRemoval(input: CreateFilmRemovalInput): Promise<string> {
    const data = parseInput(CreateFilmRemovalSchema, input);
    const match = data.key ? await this.agreementByKey(data.key) : null;
    const clubId = match?.clubId ?? (await this.info(data.club!)).clubId;
    return this.db.withSystem("films:removal", { clubId }, (tx) =>
      this.insertRequest(tx, clubId, {
        ...{ kind: "removal", about: data.about, contact: data.contact },
        ...{ activityId: match?.activityId ?? null, filmId: null, askedBy: null },
      }),
    );
  }

  /** Whoever can see a film can report it: to those who handle safeguarding. */
  async report(
    context: TenantContext,
    filming: FilmingContext,
    filmId: string,
    input: ReportFilmInput,
  ): Promise<void> {
    this.requireService();
    const { about } = parseInput(ReportFilmSchema, input);
    await this.db.withTenant(context, async (tx) => {
      const film = await repo.film(tx, filming.clubId, filmId);
      if (!film || isFilmGone(film, filming.facts)) throw new DomainError("not_found");
      await this.insertRequest(tx, filming.clubId, {
        ...{ kind: "report", about, contact: null, activityId: filming.activityId, filmId },
        askedBy: actorPersonId(context),
      });
    });
  }

  private async insertRequest(
    tx: Tx,
    clubId: string,
    values: {
      kind: FilmRequestKind;
      about: string | null;
      contact: string | null;
      activityId: string | null;
      filmId: string | null;
      askedBy: string | null;
    },
  ): Promise<string> {
    // Counted for what it is about: a flood of requests that name no match
    // stops neither a report nor one with the other club's link.
    if ((await repo.requestsWaiting(tx, clubId, values)) >= FILM_LIMITS.requestsWaiting) {
      throw new DomainError("film_requests_full");
    }
    const id = uuidv7();
    const { about, contact, ...rest } = values;
    const seal = (text: string, field: "about" | "contact") =>
      this.deps.encryption.encrypt(tx, clubId, text, aadOf(id, field));
    await repo.insertRequest(tx, {
      ...{ id, clubId, ...rest },
      aboutSealed: about ? await seal(about, "about") : null,
      contactSealed: contact ? await seal(contact, "contact") : null,
    });
    await audit.record(tx, {
      action: values.kind === "report" ? "film.reported" : "film_request.received",
      resourceType: "film_request",
      resourceId: id,
    });
    await outbox.publish(tx, "film.requested", { clubId, requestId: id });
    return id;
  }

  /** What waits and what was decided. Reports only for those who handle safeguarding. */
  requests(
    context: TenantContext,
    kinds: readonly FilmRequestKind[],
    page: { cursor: string | null; limit: number },
  ): Promise<{
    items: (repo.RequestRow & { about: string | null; contact: string | null })[];
    nextCursor: string | null;
  }> {
    this.requireService();
    return this.db.withTenant(context, async (tx) => {
      const rows = await repo.requests(tx, context.clubId, {
        ...{ kinds, cursor: page.cursor, limit: page.limit + 1 },
      });
      const items = [];
      for (const row of rows.slice(0, page.limit)) {
        const open = (sealed: string | null, field: "about" | "contact") =>
          sealed ? this.deps.encryption.decrypt(tx, sealed, aadOf(row.id, field)) : null;
        items.push({
          ...row,
          about: await open(row.aboutSealed, "about"),
          contact: await open(row.contactSealed, "contact"),
        });
      }
      return { items, nextCursor: rows.length > page.limit ? items.at(-1)!.id : null };
    });
  }

  /** Closes a request. Taken down: the film, or all of the match it was about. */
  async closeRequest(
    context: TenantContext,
    kinds: readonly FilmRequestKind[],
    requestId: string,
    outcome: FilmRequestOutcome,
  ): Promise<void> {
    this.requireService();
    const { clubId } = context;
    await this.db.withTenant(context, async (tx) => {
      const request = await repo.lockRequest(tx, clubId, requestId);
      if (!request || !kinds.includes(request.kind)) throw new DomainError("not_found");
      if (request.outcome) return;
      if (outcome === "taken_down") {
        const films = request.filmId
          ? [request.filmId]
          : request.activityId
            ? (await repo.films(tx, clubId, request.activityId)).map((f) => f.id)
            : [];
        for (const filmId of films) await this.takeDownInTx(tx, clubId, filmId);
      }
      await repo.closeRequest(tx, clubId, requestId, outcome, actorPersonId(context));
      // Shown again from now on: those who took part were not told of one that was hidden.
      if (request.kind === "removal" && request.activityId && outcome !== "taken_down") {
        for (const film of await repo.films(tx, clubId, request.activityId)) {
          if (film.state === "ready") {
            await outbox.publish(tx, "film.ready", { clubId, filmId: film.id });
          }
        }
      }
      await audit.record(tx, {
        action: "film_request.closed",
        resourceType: "film_request",
        resourceId: requestId,
      });
    });
  }
}

/** Nobody in particular: the public pages do not read who asks. */
const ANYBODY = { actorKind: "anonymous" as const };
