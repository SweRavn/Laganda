// SPDX-License-Identifier: AGPL-3.0-only
// Request budgets (docs/performance.md, ADR 0040): what each request the
// apps make costs the database, measured independently of the hardware:
// the number of SQL statements and the database pages (8 KB blocks) they
// read, from pg_stat_statements. Measured on the demo scenario, then again
// after adding 40 load clubs and the club of 10,000 members (about 30 times
// the data): the statements must stay the same and the pages must not grow
// in proportion to the data (at most 2.5 times plus 20 pages for 30 times the
// data: index levels, never a scan). Every endpoint the mobile app calls must
// be listed here (checked against apps/mobile/src).

import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { sql } from "@laganda/db";
import type { OperatorAppointment } from "@laganda/db/admin";
import {
  addOperator,
  cheapestCost,
  costDetails,
  createTestDatabase,
  type StatementCost,
  type TestDatabase,
} from "@laganda/db/testing";
import { createKeyring, generateKeyBase64, parseMasterKeys } from "@laganda/server-kit/crypto";
import type { InstallationFeatures } from "@laganda/server-kit/features";
import { type InstallationSecrets, secretAad } from "@laganda/server-kit/installation-secrets";
import {
  mailTrialCodeInput,
  mentionToken,
  publicSiteVersionKey,
  TRAINING_CONSENT_TEXT_VERSION,
  TRAINING_FRIENDS_TEXT_VERSION,
  TRAINING_SHARE_TEXT_VERSION,
  uuidv7,
} from "@laganda/shared";
import type { InjectOptions } from "fastify";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { FieldEncryption } from "./platform/crypto/field-encryption.ts";
import { FEATURES } from "./platform/infra/features.ts";
import { SECRETS } from "./platform/infra/secrets.ts";
import { loadDemoData } from "./seed/demodata.ts";
import { seed } from "./seed/runner.ts";
import { DEMO_ACTIVITY_IDS } from "./seed/steps/activities.ts";
import { DEMO_BOOKING_IDS } from "./seed/steps/bookings.ts";
import { DEMO_CARPOOL_IDS } from "./seed/steps/carpools.ts";
import { DEMO_DUTY_IDS } from "./seed/steps/duties.ts";
import { DEMO_FILM_IDS } from "./seed/steps/films.ts";
import { DEMO_MATCH_MOVE_IDS } from "./seed/steps/match-moves.ts";
import { DEMO_MATCH_IDS } from "./seed/steps/matches.ts";
import { DEMO_POST_IDS } from "./seed/steps/public-pages.ts";
import { DEMO_CONCERT_ID } from "./seed/steps/repertoire.ts";
import { SeedClock } from "./seed/time.ts";
import { actor, buildClub, buildPerson } from "./testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "./testing/oidc.ts";
import { type CoreServices, createCoreServices } from "./testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "./testing/test-app.ts";

const data = loadDemoData();
const key = (k: string) => {
  const found = [...data.personas, ...data.clubs, ...data.groups].find((x) => x.key === k);
  if (!found) throw new Error(`unknown key ${k}`);
  return found.id;
};
const LOAD_CLUBS = 40;
/** What the operator has written down (D.1): a cost that repeats, and one that does not. */
const PICTURED_ANNOUNCEMENT_ID = uuidv7();
const PICTURED_DOCUMENT_ID = uuidv7();
const COST_SERIES_ID = uuidv7();
const COST_ENTRY_ID = uuidv7();
const COST_MONTH = new Date().toISOString().slice(0, 7);
/** The billing-on CI leg (P1.13) measures the billing pages too. */
const BILLING = ["true", "1"].includes((process.env.BILLING_ENABLED ?? "").toLowerCase());

let t: TestDatabase;
let app: TestApp;
/** What the cases of P3.23 send, found again before each request. */
let divided: { id: string; name: string; membershipIds: string[] }[] = [];
/** The concert's programme as seeded (P3.23 part B). */
let concertOrder: { workId: string; note: string | null }[] = [];
let detailed = "";
/** When the seeding was done (forgetBookingHistory). */
let measuringSince = "";
let ids: {
  activity: string;
  workout: string;
  gymExercise: string;
  trainingProgramme: string;
  trainingSession: string;
  programmePicture: string;
  iknSession: string;
  series: string;
  event: string;
  programme: string;
  programmeDay: string;
  chat: string;
  message: string;
  folder: string;
  document: string;
  cup: string;
  announcement: string;
  minutes: string;
  assignment: string;
  /** SVK's registrar role (P3.2: a role's holders in the app). */
  role: string;
  /** An upload of Elsa's picture (P3.3). */
  picture: string;
  /** SVK's open fiscal year, last year (adopted, a reopening pending) and a posted voucher (P3.5). */
  year: string;
  lastYear: string;
  voucher: string;
  /** Erik's open request for Maja and Sara's paid payment for Alva (Höstcupen, P3.6). */
  /** "Aftonen"'s sheet music (P3.23 part B). */
  sheet: string;
  work: string;
  /** "Naturen", which nobody in Spejarna has (P3.23 part C). */
  badge: string;
  /** Erik's session, "Fingerslag i trianglar" with a second version, and his upload (P3.13). */
  session: string;
  exercise: string;
  exerciseVersion: string;
  trainingPicture: string;
  /** The session as SVK has shared it (part C). */
  sessionVersion: string;
  sharedItem: string;
  sharedVersion: string;
  sharedSlug: string;
  sharedReport: string;
  /** The next training of F2017's series, which has a plan from the series (P3.13 part B). */
  planned: string;
  sheetVersion: string;
  majaRequest: string;
  alvaPayment: string;
  /** Erik's overdue membership invoice with one reminder (P3.7). */
  erikInvoice: string;
  /** SVK's welcome letter and Peter's welcome to IKN's board (P3.18). */
  welcomeAutomation: string;
  peterMessage: string;
  /** The operators' security message, which FIL has not confirmed (P3.26 part C). */
  platformMessage: string;
  /** Sara's open support case, handled by Selma, and Kari's, which nobody has taken (part D). */
  supportCase: string;
  freeSupportCase: string;
  /** F2017's own reminder, and a fee run waiting to be sent (P3.10). */
  teamAutomation: string;
  previewedRun: string;
};

/** What Johan has asked about his data (P3.31), answered by Mikael. */
let privacyCaseId = "";
let privacyBreachId = "";
/** The training of F2017 that Erik has sent a film from (P4.1). */
let filmedActivityId = "";

/** The request to move a match (P3.42 part D): Bergby's, to F2017 and by two links. */
const VERA = "0199a000-0000-7000-8016-000000000001";
const MOVE_KEY = "budget".repeat(8).slice(0, 43);
const MOVE_ANSWERED = "2026-01-01T12:00:00.000Z";
const matchMove = { id: "", ask: "", link: uuidv7(), other: uuidv7(), time: "", times: [""] };
const moveTimes = () => [6, 7].map((d) => ({ startsAt: `${bookingDay(d)}T10:00:00Z` }));

async function addMatchMove(): Promise<void> {
  const { rows } = await t.query<{ id: string; ask: string; times: string[] }>(
    "admin",
    `SELECT m.id, t.id AS ask, (SELECT array_agg(id ORDER BY starts_at) FROM match_move_times
       WHERE move_id = m.id) AS times
     FROM match_moves m JOIN match_move_teams t ON t.move_id = m.id WHERE m.activity_id = $1`,
    [DEMO_MATCH_MOVE_IDS.match],
  );
  Object.assign(matchMove, rows[0], { time: rows[0]!.times[0] });
  await t.query(
    "admin",
    `INSERT INTO match_move_teams (id, club_id, move_id, link_name, key_hash, answered_at)
     SELECT x.id, m.club_id, m.id, 'Budget', x.hash, $5
     FROM match_moves m, (VALUES ($2::uuid, repeat('e', 64)), ($3::uuid, $4)) x (id, hash)
     WHERE m.id = $1`,
    [
      ...[matchMove.id, matchMove.link, matchMove.other],
      ...[createHash("sha256").update(MOVE_KEY).digest("hex"), MOVE_ANSWERED],
    ],
  );
  await askedAgain("");
}

/** Asked more often here than a leader may in an hour. */
const MOVE_ROUTES = [
  "/api/v1/activities/:activityId/move",
  "/api/v1/activities/:activityId/moves/:moveId/teams/:askId/link",
];
const valkey = new Redis(process.env.VALKEY_URL ?? "redis://127.0.0.1:6379", { lazyConnect: true });

/** The request as it was: open and unanswered in Laganda, agreed by all, or taken back. */
async function askedAgain(state: "" | "agreed" | "withdrawn"): Promise<void> {
  const { id, ask, link } = matchMove;
  await valkey.del(...MOVE_ROUTES.map((r) => `test:ratelimit:route:POST ${r}:p:${VERA}`));
  const agreed = state === "agreed";
  await t.query(
    "admin",
    `BEGIN; SET LOCAL session_replication_role = replica;
     DELETE FROM match_move_answers a USING match_move_teams t, match_moves m
       WHERE a.team_id = t.id AND t.move_id = m.id AND m.activity_id = '${DEMO_MATCH_MOVE_IDS.match}';
     DELETE FROM match_move_teams t USING match_moves m
       WHERE t.move_id = m.id AND m.activity_id = '${DEMO_MATCH_MOVE_IDS.match}' AND m.id <> '${id}';
     DELETE FROM match_move_times t USING match_moves m
       WHERE t.move_id = m.id AND m.activity_id = '${DEMO_MATCH_MOVE_IDS.match}' AND m.id <> '${id}';
     DELETE FROM match_moves WHERE activity_id = '${DEMO_MATCH_MOVE_IDS.match}' AND id <> '${id}';
     UPDATE activities a SET starts_at = m.from_starts_at, ends_at = m.from_ends_at
       FROM match_moves m WHERE m.id = '${id}' AND a.id = m.activity_id;
     UPDATE match_moves SET state = '${state === "withdrawn" ? "withdrawn" : "open"}',
         closed_at = ${state === "withdrawn" ? "now()" : "NULL"}, chosen_time_id = NULL,
         chosen_by_person_id = NULL WHERE id = '${id}';
     UPDATE match_move_teams SET removed_at = NULL, outcome = NULL, calendar = NULL,
         other_activity_id = NULL, answered_by_person_id = NULL,
         confirmed_at = ${agreed ? "now()" : "NULL"},
         key_hash = CASE WHEN id = '${link}' THEN repeat('e', 64) ELSE key_hash END,
         answered_at = ${agreed ? "now()" : `CASE WHEN id = '${ask}' THEN NULL ELSE '${MOVE_ANSWERED}'::timestamptz END`}
       WHERE move_id = '${id}';
     INSERT INTO match_move_answers (club_id, team_id, time_id, can)
       SELECT t.club_id, t.id, x.id, true FROM match_move_teams t
       JOIN match_move_times x ON x.move_id = t.move_id
       WHERE t.move_id = '${id}' AND t.answered_at IS NOT NULL;
     DELETE FROM outbox.events WHERE type LIKE 'match_move.%';
     COMMIT`,
  );
}

/** Requests in every load club, one in three of them to F2017, which reads them by page. */
async function addMatchMoves(): Promise<void> {
  await t.query(
    "admin",
    `BEGIN; SET LOCAL session_replication_role = replica;
     WITH g AS (
       SELECT id, club_id, row_number() OVER (ORDER BY id) AS n, count(*) OVER () AS all_of
       FROM groups WHERE club_id NOT IN (SELECT id FROM clubs WHERE id = ANY ('{${data.clubs
         .map((c) => c.id)
         .join()}}'::uuid[]))),
     m AS (
       INSERT INTO match_moves (club_id, activity_id, reason, words_sealed, from_starts_at,
         from_ends_at, match_ends_at, expires_at, remind_at, state, closed_at)
       SELECT club_id, id, 'place', 'load', starts_at, ends_at, ends_at, now() + interval '9 days',
         now() + interval '5 days', CASE WHEN n % 5 = 0 THEN 'open' ELSE 'withdrawn' END,
         CASE WHEN n % 5 = 0 THEN NULL ELSE now() END
       FROM (SELECT *, row_number() OVER (ORDER BY id) AS n FROM activities
         WHERE club_id IN (SELECT club_id FROM g) AND NOT all_day LIMIT 3000) a
       RETURNING id, club_id),
     x AS (
       INSERT INTO match_move_times (club_id, move_id, starts_at, ends_at)
       SELECT club_id, id, now() + n * interval '1 day', now() + n * interval '1 day' + interval '1 hour'
       FROM m, generate_series(8, 12) n)
     INSERT INTO match_move_teams (club_id, move_id, other_club_id, other_group_id)
     SELECT m.club_id, m.id, '${key("svk")}', '${key("svk-f2017")}'
     FROM (SELECT *, row_number() OVER (ORDER BY id) AS n FROM m) m WHERE n % 3 = 0
     UNION ALL
     SELECT m.club_id, m.id, g.club_id, g.id
     FROM (SELECT *, row_number() OVER (ORDER BY id) AS n FROM m) m
     JOIN g ON g.n = 1 + m.n % g.all_of AND g.club_id <> m.club_id;
     COMMIT`,
  );
}

interface Case {
  /** "GET /api/v1/me/schedule" as the app writes it (path parameters in braces). */
  route: string;
  /** null: a visitor who is not signed in (the public pages, P3.11). */
  persona: string | null;
  /** Instead of the persona: one of the large section's people (P3.39 part B). */
  who?: () => string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  url: () => string;
  body?: () => Record<string, unknown>;
  headers?: () => Record<string, string>;
  /** At most this many SQL statements (transaction control and context settings not counted). */
  statements: number;
  /** At most this many 8 KB pages read (shared buffers hit or read) on the larger data. */
  pages: number;
  /** Pages more than 2.5 times plus 20 that do not grow further (the reason beside it). */
  settled?: number;
  /** The token carries a second factor (club managers' audit log, P1.9). */
  mfa?: boolean;
  /** The caller's address: a route with a limit of its own per address is asked more often than that. */
  from?: () => string;
  /**
   * Puts the data back before each request and once after the last (not
   * measured): a write that cannot repeat, leaving nothing for the other cases.
   */
  reset?: () => Promise<void>;
}

const range = () => {
  const from = new Date(Date.now() - 2 * 3_600_000).toISOString();
  const to = new Date(Date.now() + 28 * 86_400_000).toISOString();
  return `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&limit=500`;
};

/** An instant some days from now, for a query string. */
const daysFromNow = (days: number) =>
  encodeURIComponent(new Date(Date.now() + days * 86_400_000).toISOString());

/** Facility booking (P3.15): a local date some days from now, and 57 Saturday mornings of a court. */
const bookingDay = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
/**
 * A Wednesday about three weeks from now: groups book the demo's hall directly
 * from Monday to Saturday, but on a Sunday they ask, which costs less.
 */
const bookingWednesday = (() => {
  const first = 20 + ((3 - new Date(Date.now() + 20 * 86_400_000).getUTCDay() + 7) % 7);
  return (days = 0) => bookingDay(first + days);
})();
const bookingSeries = () => {
  const first = 7 + ((6 - new Date().getUTCDay() + 7) % 7);
  return {
    spaceId: DEMO_BOOKING_IDS.court1,
    date: bookingDay(first),
    repeatUntil: bookingDay(first + 54 * 7),
    startTime: "07:00",
    endTime: "08:00",
  };
};

/** The operators' message as Kari gets it: neither read nor confirmed in FIL (P3.26 part C). */
const unreadPlatformMessage = async () => {
  await t.query(
    "admin",
    `WITH r AS (UPDATE platform_message_receipts SET read_at = NULL, confirmed_at = NULL
       WHERE club_id = $1),
     c AS (UPDATE platform_message_clubs SET read_by = 0, confirmed_at = NULL WHERE club_id = $1)
     UPDATE platform_messages SET read_people = 12, confirmed_clubs = sent_clubs - 1`,
    [key("fil")],
  );
};

/** The support cases as seeded, with nothing the cases below wrote (P3.26 part D). */
const supportNote = { reason: "Budget", explanation: "Budget" };
/** Their events (the club's page in the console reads the whole queue) and what the operator did. */
const forgetSupportEvents = async () => {
  await t.query(
    "admin",
    `WITH e AS (DELETE FROM outbox.events
       WHERE type LIKE 'support.case.%' AND created_at > $1 RETURNING id)
     DELETE FROM graphile_worker._private_jobs WHERE payload->>'eventId' IN (SELECT id::text FROM e)`,
    [measuringSince],
  );
  await t.query(
    "admin",
    "DELETE FROM ops.operator_actions WHERE resource_type = 'support_case' AND created_at > $1",
    [measuringSince],
  );
};
/** The job queue as the seed left it (the vacuum gives back the pages at its end). */
const forgetNewJobs = async () => {
  await t.query("admin", "DELETE FROM graphile_worker._private_jobs WHERE created_at > $1", [
    measuringSince,
  ]);
  await t.query("admin", "VACUUM graphile_worker._private_jobs");
};
const forgetSupportWrites = async () => {
  await forgetSupportEvents();
  await t.query("admin", "DELETE FROM support_case_messages WHERE created_at > $1", [
    measuringSince,
  ]);
  await t.query("admin", "DELETE FROM support_case_notes WHERE created_at > $1", [measuringSince]);
  await t.query("admin", "DELETE FROM support_access_grants WHERE created_at > $1", [
    measuringSince,
  ]);
  await t.query("admin", "UPDATE support_access_grants SET revoked_at = NULL WHERE case_id = $1", [
    ids.supportCase,
  ]);
  await t.query(
    "admin",
    `UPDATE support_cases SET status = 'open', closed_at = NULL,
       handled_by_person_id = CASE WHEN id = $1 THEN first_handled_by_person_id END
     WHERE id IN ($1, $2)`,
    [ids.supportCase, ids.freeSupportCase],
  );
};

/** Billing (P1.13, BILLING_ENABLED only): the club's billing page and the operator console. */
const BILLING_CASES: Case[] = [
  {
    route: "GET /api/v1/clubs/{clubId}/subscription",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/subscription`,
    statements: 6,
    pages: 60,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/billing/plans",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/billing/plans`,
    statements: 7,
    pages: 60,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/billing/account",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/billing/account`,
    statements: 2,
    pages: 30,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/invoices",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/invoices`,
    statements: 4,
    pages: 60,
  },
  {
    route: "GET /api/v1/billing/subscriptions",
    persona: "operator",
    method: "GET",
    // A page of three: the cost of a page, never of all clubs.
    url: () => "/api/v1/billing/subscriptions?limit=3",
    statements: 3,
    pages: 60,
    mfa: true,
  },
  {
    route: "GET /api/v1/billing/invoices",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/billing/invoices?limit=3",
    statements: 4,
    pages: 60,
    mfa: true,
  },
];

/** The requests of the apps, with their budgets. */
/** An award that is given before it is taken back. */
const DEMO_AWARD_ID = "0199a000-0000-7000-8025-000000000001";

/** The console's secrets (P3.47): a key, a mail server with the one before it, and a trial with its code. */
const BUDGET_MAIL_SERVER = {
  host: "mail.example.org",
  port: 587,
  user: "budget",
  password: "a-made-up-password",
  from: "budget@example.org",
};
async function resetSecrets(): Promise<void> {
  const encryption = new FieldEncryption(
    createKeyring({
      masterKeys: parseMasterKeys(KEYS.masterKeys),
      blindIndexKey: KEYS.blindIndexKey,
    }),
  );
  await t.query(
    "admin",
    `DELETE FROM ops.secret_values; DELETE FROM ops.mail_trials; DELETE FROM ops.mail_switches;
     DELETE FROM ops.installation_secrets;
     DELETE FROM outbox.events WHERE type = 'ops.secret.changed';
     DELETE FROM graphile_worker._private_jobs WHERE task_id IN
       (SELECT id FROM graphile_worker._private_tasks WHERE identifier LIKE 'ops:mail_%');
     INSERT INTO ops.installation_secrets (name, source, changed_by_person_id)
     SELECT name, 'console', '${key("operator")}'
     FROM unnest(ARRAY['RIKSBANK_API_KEY', 'MAIL_SERVER']) name`,
  );
  const slots = [
    ["RIKSBANK_API_KEY", "current", "a-made-up-key", null],
    ["MAIL_SERVER", "current", JSON.stringify(BUDGET_MAIL_SERVER), null],
    ["MAIL_SERVER", "previous", JSON.stringify(BUDGET_MAIL_SERVER), "7 days"],
    ["MAIL_SERVER", "trial", JSON.stringify(BUDGET_MAIL_SERVER), "15 minutes"],
  ] as const;
  let tried = "";
  for (const [name, slot, value, lasts] of slots) {
    tried = uuidv7();
    const sealed = await t.db.withSystem("budget", {}, (tx) =>
      encryption.encrypt(tx, null, value, secretAad(name, tried)),
    );
    await t.query(
      "admin",
      `INSERT INTO ops.secret_values (id, name, slot, sealed, expires_at)
       VALUES ($1, $2, $3, $4, now() + $5::interval)`,
      [tried, name, slot, sealed, lasts],
    );
  }
  const trial = uuidv7();
  await t.query(
    "admin",
    `INSERT INTO ops.mail_trials (id, person_id, value_id, state, code_hash, expires_at)
     VALUES ($1, $2, $3, 'sent', $4, now() + interval '15 minutes')`,
    [
      trial,
      key("operator"),
      tried,
      encryption.blindIndex(...mailTrialCodeInput(trial, "12345678")),
    ],
  );
}

/** "Aftonen" as seeded (P3.23 part B): in the repertoire, with its sheet music. */
const resetWork = async () => {
  await t.query(
    "admin",
    "UPDATE repertoire_works SET archived_at = NULL, minutes = 4 WHERE id = $1",
    [ids.work],
  );
  await t.query(
    "admin",
    `INSERT INTO repertoire_work_documents (club_id, work_id, document_id)
     SELECT $1, $2, $3 WHERE NOT EXISTS
       (SELECT FROM repertoire_work_documents WHERE work_id = $2 AND document_id = $3)`,
    [key("smf"), ids.work, ids.sheet],
  );
};

/** The public page's cached answers are old at the next request (P3.11). */
async function resetPublicPage(): Promise<void> {
  const valkey = new Redis(process.env.VALKEY_URL ?? "redis://127.0.0.1:6379");
  await valkey.incr(publicSiteVersionKey(key("svk")));
  await valkey.quit();
}

/** One of Erik's published posts, with a picture of Elsa (P3.11 part B). */
const POST_SLUG = "budget-1";
const publicPost = { id: "", picture: "" };
let edits = 0;
let visitors = 0;

/**
 * Erik's posts of F2017 (P3.11 part B), published in the past hours
 * `from`..`to`, each about Elsa and Maja and with a picture of Elsa.
 */
async function addPublicPosts(from: number, to: number): Promise<void> {
  // Their history is left out: the budget of the club's own history follows the demo.
  const history = async (on: boolean) => {
    for (const table of [
      "public_posts",
      "public_post_mentions",
      "public_pictures",
      "public_picture_people",
    ]) {
      await t.query(
        "admin",
        `ALTER TABLE ${table} ${on ? "ENABLE" : "DISABLE"} TRIGGER record_history_insert`,
      );
    }
  };
  await history(false);
  const [club, team] = [key("svk"), key("svk-f2017")];
  await t.query(
    "admin",
    `WITH p AS (
       INSERT INTO public_posts (id, club_id, group_id, kind, title, body, author_person_id,
         status, submitted_as, submitted_at, published_at, slug)
       SELECT uuidv7(), $1, $2, 'blog', 'Budget ' || n, $3, $4, 'published', 'group', now(),
         now() - interval '5 days' - n * interval '1 hour', 'budget-' || n
       FROM generate_series($7::int, $8::int) n RETURNING id),
     m AS (
       INSERT INTO public_post_mentions (club_id, post_id, token, person_id)
       SELECT $1, p.id, who, who FROM p, unnest(ARRAY[$5, $6]::uuid[]) who),
     i AS (
       INSERT INTO public_pictures (id, club_id, purpose, post_id, content_type, size, status,
         width, height, visibility, recognisable, alt)
       SELECT uuidv7(), $1, 'post', p.id, 'image/jpeg', 1000, 'ready', 1600, 900, 'shown',
         'picked', 'Budget' FROM p RETURNING id)
     INSERT INTO public_picture_people (club_id, picture_id, person_id) SELECT $1, i.id, $5 FROM i`,
    [
      club,
      team,
      `${mentionToken(key("elsa"))} och ${mentionToken(key("maja"))}`,
      key("erik"),
      key("elsa"),
      key("maja"),
      from,
      to,
    ],
  );
  // As many for the team, the section and the club (P3.29). From the start
  // enough to fill a page of each: a full page is compared with a full page.
  const PAGES = 63;
  await t.query(
    "admin",
    `WITH p AS (
       INSERT INTO public_posts (id, club_id, group_id, kind, title, body, author_person_id,
         status, submitted_as, submitted_at, published_at, reach, section_group_id)
       SELECT uuidv7(), $1, $2, 'blog', 'Budget ' || n, 'Budget', $3, 'published', 'group', now(),
         now() - interval '9 days' - n * interval '1 hour',
         (ARRAY['group', 'section', 'club'])[1 + n % 3],
         CASE WHEN n % 3 = 1 THEN (SELECT parent_group_id FROM groups WHERE id = $2) END
       FROM generate_series($4::int, $5::int) n RETURNING id),
     i AS (
       INSERT INTO public_pictures (id, club_id, purpose, post_id, content_type, size, status,
         width, height, visibility, recognisable, alt)
       SELECT uuidv7(), $1, 'post', p.id, 'image/jpeg', 1000, 'ready', 1600, 900, 'shown',
         'picked', 'Budget' FROM p RETURNING id)
     INSERT INTO public_picture_people (club_id, picture_id, person_id) SELECT $1, i.id, $6 FROM i`,
    [club, team, key("erik"), from === 1 ? 1 : PAGES + 1, Math.max(to, PAGES), key("elsa")],
  );
  await history(true);
}

/** Johan's post in Herr senior as he, or whoever reads it, finds it. */
const resetWaitingPost = (status: "draft" | "waiting") => async () => {
  await t.query(
    "admin",
    `UPDATE public_posts SET status = $2, approved_at = NULL, approved_by_person_id = NULL,
       waiting_reason = CASE WHEN $2 = 'waiting' THEN 'needs_approval' END WHERE id = $1`,
    [DEMO_POST_IDS.waitingSenior, status],
  );
};
/** The post and its picture as visitors see them, after the writes below. */
const resetShownPost = async () => {
  await t.query(
    "admin",
    `UPDATE public_posts SET status = 'published', pending = NULL, waiting_reason = NULL,
       reach = 'public', wanted_reach = NULL WHERE id = $1`,
    [publicPost.id],
  );
  await t.query(
    "admin",
    `UPDATE public_pictures SET status = 'ready', visibility = 'shown', held_reason = NULL,
       held_at = NULL, version = 1, width = 1600, height = 900 WHERE id = $1`,
    [publicPost.picture],
  );
  await resetPublicPage();
};
const resetPostPicture = (status: "uploading" | "ready") => async () => {
  await t.query("admin", "UPDATE public_pictures SET status = $2 WHERE id = $1", [
    publicPost.picture,
    status,
  ]);
};

/**
 * The forum (P3.42 part B): a question of somebody else's with many answers, a
 * wish, and Erik's own question with an answer of his and one of Sara's.
 */
const FORUM = {
  id: "",
  ...{ thread: uuidv7(), theirs: uuidv7(), wish: uuidv7(), asked: uuidv7(), answer: uuidv7() },
  ...{ mine: uuidv7(), hidden: uuidv7(), report: uuidv7(), picture: uuidv7(), news: uuidv7() },
  ...{ decision: uuidv7(), objection: uuidv7(), shutOut: uuidv7(), muted: uuidv7() },
};
const FORUM_TEXT = "Hur ser man vilka som har svarat på en träning?";
const forumPost = (over: object = {}) => ({
  clientId: uuidv7(),
  clubId: key("svk"),
  body: FORUM_TEXT,
  ...over,
});
const forumGround = { ground: "person", reason: "Den nämner en medlem." };
/** What the cases below wrote, deleted or decided: as it was. */
const forgetForumWrites = async () => {
  await t.query(
    "admin",
    `BEGIN; SET LOCAL session_replication_role = replica;
     ${["posts", "threads", "votes", "reports", "decisions", "muted_authors", "pictures"]
       .map((x) => `DELETE FROM forum_${x} WHERE created_at > '${measuringSince}';`)
       .join("\n")}
     DELETE FROM forum_votes WHERE thread_id = '${FORUM.wish}' AND person_id = '${key("erik")}';
     UPDATE forum_threads SET helped_post_id = NULL, helped_at = NULL, looked_at = NULL, replies = 2
       WHERE id = '${FORUM.asked}';
     UPDATE forum_threads SET votes = 0 WHERE id = '${FORUM.wish}';
     UPDATE forum_threads SET looked_at = NULL WHERE id = '${FORUM.thread}';
     UPDATE forum_posts SET deleted_at = NULL, hidden_at = NULL, hidden_ground = NULL,
         body = 'Budget', author_person_id = '${key("erik")}', from_club_id = '${key("svk")}'
       WHERE id = '${FORUM.mine}';
     UPDATE forum_posts SET hidden_at = NULL, hidden_ground = NULL WHERE id = '${FORUM.theirs}';
     UPDATE forum_posts SET hidden_at = now(), hidden_ground = 'person' WHERE id = '${FORUM.hidden}';
     DELETE FROM forum_posts WHERE id = '${FORUM.news}';
     DELETE FROM forum_threads WHERE id = '${FORUM.news}';
     INSERT INTO forum_threads (id, forum_id, kind, created_at, last_post_at)
       VALUES ('${FORUM.news}', '${FORUM.id}', 'news', '2026-01-01', '2026-01-01');
     INSERT INTO forum_posts (id, thread_id, forum_id, by_operator, client_id, title, body, created_at)
       VALUES ('${FORUM.news}', '${FORUM.news}', '${FORUM.id}', true, uuidv7(), 'Budget', 'Budget',
         '2026-01-01');
     UPDATE forum_reports SET outcome = NULL, closed_at = NULL, closed_by_person_id = NULL
       WHERE id = '${FORUM.report}';
     UPDATE forum_decisions SET ended_at = NULL, answered_at = NULL, answer = NULL,
         answered_by_person_id = NULL WHERE id IN ('${FORUM.objection}', '${FORUM.shutOut}');
     UPDATE forum_decisions SET objected_at = NULL, objection = NULL WHERE id = '${FORUM.decision}';
     UPDATE forum_pictures SET status = 'uploading' WHERE id = '${FORUM.picture}';
     INSERT INTO forum_muted_authors (id, person_id, muted_person_id, created_at)
       VALUES ('${FORUM.muted}', '${key("erik")}', '${key("mats")}', '2026-01-01')
       ON CONFLICT DO NOTHING;
     DELETE FROM forum_clubs WHERE open_to_club_id = '${key("ikn")}';
     DELETE FROM audit.events WHERE action LIKE 'forum.%' AND created_at > '${measuringSince}';
     DELETE FROM ops.operator_actions WHERE action LIKE 'forum.%' AND created_at > '${measuringSince}';
     DELETE FROM history.record_changes
       WHERE table_name LIKE 'public.forum%' AND changed_at > '${measuringSince}';
     WITH e AS (DELETE FROM outbox.events
       WHERE type LIKE 'forum.%' AND created_at > '${measuringSince}' RETURNING id)
     DELETE FROM graphile_worker._private_jobs WHERE payload->>'eventId' IN (SELECT id::text FROM e);
     COMMIT`,
  );
};
/**
 * `threads` more in the forum, the long one's `answers`, and as many of Erik's
 * own, of what he hides and of what waits for the moderators. Without triggers
 * (the numbers are written here), and long ago: a day has its limits.
 */
async function addForumData(threads: number, answers: number, own: number): Promise<void> {
  const [erik, svk] = [key("erik"), key("svk")];
  await t.query(
    "admin",
    `BEGIN; SET LOCAL session_replication_role = replica;
     CREATE TEMP TABLE forum_people ON COMMIT DROP AS
       SELECT person_id AS id, club_id, row_number() OVER (ORDER BY person_id)::int AS n
       FROM (SELECT DISTINCT ON (person_id) person_id, club_id FROM club_memberships
         WHERE status = 'active' AND person_id <> '${erik}' ORDER BY person_id) p LIMIT 2000;
     CREATE TEMP TABLE forum_new ON COMMIT DROP AS
       SELECT uuidv7(make_interval(mins => -(5000 + g.n))) AS id, uuidv7(make_interval(mins => -(4900 + g.n))) AS answer, g.n,
         CASE g.n % 3 WHEN 0 THEN 'wish' ELSE 'question' END AS kind,
         now() - make_interval(mins => 5000 + g.n) AS at, p.id AS person, p.club_id
       FROM generate_series(1, ${threads}) g(n)
       JOIN forum_people p ON p.n = 1 + g.n % (SELECT count(*) FROM forum_people);
     INSERT INTO forum_threads (id, forum_id, kind, replies, votes, last_post_at, created_at,
         helped_post_id, helped_at)
       SELECT id, '${FORUM.id}', kind, 1, CASE kind WHEN 'wish' THEN n % 97 ELSE 0 END, at, at,
         CASE n % 3 WHEN 1 THEN answer END, CASE n % 3 WHEN 1 THEN at - interval '2 years' END
       FROM forum_new;
     INSERT INTO forum_posts (id, thread_id, forum_id, author_person_id, from_club_id, client_id,
         title, body, created_at)
       SELECT id, id, '${FORUM.id}'::uuid, person, club_id, uuidv7(), 'Träning ' || n, 'Budget', at
       FROM forum_new
       UNION ALL SELECT answer, id, '${FORUM.id}', person, club_id, uuidv7(), NULL, 'Budget svar', at
       FROM forum_new
       UNION ALL SELECT uuidv7(make_interval(mins => -(4320 + g.n))), '${FORUM.thread}', '${FORUM.id}',
         p.id, p.club_id, uuidv7(), NULL, 'Budget svar', now() - interval '3 days'
       FROM generate_series(1, ${answers}) g(n)
       JOIN forum_people p ON p.n = 1 + g.n % (SELECT count(*) FROM forum_people)
       UNION ALL SELECT uuidv7(make_interval(days => -n)), '${FORUM.thread}', '${FORUM.id}',
         '${erik}', '${svk}', uuidv7(), NULL, 'Budget mitt', now() - make_interval(days => n)
       FROM generate_series(3, ${own + 2}) n;
     INSERT INTO forum_votes (thread_id, person_id, created_at)
       SELECT f.id, p.id, f.at FROM forum_new f JOIN forum_people p ON p.n <= f.n % 97
       WHERE f.kind = 'wish' AND f.n <= 600;
     INSERT INTO forum_votes (thread_id, person_id, created_at)
       SELECT id, '${erik}', at FROM forum_new WHERE kind = 'wish' LIMIT ${own};
     INSERT INTO forum_muted_authors (person_id, muted_person_id, post_id, created_at)
       SELECT '${erik}', p.id, f.id, f.at FROM forum_people p JOIN forum_new f ON f.n = p.n
       WHERE p.id NOT IN ('${key("sara")}', '${key("mats")}') ORDER BY p.n DESC LIMIT ${own}
       ON CONFLICT DO NOTHING;
     INSERT INTO forum_reports (id, forum_id, post_id, about_person_id, reporter_person_id, ground,
         outcome, closed_at, closed_by_person_id, created_at)
       SELECT uuidv7(make_interval(mins => -(5000 + n))), '${FORUM.id}', id, person, '${erik}', CASE n % 9 WHEN 0 THEN 'child' ELSE 'other' END,
         CASE WHEN n % 2 = 0 THEN 'kept' END, CASE WHEN n % 2 = 0 THEN at END,
         CASE WHEN n % 2 = 0 THEN '${key("operator")}'::uuid END, at
       FROM forum_new WHERE n <= ${own * 4};
     INSERT INTO forum_decisions (forum_id, kind, post_id, person_id, ground, reason,
         made_by_person_id, objection, objected_at, created_at)
       SELECT '${FORUM.id}'::uuid, 'hidden', id, person, 'other', 'Budget', '${key("volunteer")}'::uuid,
         CASE WHEN n % 2 = 0 THEN 'Budget' END, CASE WHEN n % 2 = 0 THEN at END, at
       FROM forum_new WHERE n <= ${own * 4}
       UNION ALL SELECT '${FORUM.id}', 'hidden', id, '${erik}', 'other', 'Budget',
         '${key("volunteer")}', NULL, NULL, at
       FROM forum_new WHERE n <= ${own};
     UPDATE forum_threads SET replies = (SELECT count(*) - 1 FROM forum_posts WHERE thread_id = '${FORUM.thread}')
       WHERE id = '${FORUM.thread}';
     COMMIT`,
  );
}
/** What the cases are about, then as much as fills a page. */
async function addForum(): Promise<void> {
  const [erik, sara, svk] = [key("erik"), key("sara"), key("svk")];
  const { rows } = await t.query<{ id: string }>(
    "admin",
    "SELECT id FROM forums WHERE kind = 'product'",
  );
  FORUM.id = rows[0]!.id;
  const post = (id: string, thread: string, by: string | null, title: string | null) =>
    `('${id}'::uuid, '${thread}'::uuid, '${FORUM.id}'::uuid, ${by ? `'${by}'::uuid, '${svk}'::uuid` : "NULL, NULL"},
      ${by === null}, uuidv7(), ${title ? `'${title}'` : "NULL"}, 'Budget', now() - interval '9 days')`;
  await t.query(
    "admin",
    `BEGIN; SET LOCAL session_replication_role = replica;
     INSERT INTO forum_threads (id, forum_id, kind, votes, last_post_at, created_at)
       SELECT id::uuid, '${FORUM.id}', kind, 0, now() - interval '9 days', now() - interval '9 days'
       FROM (VALUES ('${FORUM.thread}', 'question'), ('${FORUM.wish}', 'wish'),
         ('${FORUM.asked}', 'question'), ('${FORUM.news}', 'news')) v (id, kind);
     INSERT INTO forum_posts (id, thread_id, forum_id, author_person_id, from_club_id, by_operator,
         client_id, title, body, created_at) VALUES
       ${[
         post(FORUM.thread, FORUM.thread, sara, "Budget"),
         post(FORUM.theirs, FORUM.thread, sara, null),
         post(FORUM.hidden, FORUM.thread, sara, null),
         post(FORUM.wish, FORUM.wish, sara, "Budget"),
         post(FORUM.asked, FORUM.asked, erik, "Budget"),
         post(FORUM.answer, FORUM.asked, sara, null),
         post(FORUM.mine, FORUM.asked, erik, null),
         post(FORUM.news, FORUM.news, null, "Budget"),
       ].join(",\n")};
     UPDATE forum_threads SET replies = 2, helped_post_id = '${FORUM.theirs}',
         helped_at = now() - interval '3 years' WHERE id = '${FORUM.thread}';
     UPDATE forum_threads SET replies = 2 WHERE id = '${FORUM.asked}';
     INSERT INTO forum_reports (id, forum_id, post_id, about_person_id, reporter_person_id, ground, created_at)
       VALUES ('${FORUM.report}', '${FORUM.id}', '${FORUM.theirs}', '${sara}', '${key("johan")}', 'other',
         now() - interval '9 days');
     INSERT INTO forum_decisions (id, forum_id, kind, post_id, person_id, ground, reason,
         made_by_person_id, objection, objected_at, until, created_at)
       SELECT id::uuid, '${FORUM.id}', kind, post::uuid, person::uuid, 'other', 'Budget',
         '${key("volunteer")}', objection, CASE WHEN objection IS NOT NULL THEN now() END, NULL,
         now() - interval '9 days'
       FROM (VALUES
         ('${FORUM.decision}', 'hidden', '${FORUM.mine}', '${erik}', NULL),
         ('${FORUM.objection}', 'hidden', '${FORUM.hidden}', '${sara}', 'Budget'),
         ('${FORUM.shutOut}', 'shut_out', NULL, '${key("petra")}', NULL)) v (id, kind, post, person, objection);
     INSERT INTO forum_pictures (id, forum_id, uploaded_by_person_id, content_type, size, created_at)
       VALUES ('${FORUM.picture}', '${FORUM.id}', '${erik}', 'image/webp', 1000, now() - interval '9 days');
     COMMIT`,
  );
  await addForumData(200, 60, 30);
  await addSubjects();
}

/**
 * Forums on other subjects (part C1): one that Erik moderates with Sara, one he
 * is a member of, one by approval he is not in, and one he is asked to moderate.
 */
const SUBJECT = {
  ...{ own: uuidv7(), member: uuidv7(), other: uuidv7(), asked: uuidv7(), left: uuidv7() },
  ...{ thread: uuidv7(), memberRow: uuidv7(), request: uuidv7(), report: uuidv7() },
  ...{ objection: uuidv7(), removed: uuidv7(), hidden: uuidv7(), naming: uuidv7() },
  ...{ invitation: uuidv7(), openThread: uuidv7(), memberThread: uuidv7(), ended: uuidv7() },
  /** In the chat of Erik's (part C2): the one he has read as far as. */
  message: uuidv7(),
};
/** Everything as it was, without triggers: the numbers and the rows the cases move. */
const forgetSubjectWrites = async () => {
  await forgetForumWrites();
  const [erik, sara, johan, svk] = [key("erik"), key("sara"), key("johan"), key("svk")];
  await t.query(
    "admin",
    `BEGIN; SET LOCAL session_replication_role = replica;
     ${["members", "requests", "namings", "invitations"]
       .map((x) => `DELETE FROM forum_${x} WHERE created_at > '${measuringSince}';`)
       .join("\n")}
     DELETE FROM forums WHERE created_at > '${measuringSince}';
     UPDATE forums SET subjects_on = true WHERE kind = 'product';
     INSERT INTO forums (id, kind, name, description, entry, opened_at, created_at, members, moderators)
       SELECT id::uuid, 'subject', name, 'Budget', entry, '2026-01-01', '2026-01-01', 2, 2 FROM (VALUES
         ('${SUBJECT.own}', 'Budget ett', 'approval'), ('${SUBJECT.member}', 'Budget två', 'open'),
         ('${SUBJECT.other}', 'Budget tre', 'approval'), ('${SUBJECT.asked}', 'Budget fyra', 'invitation'),
         ('${SUBJECT.left}', 'Budget fem', 'open')) v (id, name, entry)
       ON CONFLICT (id) DO UPDATE SET closed_at = NULL, closed_reason = NULL, closed_by_operator = false,
         name = excluded.name, description = excluded.description;
     INSERT INTO forum_members (id, forum_id, person_id, from_club_id, moderator, created_at)
       SELECT id::uuid, forum::uuid, person::uuid, '${svk}', moderator, '2026-01-01' FROM (VALUES
         ('${uuidv7()}', '${SUBJECT.own}', '${erik}', true), ('${uuidv7()}', '${SUBJECT.own}', '${sara}', true),
         ('${SUBJECT.memberRow}', '${SUBJECT.own}', '${johan}', false),
         ('${uuidv7()}', '${SUBJECT.member}', '${erik}', false), ('${uuidv7()}', '${SUBJECT.member}', '${sara}', true),
         ('${uuidv7()}', '${SUBJECT.other}', '${sara}', true), ('${uuidv7()}', '${SUBJECT.asked}', '${sara}', true),
         ('${uuidv7()}', '${SUBJECT.left}', '${erik}', true), ('${uuidv7()}', '${SUBJECT.left}', '${sara}', true)
         ) v (id, forum, person, moderator)
       ON CONFLICT (person_id, forum_id) DO UPDATE SET moderator = excluded.moderator, concealed = false;
     INSERT INTO forum_requests (id, forum_id, person_id, from_club_id, created_at)
       VALUES ('${SUBJECT.request}', '${SUBJECT.own}', '${key("mats")}', '${svk}', '2026-01-01')
       ON CONFLICT (id) DO UPDATE SET refused_at = NULL;
     INSERT INTO forum_namings (id, forum_id, person_id, from_club_id, created_at)
       VALUES ('${SUBJECT.naming}', '${SUBJECT.asked}', '${erik}', '${svk}', '2026-01-01'),
         ('${SUBJECT.removed}', '${SUBJECT.own}', '${key("anna")}', '${svk}', '2026-01-01')
       ON CONFLICT DO NOTHING;
     INSERT INTO forum_invitations (id, forum_id, invited_club_id, created_at)
       VALUES ('${SUBJECT.invitation}', '${SUBJECT.other}', '${svk}', '2026-01-01')
       ON CONFLICT (id) DO UPDATE SET declined_at = NULL;
     INSERT INTO forum_threads (id, forum_id, kind, created_at, last_post_at)
       SELECT id::uuid, forum::uuid, 'conversation', now() - interval '9 days', now() - interval '9 days'
       FROM (VALUES ('${SUBJECT.thread}', '${SUBJECT.own}'), ('${SUBJECT.hidden}', '${SUBJECT.own}'),
         ('${SUBJECT.memberThread}', '${SUBJECT.member}')) v (id, forum)
       ON CONFLICT (id) DO UPDATE SET hidden = false, replies = 0;
     INSERT INTO forum_posts (id, thread_id, forum_id, author_person_id, from_club_id, client_id, title,
         body, created_at)
       SELECT id::uuid, id::uuid, forum::uuid, '${johan}', '${svk}', uuidv7(), 'Budget', 'Budget',
         now() - interval '9 days'
       FROM (VALUES ('${SUBJECT.thread}', '${SUBJECT.own}'), ('${SUBJECT.hidden}', '${SUBJECT.own}'),
         ('${SUBJECT.memberThread}', '${SUBJECT.member}')) v (id, forum)
       ON CONFLICT (id) DO UPDATE SET hidden_at = NULL, hidden_ground = NULL;
     UPDATE forum_posts SET hidden_at = now(), hidden_ground = 'person' WHERE id = '${SUBJECT.hidden}';
     INSERT INTO forum_reports (id, forum_id, post_id, about_person_id, ground, to_operators, created_at)
       VALUES ('${SUBJECT.report}', '${SUBJECT.own}', '${SUBJECT.thread}', '${johan}', 'other', false,
         now() - interval '9 days')
       ON CONFLICT (id) DO UPDATE SET outcome = NULL, closed_at = NULL, closed_by_person_id = NULL;
     INSERT INTO forum_decisions (id, forum_id, kind, post_id, person_id, ground, reason, by_operator,
         to_operators, made_by_person_id, objection, objected_at, created_at)
       VALUES ('${SUBJECT.objection}', '${SUBJECT.own}', 'hidden', '${SUBJECT.hidden}', '${johan}', 'other',
         'Budget', false, false, '${sara}', 'Budget', now(), now() - interval '9 days')
       ON CONFLICT (id) DO UPDATE SET ended_at = NULL, answered_at = NULL, answer = NULL,
         answered_by_person_id = NULL;
     UPDATE forums SET chat_on = true WHERE id = '${SUBJECT.own}';
     INSERT INTO forum_threads (id, forum_id, kind, created_at, last_post_at)
       VALUES ('${SUBJECT.own}', '${SUBJECT.own}', 'chat', '2026-01-01', '2026-01-01') ON CONFLICT DO NOTHING;
     INSERT INTO forum_posts (id, thread_id, forum_id, author_person_id, from_club_id, client_id, body, created_at)
       VALUES ('${SUBJECT.message}', '${SUBJECT.own}', '${SUBJECT.own}', '${sara}', '${svk}', uuidv7(), 'Budget',
         now() - interval '9 days') ON CONFLICT DO NOTHING;
     DELETE FROM forum_chat_members WHERE person_id = '${johan}';
     INSERT INTO forum_chat_members (person_id, forum_id, read_to, created_at)
       VALUES ('${erik}', '${SUBJECT.own}', '${SUBJECT.message}', '2026-01-01')
       ON CONFLICT (person_id, forum_id) DO UPDATE SET read_to = excluded.read_to, notices = false, noticed = false;
     UPDATE forums f SET members = (SELECT count(*) FROM forum_members m WHERE m.forum_id = f.id),
         moderators = (SELECT count(*) FROM forum_members m WHERE m.forum_id = f.id AND m.moderator)
       WHERE f.id = ANY ('{${[SUBJECT.own, SUBJECT.member, SUBJECT.other, SUBJECT.asked, SUBJECT.left].join(",")}}');
     COMMIT`,
  );
};
/** The same, and then what a case needs besides. */
const subjectsWith = (sql: string) => async () => {
  await forgetSubjectWrites();
  await t.query("admin", `BEGIN; SET LOCAL session_replication_role = replica; ${sql}; COMMIT`);
};
/**
 * `forums` more with twenty activities, `members` in Erik's, with as many
 * threads, and what waits for its moderators.
 */
async function addSubjectData(forums: number, members: number): Promise<void> {
  const waiting = Math.ceil(members / 4);
  await t.query(
    "admin",
    `BEGIN; SET LOCAL session_replication_role = replica;
     CREATE TEMP TABLE forum_people ON COMMIT DROP AS
       SELECT person_id AS id, club_id, row_number() OVER (ORDER BY person_id DESC)::int AS n
       FROM (SELECT DISTINCT ON (person_id) person_id, club_id FROM club_memberships
         WHERE status = 'active' AND person_id <> ALL (ARRAY(SELECT person_id FROM forum_members))
         ORDER BY person_id) p LIMIT 2000;
     CREATE TEMP TABLE forum_new ON COMMIT DROP AS
       SELECT uuidv7(make_interval(mins => -(5000 + n))) AS id, n, now() - make_interval(mins => 5000 + n) AS at
       FROM generate_series(1, ${forums}) n;
     INSERT INTO forums (id, kind, name, description, activity, entry, opened_at, created_at, members, moderators)
       SELECT id, 'subject', 'Lag ' || n, 'Budget', CASE WHEN n % 21 > 0 THEN 'lagsport ' || n % 21 END,
         CASE n % 3 WHEN 0 THEN 'open' WHEN 1 THEN 'approval' ELSE 'invitation' END, at, at, 2, 2 FROM forum_new;
     INSERT INTO forum_members (forum_id, person_id, from_club_id, moderator, created_at)
       SELECT f.id, p.id, p.club_id, true, f.at FROM forum_new f
       JOIN forum_people p ON p.n IN (1 + f.n % 40, 41 + f.n % 40);
     INSERT INTO forum_members (forum_id, person_id, from_club_id, created_at)
       SELECT '${SUBJECT.own}'::uuid, id, club_id, now() - interval '9 days' FROM forum_people
       WHERE n > ${waiting} AND n <= ${members}
       UNION ALL SELECT '${SUBJECT.member}', id, club_id, now() - interval '9 days' FROM forum_people
       WHERE n <= ${members};
     INSERT INTO forum_requests (forum_id, person_id, from_club_id, created_at)
       SELECT '${SUBJECT.other}'::uuid, id, club_id, now() - interval '9 days' FROM forum_people WHERE n <= ${members}
       UNION ALL SELECT '${SUBJECT.own}', id, club_id, now() - interval '9 days' FROM forum_people
       WHERE n <= ${waiting} ON CONFLICT DO NOTHING;
     CREATE TEMP TABLE posts_new ON COMMIT DROP AS
       SELECT uuidv7(make_interval(mins => -(5000 + n))) AS id, n, now() - make_interval(mins => 5000 + n) AS at,
         (SELECT p.id FROM forum_people p WHERE p.n = 1 + g.n % (SELECT least(count(*), ${members}) FROM forum_people)) AS person,
         CASE n % 2 WHEN 0 THEN '${SUBJECT.own}'::uuid ELSE '${SUBJECT.member}'::uuid END AS forum
       FROM generate_series(1, ${members * 2}) g(n);
     INSERT INTO forum_threads (id, forum_id, kind, last_post_at, created_at)
       SELECT id, forum, 'conversation', at, at FROM posts_new;
     INSERT INTO forum_posts (id, thread_id, forum_id, author_person_id, from_club_id, client_id, title, body, created_at)
       SELECT n.id, n.id, n.forum, n.person, p.club_id, uuidv7(), 'Samtal ' || n.n, 'Budget', n.at
       FROM posts_new n JOIN forum_people p ON p.id = n.person;
     -- The chat (part C2): as many messages before and after the one Erik has read.
     INSERT INTO forum_posts (id, thread_id, forum_id, author_person_id, from_club_id, client_id, body, created_at)
       SELECT uuidv7(make_interval(mins => CASE g.n % 2 WHEN 0 THEN 1 + g.n ELSE -(5000 + g.n) END)),
         '${SUBJECT.own}'::uuid, '${SUBJECT.own}', p.id, p.club_id, uuidv7(), 'Budget', now() - interval '9 days'
       FROM generate_series(1, ${members * 4}) g(n)
       JOIN forum_people p ON p.n = 1 + g.n % (SELECT least(count(*), ${members}) FROM forum_people);
     INSERT INTO forum_chat_members (person_id, forum_id, created_at)
       SELECT person_id, forum_id, now() - interval '9 days' FROM forum_members
       WHERE forum_id = '${SUBJECT.own}' AND person_id <> '${key("johan")}' ON CONFLICT DO NOTHING;
     INSERT INTO forum_reports (forum_id, post_id, about_person_id, ground, to_operators, created_at,
         outcome, closed_at, closed_by_person_id)
       SELECT forum, id, person, 'other', false, at, CASE WHEN n % 4 = 0 THEN 'kept' END,
         CASE WHEN n % 4 = 0 THEN at END, CASE WHEN n % 4 = 0 THEN '${key("sara")}'::uuid END
       FROM posts_new WHERE n <= ${members} AND n % 2 = 0;
     INSERT INTO forum_decisions (forum_id, kind, post_id, person_id, ground, reason, by_operator, to_operators,
         made_by_person_id, objection, objected_at, created_at)
       SELECT forum, 'hidden', id, person, 'other', 'Budget', false, false, '${key("sara")}',
         CASE WHEN n % 4 = 0 THEN 'Budget' END, CASE WHEN n % 4 = 0 THEN at END, at
       FROM posts_new WHERE n <= ${members} AND n % 2 = 0;
     INSERT INTO forum_invitations (id, forum_id, invited_club_id, declined_at, created_at)
       SELECT uuidv7(interval '-9 days'), '${SUBJECT.own}'::uuid, id, CASE WHEN created_at > now() THEN now() END, now() - interval '9 days'
       FROM clubs WHERE id NOT IN ('${key("svk")}', '${key("fil")}', '${key("lbtk")}') ORDER BY id LIMIT ${waiting}
       ON CONFLICT DO NOTHING;
     INSERT INTO forum_invitations (id, forum_id, invited_club_id, created_at)
       SELECT uuidv7(interval '-9 days'), id, '${key("fil")}', at FROM forum_new WHERE n % 3 = 2 LIMIT ${waiting};
     COMMIT`,
  );
}
async function addSubjects(): Promise<void> {
  await t.query("admin", "INSERT INTO forum_clubs (forum_id, open_to_club_id) VALUES ($1, $2)", [
    ...[FORUM.id, key("lbtk")],
  ]);
  measuringSince = new Date().toISOString();
  await forgetSubjectWrites();
  // More than a page of each, so that the pages are full from the start.
  await addSubjectData(240, 240);
}

/**
 * The chat for a forum's members (part C2): from the thread's own index and
 * one's own place in it, however much is written there.
 */
const FORUM_CHAT_CASES: Case[] = [
  {
    route: "GET /api/v1/forums/{forumId}/chat/messages",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/forums/${SUBJECT.own}/chat/messages`,
    // 2 statements, 1279→1374 pages.
    statements: 2,
    pages: 1550,
  },
  {
    route: "GET /api/v1/forums/{forumId}/chat/messages (earlier)",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/forums/${SUBJECT.own}/chat/messages?cursor=${SUBJECT.message}`,
    // 2 statements, 1269→1415 pages.
    statements: 2,
    pages: 1600,
  },
  {
    route: "GET /api/v1/forums/{forumId}/chat/messages (to catch up)",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/forums/${SUBJECT.own}/chat/messages?after=${SUBJECT.message}`,
    // 2 statements, 1257→1416 pages.
    statements: 2,
    pages: 1600,
  },
  {
    route: "POST /api/v1/forums/{forumId}/chat/messages",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/forums/${SUBJECT.own}/chat/messages`,
    body: () => ({ clientId: uuidv7(), body: "Budget" }),
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetSubjectWrites,
    // 7 statements, 456→572 pages.
    statements: 7,
    pages: 640,
  },
  {
    route: "PUT /api/v1/forums/{forumId}/chat/read",
    persona: "erik",
    method: "PUT",
    url: () => `/api/v1/forums/${SUBJECT.own}/chat/read`,
    body: () => ({ messageId: SUBJECT.message }),
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetSubjectWrites,
    // 2 statements, 140→180 pages.
    statements: 2,
    pages: 205,
  },
  {
    route: "PUT /api/v1/forums/{forumId}/chat/notices",
    persona: "erik",
    method: "PUT",
    url: () => `/api/v1/forums/${SUBJECT.own}/chat/notices`,
    body: () => ({ on: true }),
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetSubjectWrites,
    // 2 statements, 102→129 pages.
    statements: 2,
    pages: 150,
  },
  {
    route: "PUT /api/v1/forums/{forumId}/chat/membership",
    persona: "johan",
    method: "PUT",
    url: () => `/api/v1/forums/${SUBJECT.own}/chat/membership`,
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetSubjectWrites,
    // 4 statements, 227→270 pages.
    statements: 4,
    pages: 310,
  },
  {
    route: "DELETE /api/v1/forums/{forumId}/chat/membership",
    persona: "erik",
    method: "DELETE",
    url: () => `/api/v1/forums/${SUBJECT.own}/chat/membership`,
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetSubjectWrites,
    // 2 statements, 72→92 pages.
    statements: 2,
    pages: 110,
  },
  {
    route: "PUT /api/v1/forums/{forumId}/chat",
    persona: "erik",
    method: "PUT",
    url: () => `/api/v1/forums/${SUBJECT.own}/chat`,
    body: () => ({ on: false }),
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetSubjectWrites,
    // 4 statements, 162→188 pages.
    statements: 4,
    pages: 215,
  },
];

/**
 * The forum (P3.42 part B): from the forum's own indexes and the post, never
 * from all that is written; the numbers of answers and votes are kept.
 */
const FORUM_CASES: Case[] = [
  {
    route: "GET /api/v1/me/forums",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/me/forums`,
    statements: 1,
    pages: 250,
  },
  {
    route: "GET /api/v1/forums/{forumId}/threads",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/forums/${FORUM.id}/threads`,
    statements: 2,
    pages: 1030,
  },
  {
    route: "GET /api/v1/forums/{forumId}/threads (wishes by votes)",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/forums/${FORUM.id}/threads?kind=wish&sort=votes`,
    statements: 2,
    pages: 1220,
  },
  {
    route: "GET /api/v1/forums/{forumId}/search",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/forums/${FORUM.id}/search?q=budget`,
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    statements: 2,
    pages: 1060,
  },
  {
    route: "GET /api/v1/forums/{forumId}/search (alike)",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/forums/${FORUM.id}/search?alike=1&q=${encodeURIComponent(FORUM_TEXT)}`,
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    statements: 2,
    pages: 1000,
  },
  {
    route: "GET /api/v1/forum-threads/{threadId}",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/forum-threads/${FORUM.thread}`,
    statements: 5,
    pages: 1380,
  },
  {
    route: "GET /api/v1/me/forum-posts",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/me/forum-posts`,
    statements: 1,
    pages: 340,
  },
  {
    route: "GET /api/v1/me/forum-decisions",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/me/forum-decisions`,
    statements: 1,
    pages: 140,
  },
  {
    route: "GET /api/v1/me/forum-hidden-authors",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/me/forum-hidden-authors`,
    statements: 1,
    pages: 980,
  },
  {
    route: "POST /api/v1/forums/{forumId}/threads",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/forums/${FORUM.id}/threads`,
    body: () => forumPost({ kind: "question", title: "Budget" }),
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetForumWrites,
    statements: 7,
    pages: 420,
  },
  {
    route: "POST /api/v1/forum-threads/{threadId}/posts",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/forum-threads/${FORUM.thread}/posts`,
    body: () => forumPost(),
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetForumWrites,
    statements: 8,
    pages: 460,
  },
  {
    route: "PUT /api/v1/forum-threads/{threadId}/vote",
    persona: "erik",
    method: "PUT",
    url: () => `/api/v1/forum-threads/${FORUM.wish}/vote`,
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetForumWrites,
    statements: 3,
    pages: 270,
  },
  {
    route: "DELETE /api/v1/forum-threads/{threadId}/vote",
    persona: "erik",
    method: "DELETE",
    url: () => `/api/v1/forum-threads/${FORUM.wish}/vote`,
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetForumWrites,
    statements: 2,
    pages: 90,
  },
  {
    route: "PUT /api/v1/forum-threads/{threadId}/helped",
    persona: "erik",
    method: "PUT",
    url: () => `/api/v1/forum-threads/${FORUM.asked}/helped`,
    body: () => ({ postId: FORUM.answer }),
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetForumWrites,
    statements: 4,
    pages: 250,
  },
  {
    route: "PATCH /api/v1/forum-posts/{postId}",
    persona: "erik",
    method: "PATCH",
    url: () => `/api/v1/forum-posts/${FORUM.mine}`,
    body: () => ({ body: "Budget igen" }),
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetForumWrites,
    statements: 5,
    pages: 200,
  },
  {
    route: "DELETE /api/v1/forum-posts/{postId}",
    persona: "erik",
    method: "DELETE",
    url: () => `/api/v1/forum-posts/${FORUM.mine}`,
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetForumWrites,
    statements: 4,
    pages: 190,
  },
  {
    route: "POST /api/v1/forum-posts/{postId}/reports",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/forum-posts/${FORUM.theirs}/reports`,
    body: () => ({ ground: "other" }),
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetForumWrites,
    statements: 6,
    pages: 290,
  },
  {
    route: "PUT /api/v1/forum-posts/{postId}/hidden-author",
    persona: "erik",
    method: "PUT",
    url: () => `/api/v1/forum-posts/${FORUM.theirs}/hidden-author`,
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetForumWrites,
    statements: 2,
    pages: 150,
  },
  {
    route: "DELETE /api/v1/me/forum-hidden-authors/{hiddenAuthorId}",
    persona: "erik",
    method: "DELETE",
    url: () => `/api/v1/me/forum-hidden-authors/${FORUM.muted}`,
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetForumWrites,
    statements: 1,
    pages: 20,
  },
  {
    route: "POST /api/v1/me/forum-decisions/{decisionId}/objection",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/me/forum-decisions/${FORUM.decision}/objection`,
    body: () => ({ body: "Budget" }),
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetForumWrites,
    statements: 3,
    pages: 100,
  },
  {
    route: "POST /api/v1/forums/{forumId}/pictures",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/forums/${FORUM.id}/pictures`,
    body: () => ({ contentType: "image/webp", size: 1000 }),
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetForumWrites,
    statements: 4,
    pages: 180,
  },
  {
    route: "POST /api/v1/forum-pictures/{forumPictureId}/uploaded",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/forum-pictures/${FORUM.picture}/uploaded`,
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetForumWrites,
    statements: 3,
    pages: 60,
  },
  {
    route: "GET /api/v1/ops/forum",
    persona: "operator",
    method: "GET",
    url: () => `/api/v1/ops/forum`,
    mfa: true,
    statements: 1,
    pages: 130,
  },
  {
    route: "GET /api/v1/ops/forum/clubs",
    persona: "operator",
    method: "GET",
    url: () => `/api/v1/ops/forum/clubs?q=load`,
    mfa: true,
    statements: 2,
    pages: 30,
  },
  {
    route: "PUT /api/v1/ops/forum/clubs/{clubId}",
    persona: "operator",
    method: "PUT",
    url: () => `/api/v1/ops/forum/clubs/${key("ikn")}`,
    body: () => ({ ...supportNote, tries: true }),
    mfa: true,
    reset: forgetForumWrites,
    statements: 4,
    pages: 80,
  },
  {
    route: "PATCH /api/v1/ops/forum",
    persona: "operator",
    method: "PATCH",
    url: () => `/api/v1/ops/forum`,
    body: () => ({ reach: "clubs", reason: supportNote.reason }),
    mfa: true,
    reset: forgetForumWrites,
    statements: 2,
    pages: 130,
  },
  {
    route: "GET /api/v1/ops/forum/reports",
    persona: "operator",
    method: "GET",
    url: () => `/api/v1/ops/forum/reports`,
    mfa: true,
    statements: 3,
    pages: 1790,
  },
  {
    route: "GET /api/v1/ops/forum/reports (closed)",
    persona: "operator",
    method: "GET",
    url: () => `/api/v1/ops/forum/reports?closed=1`,
    mfa: true,
    statements: 3,
    pages: 1530,
  },
  {
    route: "POST /api/v1/ops/forum/reports/{reportId}/close",
    persona: "operator",
    method: "POST",
    url: () => `/api/v1/ops/forum/reports/${FORUM.report}/close`,
    mfa: true,
    reset: forgetForumWrites,
    statements: 4,
    pages: 90,
  },
  {
    route: "POST /api/v1/ops/forum/posts/{postId}/hide",
    persona: "operator",
    method: "POST",
    url: () => `/api/v1/ops/forum/posts/${FORUM.theirs}/hide`,
    body: () => forumGround,
    mfa: true,
    reset: forgetForumWrites,
    statements: 9,
    pages: 230,
  },
  {
    route: "POST /api/v1/ops/forum/posts/{postId}/show",
    persona: "operator",
    method: "POST",
    url: () => `/api/v1/ops/forum/posts/${FORUM.hidden}/show`,
    mfa: true,
    reset: forgetForumWrites,
    statements: 7,
    pages: 120,
  },
  {
    route: "POST /api/v1/ops/forum/posts/{postId}/shut-out",
    persona: "operator",
    method: "POST",
    url: () => `/api/v1/ops/forum/posts/${FORUM.theirs}/shut-out`,
    body: () => ({ ...forumGround, days: 7 }),
    mfa: true,
    reset: forgetForumWrites,
    statements: 6,
    pages: 150,
  },
  {
    route: "GET /api/v1/ops/forum/decisions",
    persona: "operator",
    method: "GET",
    url: () => `/api/v1/ops/forum/decisions`,
    mfa: true,
    statements: 3,
    pages: 2040,
  },
  {
    route: "GET /api/v1/ops/forum/decisions (objections)",
    persona: "operator",
    method: "GET",
    url: () => `/api/v1/ops/forum/decisions?objections=1`,
    mfa: true,
    statements: 3,
    pages: 1580,
  },
  {
    route: "POST /api/v1/ops/forum/decisions/{decisionId}/answer",
    persona: "operator",
    method: "POST",
    url: () => `/api/v1/ops/forum/decisions/${FORUM.objection}/answer`,
    body: () => ({ outcome: "undone", answer: "Budget" }),
    mfa: true,
    reset: forgetForumWrites,
    statements: 7,
    pages: 160,
  },
  {
    route: "POST /api/v1/ops/forum/decisions/{decisionId}/end",
    persona: "operator",
    method: "POST",
    url: () => `/api/v1/ops/forum/decisions/${FORUM.shutOut}/end`,
    mfa: true,
    reset: forgetForumWrites,
    statements: 4,
    pages: 70,
  },
  {
    route: "GET /api/v1/ops/forum/answers",
    persona: "operator",
    method: "GET",
    url: () => `/api/v1/ops/forum/answers`,
    mfa: true,
    statements: 2,
    pages: 1460,
  },
  {
    route: "POST /api/v1/ops/forum/answers/{threadId}",
    persona: "operator",
    method: "POST",
    url: () => `/api/v1/ops/forum/answers/${FORUM.thread}`,
    body: () => ({ outcome: "right" }),
    mfa: true,
    reset: forgetForumWrites,
    statements: 3,
    pages: 90,
  },
  {
    route: "POST /api/v1/ops/forum/posts",
    persona: "operator",
    method: "POST",
    url: () => `/api/v1/ops/forum/posts`,
    body: () => ({ clientId: uuidv7(), title: "Budget", body: "Budget" }),
    mfa: true,
    reset: forgetForumWrites,
    statements: 7,
    pages: 110,
  },
  {
    route: "PATCH /api/v1/ops/forum/posts/{postId}",
    persona: "operator",
    method: "PATCH",
    url: () => `/api/v1/ops/forum/posts/${FORUM.news}`,
    body: () => ({ title: "Budget", body: "Budget igen" }),
    mfa: true,
    reset: forgetForumWrites,
    statements: 4,
    pages: 100,
  },
  {
    route: "DELETE /api/v1/ops/forum/posts/{postId}",
    persona: "operator",
    method: "DELETE",
    url: () => `/api/v1/ops/forum/posts/${FORUM.news}`,
    mfa: true,
    reset: forgetForumWrites,
    statements: 5,
    pages: 170,
  },
  {
    route: "POST /api/v1/ops/forum/pictures",
    persona: "operator",
    method: "POST",
    url: () => `/api/v1/ops/forum/pictures`,
    body: () => ({ contentType: "image/webp", size: 1000 }),
    mfa: true,
    reset: forgetForumWrites,
    statements: 4,
    pages: 60,
  },
];

/** Forums on other subjects (P3.42 part C1): from the forum or the person's own rows. */
const SUBJECT_CASES: Case[] = [
  {
    route: "GET /api/v1/forums",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/forums`,
    // 2 statements, 235→434 pages.
    statements: 2,
    pages: 560,
  },
  {
    route: "GET /api/v1/forums (by name)",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/forums?q=lag`,
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    // 2 statements, 155→362 pages.
    statements: 2,
    pages: 470,
  },
  {
    route: "GET /api/v1/forums (alike)",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/forums?alike=1&q=Budget`,
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    // 2 statements, 127→341 pages. At most the 50 newest invitations to one's clubs and a
    // hundred names are looked at (app.find_forums), and the larger data fills both.
    statements: 2,
    pages: 470,
    settled: 40,
  },
  {
    route: "GET /api/v1/forums/{forumId}",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/forums/${SUBJECT.own}`,
    // 2 statements, 308→229 pages.
    statements: 2,
    pages: 400,
  },
  {
    route: "GET /api/v1/forums/{forumId} (not a member)",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/forums/${SUBJECT.other}`,
    // 2 statements, 146→212 pages.
    statements: 2,
    pages: 280,
  },
  {
    route: "GET /api/v1/forums/{forumId}/threads (another subject)",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/forums/${SUBJECT.member}/threads`,
    // 2 statements, 711→882 pages.
    statements: 2,
    pages: 1120,
  },
  {
    route: "GET /api/v1/forums/{forumId}/search (another subject)",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/forums/${SUBJECT.member}/search?q=budget`,
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    // 2 statements, 1024→800 pages.
    statements: 2,
    pages: 1290,
  },
  {
    route: "GET /api/v1/forum-threads/{threadId} (another subject)",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/forum-threads/${SUBJECT.memberThread}`,
    // 5 statements, 284→361 pages.
    statements: 5,
    pages: 470,
  },
  {
    route: "POST /api/v1/forums/{forumId}/threads (another subject)",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/forums/${SUBJECT.member}/threads`,
    body: () => forumPost({ kind: "conversation", title: "Budget" }),
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetSubjectWrites,
    // 7 statements, 367→464 pages.
    statements: 7,
    pages: 590,
  },
  {
    route: "POST /api/v1/forum-threads/{threadId}/posts (another subject)",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/forum-threads/${SUBJECT.memberThread}/posts`,
    body: () => forumPost(),
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetSubjectWrites,
    // 8 statements, 390→489 pages.
    statements: 8,
    pages: 630,
  },
  {
    route: "POST /api/v1/forum-posts/{postId}/reports (another subject)",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/forum-posts/${SUBJECT.memberThread}/reports`,
    body: () => ({ ground: "spam" }),
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetSubjectWrites,
    // 6 statements, 222→327 pages.
    statements: 6,
    pages: 420,
  },
  {
    route: "PUT /api/v1/forums/{forumId}/membership",
    persona: "erik",
    method: "PUT",
    url: () => `/api/v1/forums/${SUBJECT.other}/membership`,
    body: () => ({ clubId: key("svk") }),
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetSubjectWrites,
    // 2 statements, 177→213 pages.
    statements: 2,
    pages: 280,
  },
  {
    route: "DELETE /api/v1/forums/{forumId}/membership",
    persona: "erik",
    method: "DELETE",
    url: () => `/api/v1/forums/${SUBJECT.member}/membership`,
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetSubjectWrites,
    // 2 statements, 87→99 pages.
    statements: 2,
    pages: 140,
  },
  {
    route: "POST /api/v1/forums/{forumId}/moderators/answer",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/forums/${SUBJECT.asked}/moderators/answer`,
    body: () => ({ accept: true }),
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetSubjectWrites,
    // 3 statements, 127→135 pages.
    statements: 3,
    pages: 180,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/forums",
    persona: "johan",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/forums`,
    body: () => ({ name: "Budget", description: "Budget", entry: "open" }),
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetSubjectWrites,
    // 2 statements, 140→154 pages.
    statements: 2,
    pages: 210,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/forum-moderators",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/forum-moderators`,
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    // 3 statements, 275→348 pages.
    statements: 3,
    pages: 450,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/forum-invitations",
    persona: "lars",
    method: "GET",
    url: () => `/api/v1/clubs/${key("fil")}/forum-invitations`,
    // 2 statements, 167→301 pages.
    statements: 2,
    pages: 390,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/forum-invitations/{invitationId}/decline",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/forum-invitations/${SUBJECT.invitation}/decline`,
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetSubjectWrites,
    // 2 statements, 81→111 pages.
    statements: 2,
    pages: 150,
  },
  {
    route: "PATCH /api/v1/forums/{forumId}",
    persona: "erik",
    method: "PATCH",
    url: () => `/api/v1/forums/${SUBJECT.own}`,
    body: () => ({ description: "Budget igen" }),
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetSubjectWrites,
    // 4 statements, 208→246 pages.
    statements: 4,
    pages: 320,
  },
  {
    route: "DELETE /api/v1/forums/{forumId}",
    persona: "erik",
    method: "DELETE",
    url: () => `/api/v1/forums/${SUBJECT.left}`,
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetSubjectWrites,
    // 3 statements, 203→226 pages.
    statements: 3,
    pages: 300,
  },
  {
    route: "POST /api/v1/forums/{forumId}/close",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/forums/${SUBJECT.own}/close`,
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetSubjectWrites,
    // 4 statements, 217→259 pages.
    statements: 4,
    pages: 340,
  },
  {
    route: "POST /api/v1/forums/{forumId}/moderators",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/forums/${SUBJECT.own}/moderators`,
    body: () => ({ memberId: SUBJECT.memberRow }),
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetSubjectWrites,
    // 4 statements, 199→220 pages.
    statements: 4,
    pages: 290,
  },
  {
    route: "DELETE /api/v1/forums/{forumId}/namings/{namingId}",
    persona: "erik",
    method: "DELETE",
    url: () => `/api/v1/forums/${SUBJECT.own}/namings/${SUBJECT.removed}`,
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetSubjectWrites,
    // 3 statements, 111→132 pages.
    statements: 3,
    pages: 180,
  },
  {
    route: "POST /api/v1/forums/{forumId}/moderators/step-down",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/forums/${SUBJECT.left}/moderators/step-down`,
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetSubjectWrites,
    // 3 statements, 159→164 pages.
    statements: 3,
    pages: 220,
  },
  {
    route: "GET /api/v1/forums/{forumId}/moderation",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/forums/${SUBJECT.own}/moderation`,
    // 2 statements, 249→340 pages.
    statements: 2,
    pages: 440,
  },
  {
    route: "GET /api/v1/forums/{forumId}/members",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/forums/${SUBJECT.own}/members`,
    // 2 statements, 555→671 pages.
    statements: 2,
    pages: 850,
  },
  {
    route: "POST /api/v1/forums/{forumId}/members/{memberId}/take-away",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/forums/${SUBJECT.own}/members/${SUBJECT.memberRow}/take-away`,
    body: () => forumGround,
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetSubjectWrites,
    // 4 statements, 204→225 pages.
    statements: 4,
    pages: 300,
  },
  {
    route: "GET /api/v1/forums/{forumId}/requests",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/forums/${SUBJECT.own}/requests`,
    // 2 statements, 559→674 pages.
    statements: 2,
    pages: 860,
  },
  {
    route: "POST /api/v1/forums/{forumId}/requests/{forumRequestId}/answer",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/forums/${SUBJECT.own}/requests/${SUBJECT.request}/answer`,
    body: () => ({ letIn: true }),
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetSubjectWrites,
    // 4 statements, 169→192 pages.
    statements: 4,
    pages: 250,
  },
  {
    route: "GET /api/v1/forums/{forumId}/invitations",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/forums/${SUBJECT.own}/invitations`,
    // 2 statements, 123→157 pages.
    statements: 2,
    pages: 210,
  },
  {
    route: "GET /api/v1/forums/{forumId}/clubs",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/forums/${SUBJECT.own}/clubs?q=if`,
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    // 2 statements, 130→167 pages.
    statements: 2,
    pages: 220,
  },
  {
    route: "POST /api/v1/forums/{forumId}/invitations",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/forums/${SUBJECT.own}/invitations`,
    body: () => ({ clubId: key("lbtk") }),
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetSubjectWrites,
    // 4 statements, 187→227 pages.
    statements: 4,
    pages: 300,
  },
  {
    route: "GET /api/v1/forums/{forumId}/reports",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/forums/${SUBJECT.own}/reports`,
    // 4 statements, 1363→1663 pages.
    statements: 4,
    pages: 2090,
  },
  {
    route: "GET /api/v1/forums/{forumId}/reports (closed)",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/forums/${SUBJECT.own}/reports?closed=1`,
    // 4 statements, 1363→1684 pages.
    statements: 4,
    pages: 2120,
  },
  {
    route: "POST /api/v1/forums/{forumId}/reports/{reportId}/close",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/forums/${SUBJECT.own}/reports/${SUBJECT.report}/close`,
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetSubjectWrites,
    // 5 statements, 250→307 pages.
    statements: 5,
    pages: 400,
  },
  {
    route: "POST /api/v1/forums/{forumId}/posts/{postId}/hide",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/forums/${SUBJECT.own}/posts/${SUBJECT.thread}/hide`,
    body: () => forumGround,
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetSubjectWrites,
    // 9 statements, 552→645 pages.
    statements: 9,
    pages: 820,
  },
  {
    route: "POST /api/v1/forums/{forumId}/posts/{postId}/show",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/forums/${SUBJECT.own}/posts/${SUBJECT.hidden}/show`,
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetSubjectWrites,
    // 7 statements, 427→512 pages.
    statements: 7,
    pages: 650,
  },
  {
    route: "POST /api/v1/forums/{forumId}/posts/{postId}/shut-out",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/forums/${SUBJECT.own}/posts/${SUBJECT.thread}/shut-out`,
    body: () => ({ ...forumGround, days: 7 }),
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetSubjectWrites,
    // 7 statements, 284→328 pages.
    statements: 7,
    pages: 420,
  },
  {
    route: "GET /api/v1/forums/{forumId}/decisions",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/forums/${SUBJECT.own}/decisions`,
    // 4 statements, 1454→1750 pages.
    statements: 4,
    pages: 2200,
  },
  {
    route: "GET /api/v1/forums/{forumId}/decisions (objections)",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/forums/${SUBJECT.own}/decisions?objections=1`,
    // 4 statements, 1467→1775 pages.
    statements: 4,
    pages: 2230,
  },
  {
    route: "POST /api/v1/forums/{forumId}/decisions/{decisionId}/answer",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/forums/${SUBJECT.own}/decisions/${SUBJECT.objection}/answer`,
    body: () => ({ outcome: "undone", answer: "Budget" }),
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetSubjectWrites,
    // 7 statements, 450→538 pages.
    statements: 7,
    pages: 690,
  },
  {
    route: "PUT /api/v1/ops/forum/subjects",
    persona: "operator",
    method: "PUT",
    url: () => `/api/v1/ops/forum/subjects`,
    body: () => ({ on: false, reason: supportNote.reason }),
    mfa: true,
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetSubjectWrites,
    // 3 statements, 51→50 pages.
    statements: 3,
    pages: 80,
  },
  {
    route: "GET /api/v1/ops/forum/subjects",
    persona: "operator",
    method: "GET",
    url: () => `/api/v1/ops/forum/subjects`,
    mfa: true,
    // 1 statement, 9→12 pages.
    // 1 statement, 9→11 pages.
    statements: 1,
    pages: 30,
  },
  {
    route: "POST /api/v1/ops/forum/subjects/{forumId}/close",
    persona: "operator",
    method: "POST",
    url: () => `/api/v1/ops/forum/subjects/${SUBJECT.own}/close`,
    body: () => ({ reason: "Budget" }),
    mfa: true,
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: forgetSubjectWrites,
    // 4 statements, 70→74 pages.
    statements: 4,
    pages: 110,
  },
  {
    route: "GET /api/v1/ops/forum/subjects/{forumId}/members",
    persona: "operator",
    method: "GET",
    url: () => `/api/v1/ops/forum/subjects/${SUBJECT.own}/members`,
    mfa: true,
    // 1 statement, 31→63 pages.
    // 1 statement, 31→68 pages.
    statements: 1,
    pages: 100,
  },
  {
    route: "POST /api/v1/forums/{forumId}/open",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/forums/${SUBJECT.own}/open`,
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: subjectsWith(`UPDATE forums SET closed_at = now() WHERE id = '${SUBJECT.own}'`),
    // 6 statements, 191→227 pages.
    statements: 6,
    pages: 300,
  },
  {
    route: "POST /api/v1/forums/{forumId}/decisions/{decisionId}/end",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/forums/${SUBJECT.own}/decisions/${SUBJECT.ended}/end`,
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: subjectsWith(
      `INSERT INTO forum_decisions (id, forum_id, kind, person_id, ground, reason, by_operator, to_operators,
         made_by_person_id, created_at)
       VALUES ('${SUBJECT.ended}', '${SUBJECT.own}', 'shut_out', '${key("mats")}', 'other', 'Budget', false,
         false, '${key("sara")}', now() - interval '9 days')
       ON CONFLICT (id) DO UPDATE SET ended_at = NULL`,
    ),
    // 4 statements, 225→275 pages.
    statements: 4,
    pages: 360,
  },
  {
    route: "POST /api/v1/ops/forum/subjects/{forumId}/open",
    persona: "operator",
    method: "POST",
    url: () => `/api/v1/ops/forum/subjects/${SUBJECT.own}/open`,
    mfa: true,
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: subjectsWith(
      `UPDATE forums SET closed_at = now(), closed_by_operator = true, closed_reason = 'Budget'
       WHERE id = '${SUBJECT.own}'`,
    ),
    // 4 statements, 71→74 pages.
    statements: 4,
    pages: 110,
  },
  {
    route: "POST /api/v1/ops/forum/subjects/{forumId}/moderators",
    persona: "operator",
    method: "POST",
    url: () => `/api/v1/ops/forum/subjects/${SUBJECT.own}/moderators`,
    body: () => ({ memberId: SUBJECT.memberRow }),
    mfa: true,
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    reset: subjectsWith(
      `UPDATE forum_members SET moderator = false WHERE forum_id = '${SUBJECT.own}';
       UPDATE forums SET moderators = 0 WHERE id = '${SUBJECT.own}'`,
    ),
    // 4 statements, 125→112 pages.
    statements: 4,
    pages: 170,
  },
];

const CASES: Case[] = [
  ...FORUM_CASES,
  ...FORUM_CHAT_CASES,
  ...SUBJECT_CASES,
  // Grant reports (P2.7): SVK's LOK report for this half-year, evaluated
  // again (a draft): the club's held sessions by its date index, who was
  // present, the people's data and memberships by key, one upsert.
  {
    route: "GET /api/v1/clubs/{clubId}/grants/report",
    persona: "anna",
    method: "GET",
    url: () => {
      const now = new Date();
      const period = `${now.getUTCFullYear()}-${now.getUTCMonth() < 6 ? 1 : 2}`;
      return `/api/v1/clubs/${key("svk")}/grants/report?pluginId=se.rf.lok&scheme=lok&period=${period}`;
    },
    statements: 15,
    // Which of the club's groups are for one occasion is read once (P3.39 C).
    pages: 480,
  },
  // Bookkeeping (P3.5, web): SVK's books as Sara (treasurer). Its year of
  // about thirty vouchers; each by the club's and the year's indexes.
  {
    route: "GET /api/v1/clubs/{clubId}/accounting/fiscal-years",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/accounting/fiscal-years`,
    // 2 statements, 6→6 pages.
    statements: 2,
    pages: 30,
  },
  // The next year and what no year covered (issue 69): what other modules'
  // rows without a voucher and dated outside the years say, by the club's own
  // partial indexes. Then a press with nothing to book, as most are.
  {
    route: "GET /api/v1/clubs/{clubId}/accounting/unbooked",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/accounting/unbooked`,
    // The years, and one question to every module: 28→25 pages.
    statements: 2,
    pages: 45,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/accounting/unbooked/book",
    persona: "sara",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/accounting/unbooked/book`,
    body: () => ({}),
    // With the lock on the settings and how long it waits for others: 31→28 pages.
    statements: 4,
    pages: 50,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/accounting/vouchers",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/accounting/vouchers?fiscalYearId=${ids.year}`,
    // a page of 50 with their totals by the year's index: 2 statements, 70→70 pages.
    // P3.8: the demo's cash desk vouchers (series K, lines with cost centres)
    // and contribution payments (series B) are on the page: 172→132 pages.
    statements: 2,
    pages: 180,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/accounting/vouchers/{voucherId}",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/accounting/vouchers/${ids.voucher}`,
    // the voucher, lines, attachments and people by key: 5 statements, 15→16 pages.
    statements: 5,
    pages: 40,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/accounting/reports/trial-balance",
    persona: "sara",
    method: "GET",
    url: () =>
      `/api/v1/clubs/${key("svk")}/accounting/reports/trial-balance?fiscalYearId=${ids.year}`,
    // the year's lines by its index: 3 statements, 12→12 pages.
    statements: 3,
    pages: 40,
  },
  // The chart, cost centres and projects (2026-12-26): the club's rows by its
  // indexes; writes repeat after a reset.
  {
    route: "GET /api/v1/clubs/{clubId}/accounting/accounts",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/accounting/accounts?limit=100&q=4`,
    // 10→11 pages.
    statements: 2,
    pages: 20,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/accounting/objects",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/accounting/objects`,
    // 2→2 pages.
    statements: 2,
    pages: 10,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/accounting/accounts",
    persona: "sara",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/accounting/accounts`,
    body: () => ({ number: "4999", name: "Budget" }),
    // 56→52 pages.
    statements: 6,
    pages: 85,
    reset: async () => {
      await t.query(
        "admin",
        "DELETE FROM accounting_accounts WHERE number = '4999' AND name = 'Budget'",
      );
    },
  },
  {
    route: "POST /api/v1/clubs/{clubId}/accounting/group-cost-centres",
    persona: "kari",
    method: "POST",
    url: () => `/api/v1/clubs/${key("fil")}/accounting/group-cost-centres`,
    body: () => ({ groupIds: [key("fil-veteran"), key("fil-j2014")] }),
    // Two groups at once: 64→68 pages.
    statements: 6,
    pages: 100,
    reset: async () => {
      await t.query("admin", "DELETE FROM accounting_objects WHERE group_id = $1", [
        key("fil-veteran"),
      ]);
    },
  },
  {
    route: "GET /api/v1/clubs/{clubId}/accounting/fiscal-years/{fiscalYearId}/reopenings",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/accounting/fiscal-years/${ids.lastYear}/reopenings`,
    // the request, its signatures and people: 5 statements, 13→16 pages.
    statements: 5,
    pages: 40,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/accounting/reopening-signers",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/accounting/reopening-signers`,
    // the club's role assignments and permissions, the people: 3 statements, 76→80 pages.
    statements: 3,
    pages: 120,
  },
  // Club budgets (P3.10, ADR 0076): SVK's budget for its open year, followed
  // in the books' monthly sums, and IK Norrbacka's, followed in what the
  // modules report (made before its books were turned on), read by whole
  // months through each module's club and date index.
  {
    route: "GET /api/v1/clubs/{clubId}/budgets",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/budgets`,
    // a page with their versions: 1 statement, 2→2 pages.
    statements: 1,
    pages: 20,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/budget-categories",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/budget-categories`,
    // 1 statement, 1→1 pages.
    statements: 1,
    pages: 20,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/budget-versions/{versionId}/lines",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/budget-versions/${clubBudgets.svk}/lines`,
    // the version and a page of its lines: 2 statements, 3→3 pages.
    statements: 2,
    pages: 20,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/budget-versions/{versionId}/sheet",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/budget-versions/${clubBudgets.svk}/sheet?unit=club`,
    // version, budget, lines, accounts, cost centres and groups: 7 statements, 14→15 pages.
    statements: 7,
    pages: 40,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/budget-versions/{versionId}/follow-up",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/budget-versions/${clubBudgets.svk}/follow-up`,
    // version, budget, tree, lines, accounts and the year's monthly sums, beside
    // the first adopted version's lines: 13 statements, 32→33 pages.
    statements: 13,
    pages: 70,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/budget-versions/{versionId}/follow-up (no books)",
    persona: "peter",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/budget-versions/${clubBudgets.ikn}/follow-up`,
    // as above with each module's sums instead of the books': 12 statements, 72→45 pages.
    // P3.9: one more module, the buy-outs (13 statements, 73→51 pages).
    statements: 13,
    pages: 140,
  },
  // Clubs nearby (P3.42): the club's activities, then the squares around it, and
  // whether the page of each that has one is in its plan (kept for a minute).
  {
    route: "GET /api/v1/clubs/{clubId}/nearby-clubs",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/nearby-clubs`,
    // The club's own activities, and the squares around it through one index (19).
    statements: 2,
    pages: 25,
  },
  // Where the money goes (D.2): the year's outcome per group, the shared costs
  // and how many people are behind each part, for a member.
  {
    route: "GET /api/v1/clubs/{clubId}/money-flow",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/money-flow`,
    // settings, years, the tree, the budget and its outcome, the active members and
    // what is behind each part: 15 statements, 43→50 pages.
    statements: 15,
    pages: 90,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/money-flow (no books)",
    persona: "peter",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/money-flow`,
    // each module's sums instead of the books': 14 statements, 29→38 pages.
    statements: 14,
    pages: 80,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/money-flow/preview",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/money-flow/preview?sharing=hours`,
    // as the page, and the activities' hours per group: 16 statements, 45→52 pages.
    statements: 16,
    pages: 100,
  },
  {
    route: "GET /api/v1/groups/{groupId}/budget",
    persona: "peter",
    method: "GET",
    url: () => `/api/v1/groups/${key("ikn-p2012")}/budget`,
    // the group, the budget of today, its follow-up and the drafts: 17 statements, 102→101 pages.
    // P3.9: one more module, the buy-outs (18 statements, 103→105 pages).
    statements: 18,
    pages: 200,
  },
  {
    route: "GET /api/v1/groups/{groupId}/budget-versions/{versionId}/lines",
    persona: "peter",
    method: "GET",
    url: () => `/api/v1/groups/${key("ikn-p2012")}/budget-versions/${clubBudgets.iknDraft}/lines`,
    // 6 statements, 30→54 pages.
    statements: 6,
    pages: 90,
  },
  {
    route: "PUT /api/v1/groups/{groupId}/budget-versions/{versionId}/lines",
    persona: "peter",
    method: "PUT",
    url: () => `/api/v1/groups/${key("ikn-p2012")}/budget-versions/${clubBudgets.iknDraft}/lines`,
    body: () => ({ lines: [{ categoryId: clubBudgets.category, amountMinor: 100_000 }] }),
    // one upsert for all lines, the audit event: 9 statements, 60→87 pages.
    statements: 9,
    pages: 140,
  },
  // "Väntar på min signatur": Mikael (SVK's auditor) is asked to sign.
  {
    route: "GET /api/v1/me/reopening-requests",
    persona: "mikael",
    method: "GET",
    url: () => "/api/v1/me/reopening-requests",
    // the caller's signatures across clubs: 1 statement, 10→14 pages.
    statements: 1,
    pages: 40,
  },
  // Volunteer duties (P2.6): the kiosk and score table at P2012's home match,
  // Anna signed up for Oskar and Ahmed's shift offered to another family.
  {
    route: "GET /api/v1/activities/{activityId}/duty-shifts",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/activities/${DEMO_DUTY_IDS.homeMatch}/duty-shifts`,
    // P2.8: the club's rules and the staff's checks for the "Sekretariat" shift
    // (two statements whatever the number of shifts): 9 statements, 76→128 pages.
    statements: 9,
    pages: 200,
  },
  {
    route: "GET /api/v1/me/duties",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/me/duties?clubId=${key("ikn")}`,
    // P2.8: as the activity's shifts, two statements for the background checks.
    // P3.9: buying out: the family's buy-outs, planned shifts and the currency (56→81 pages).
    statements: 17,
    pages: 120,
  },
  // Planning duty shifts and attesting claims in the app (P3.2 part C).
  {
    route: "GET /api/v1/clubs/{clubId}/groups/{groupId}/duty-shifts",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/groups/${key("ikn-p2012")}/duty-shifts?${dutyPeriod()}`,
    // P2012's shifts with their people and the staff's checks: 7 statements, 63→117 pages.
    statements: 7,
    pages: 160,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/duty-shifts",
    persona: "karin",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/duty-shifts?${dutyPeriod()}`,
    // IKN has no shifts of its own (2 statements, 2→3 pages); by the club's index.
    statements: 2,
    pages: 20,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/duty-types",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/duty-types`,
    // The club's catalogue: 2 statements, 2→3 pages.
    statements: 2,
    pages: 20,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/expense-claims",
    persona: "peter",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/expense-claims?status=submitted&limit=50`,
    // Anna's claim waiting for attest with its lines. P3.9: receipts and the
    // desks a claim may be charged to: 4 statements, 19→38 pages.
    // The projects and cost centres to choose from: 5 statements, 41 pages.
    statements: 5,
    pages: 65,
  },
  // Car pools (P2.5): Saturday's away match of IK Norrbacka P2012 with two
  // cars there and back; Ahmed drives one and his son has seats in Anna's.
  {
    route: "GET /api/v1/activities/{activityId}/carpool",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/activities/${DEMO_CARPOOL_IDS.awayMatch}/carpool`,
    // P2.7f: the caller's own minutes for the way home (their account).
    // P2.8: three more leaders in P2012 (168→261 pages).
    statements: 8,
    pages: 300,
  },
  // P2.7c: "Mitt schema" asks per club for its activities' car pools: the
  // activities, Ahmed's wards, his family on their rosters, their facts, the
  // cars (and the drivers' summaries), whatever the number of cars.
  {
    route: "GET /api/v1/clubs/{clubId}/carpool-summaries",
    persona: "ahmed",
    method: "GET",
    url: () =>
      `/api/v1/clubs/${key("ikn")}/carpool-summaries?activityIds=${DEMO_CARPOOL_IDS.awayMatch}`,
    // Measured 6 statements, 60→64 pages.
    statements: 6,
    pages: 100,
  },
  // Background checks (P2.8): IKN's follow-up (Karin, club manager), its
  // requirements, and Ahmed's own status. The overview reads the club's
  // roles that need a check and their holders (by their indexes), never
  // other clubs' data.
  {
    route: "GET /api/v1/clubs/{clubId}/background-checks/overview",
    persona: "karin",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/background-checks/overview`,
    // The rules, the holders with their records, the people's summaries: 3, 29→40 pages.
    statements: 3,
    pages: 90,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/background-checks/requirements",
    persona: "karin",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/background-checks/requirements`,
    // The rules, the roles, the duty types: 3 statements, 6→8 pages.
    statements: 3,
    pages: 30,
  },
  {
    route: "GET /api/v1/me/background-checks",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/me/background-checks?clubId=${key("ikn")}`,
    // One's roles and records, the role names, the verifiers: 3, 15→22 pages.
    statements: 3,
    pages: 50,
  },
  // Programmes (P2.9): one programme's header, days and places; one day of
  // it from (programme_id, starts_at); my family's coming programmes.
  {
    route: "GET /api/v1/clubs/{clubId}/programmes/{programmeId}",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/programmes/${ids.programme}`,
    statements: 14,
    pages: 200,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/programmes/{programmeId}/timeline",
    persona: "erik",
    method: "GET",
    url: () =>
      `/api/v1/clubs/${key("svk")}/programmes/${ids.programme}/timeline?day=${ids.programmeDay}`,
    statements: 10,
    pages: 200,
  },
  {
    route: "GET /api/v1/me/programmes",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/me/programmes?clubId=${key("svk")}`,
    statements: 4,
    pages: 60,
  },
  {
    route: "GET /api/v1/me/carpool-settings",
    persona: "ahmed",
    method: "GET",
    url: () => "/api/v1/me/carpool-settings",
    // Measured 2 statements, 4→6 pages.
    statements: 2,
    pages: 20,
  },
  // P2.7g: the app's group page (coming activities, who manages them), the
  // activity form's places, "Närvaro" (a group's sessions in the lock window)
  // and the announcement's reach before sending.
  {
    route: "GET /api/v1/groups/{groupId}/activities",
    persona: "erik",
    method: "GET",
    url: () =>
      `/api/v1/groups/${key("svk-f2017")}/activities?from=${daysFromNow(0)}&to=${daysFromNow(28)}&limit=50`,
    // The activities, their places, groups and answers' counts: 8 statements, 263→522 pages.
    // P2.10: the call-ups' branch of the schedule (ad hoc guests, revocations).
    // P2.10: the demo's activity and the Tuesday series now have a call-up (who is called up, per member).
    statements: 8,
    pages: 850,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/locations",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/locations?limit=200&usage=false`,
    // Without the use counts (usage=false): one statement.
    statements: 1,
    pages: 10,
  },
  // P3.33 part D: the kind a new activity starts with (the group's newest, by
  // its index), and how many a cancellation is told to (a function by index).
  {
    route: "GET /api/v1/groups/{groupId}/activity-defaults",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/activity-defaults`,
    // Measured 49→77 pages.
    statements: 2,
    pages: 90,
  },
  {
    route: "GET /api/v1/activities/{activityId}/cancellation",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/activities/${ids.activity}/cancellation`,
    // Measured 93→165 pages.
    statements: 4,
    pages: 190,
  },
  {
    // The sheet where the club tells parents (IKN): who hears about each child.
    route: "GET /api/v1/activities/{activityId}/attendance (absence notices)",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/activities/${ids.iknSession}/attendance`,
    // Measured 195→283 pages.
    statements: 9,
    pages: 320,
  },
  {
    route: "GET /api/v1/groups/{groupId}/attendance",
    persona: "erik",
    method: "GET",
    url: () =>
      `/api/v1/groups/${key("svk-f2017")}/attendance?from=${daysFromNow(-30)}&to=${daysFromNow(0)}&limit=1`,
    // The sessions and their marks; the member statistics' page is one person
    // (limit=1). Measured 16 statements, 230→534 pages; P2.8: 17, 250→599.
    // P3.34: who lacks a mark, in the statement that says what has any: 17, 348→632.
    // P3.40: a session's marks read together: 17, 324→572.
    statements: 17,
    pages: 660,
  },
  {
    // P3.40: the grid. A year of the team, so that the sessions fill the page:
    // the rows, the cells, the names, and what every group request reads.
    // Measured 6 statements, 365→561 pages.
    route: "GET /api/v1/groups/{groupId}/attendance/grid",
    persona: "erik",
    method: "GET",
    url: () =>
      `/api/v1/groups/${key("svk-f2017")}/attendance/grid?from=${daysFromNow(-365)}&to=${daysFromNow(0)}`,
    statements: 6,
    pages: 600,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/groups/{groupId}/announcements/preview",
    persona: "sara",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/groups/${key("svk-f2017")}/announcements/preview`,
    body: () => ({ audience: [{ kind: "group", groupId: key("svk-f2017") }] }),
    // The group's people and their guardians by index (0058): 49→81 pages.
    statements: 2,
    pages: 120,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/announcements/preview",
    persona: "sara",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/announcements/preview`,
    body: () => ({ audience: [{ kind: "club" }] }),
    // Measured 50→68 pages.
    statements: 1,
    pages: 100,
  },
  {
    route: "GET /api/v1/me/carpools",
    persona: "ahmed",
    method: "GET",
    url: () => "/api/v1/me/carpools",
    // Per club of the caller and their wards, offers and bookings by the
    // person indexes: measured 44→81 pages (CI, 2026-12-06).
    statements: 2,
    pages: 120,
  },
  // Match documentation (P3.22): Ahmed's match two days ago, today's match
  // and the lists to choose from. The log is read whole, one index range; the
  // squad from the attendance, the numbers from the team's roster.
  {
    route: "GET /api/v1/activities/{activityId}/match",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/activities/${DEMO_MATCH_IDS.thisWeek}/match`,
    // Measured 134→213 pages.
    statements: 11,
    pages: 260,
  },
  {
    route: "PUT /api/v1/activities/{activityId}/match",
    persona: "ahmed",
    method: "PUT",
    url: () => `/api/v1/activities/${DEMO_MATCH_IDS.today}/match`,
    body: () => ({
      format: { key: "football_7" },
      formation: { key: "football_7-2-3-1" },
    }),
    // Measured 199→284 pages; with the team's profile (P3.23), read by the
    // write and by the answer, 254→360.
    statements: 18,
    pages: 410,
    reset: async () => {
      await t.query("admin", "DELETE FROM match_records WHERE activity_id = $1", [
        DEMO_MATCH_IDS.today,
      ]);
    },
  },
  {
    route: "POST /api/v1/activities/{activityId}/match/events",
    persona: "ahmed",
    method: "POST",
    url: () => `/api/v1/activities/${DEMO_MATCH_IDS.thisWeek}/match/events`,
    // A substitution as the app sends it, stored with the minutes that follow.
    body: () => ({
      deviceId: uuidv7(),
      sentAt: new Date().toISOString(),
      events: [
        {
          id: uuidv7(),
          tool: "playing_time",
          type: "lineup_changed",
          payload: { changes: [{ positionId: "st", personId: key("oskar") }] },
          replacesEventId: null,
          occurredAt: new Date(Date.now() - 2 * 86_400_000 + 3_600_000).toISOString(),
        },
      ],
    }),
    // Measured 127→196 pages.
    statements: 12,
    pages: 250,
  },
  // Part B: his notes at the match (one range of its index), a new one, and
  // the season from the derived minutes, never from the log.
  {
    route: "GET /api/v1/activities/{activityId}/match/notes",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/activities/${DEMO_MATCH_IDS.thisWeek}/match/notes`,
    // Measured 57→104 pages.
    // P3.23: the team's profile and the club's tools in one statement.
    statements: 6,
    pages: 145,
  },
  {
    route: "PUT /api/v1/activities/{activityId}/match/notes/{noteId}",
    persona: "ahmed",
    method: "PUT",
    url: () => `/api/v1/activities/${DEMO_MATCH_IDS.thisWeek}/match/notes/${uuidv7()}`,
    body: () => ({
      text: "Bra press",
      occurredAt: new Date(Date.now() - 2 * 86_400_000 + 3_600_000).toISOString(),
      sentAt: new Date().toISOString(),
    }),
    // Measured 86→137 pages; with the team's profile (P3.23) 111→173.
    statements: 8,
    pages: 200,
  },
  // The guide for new clubs (ADR 0087), read by the club page of its administrators.
  {
    route: "GET /api/v1/clubs/{clubId}/setup",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/setup`,
    statements: 1,
    pages: 10,
  },
  // The club's own look (ADR 0092). Everyone reads it with GET /me/clubs.
  {
    route: "GET /api/v1/clubs/{clubId}/look",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/look`,
    statements: 1,
    pages: 30,
  },
  {
    route: "PUT /api/v1/clubs/{clubId}/look",
    // Another club than the audit log's (below), whose latest page it would move.
    persona: "lars",
    method: "PUT",
    url: () => `/api/v1/clubs/${key("fil")}/look`,
    body: () => ({ variant: "water" }),
    statements: 6,
    pages: 60,
  },
  // Sponsors (P3.12): shown on pages everyone opens.
  {
    // Measured 33→35 pages.
    route: "GET /api/v1/clubs/{clubId}/sponsors/shown",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/sponsors/shown?groupId=${key("svk-f2017")}`,
    statements: 1,
    pages: 50,
  },
  {
    // Measured 28→30 pages.
    route: "GET /api/v1/clubs/{clubId}/sponsors",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/sponsors`,
    statements: 3,
    pages: 45,
  },
  // Film for the team's own learning (P4.1): from the activity's own rows. Most
  // of it is app.film_facts: for everybody who takes part (20 people here)
  // whether they are there, their age, their no and their protection, each by
  // its index. It grows with the team, not with the club.
  {
    route: "GET /api/v1/activities/{activityId}/films",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/activities/${filmedActivityId}/films`,
    statements: 4,
    // Measured 253→381.
    pages: 400,
  },
  {
    route: "GET /api/v1/films/{filmId}/watch",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/films/${DEMO_FILM_IDS.f2017}/watch`,
    statements: 3,
    // Measured 199→345.
    pages: 365,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/film-settings",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/film-settings`,
    statements: 2,
    // Measured 5→9.
    pages: 15,
  },
  {
    route: "GET /api/v1/groups/{groupId}/film-settings",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/film-settings`,
    statements: 2,
    // Measured 77→129.
    pages: 140,
  },
  {
    route: "GET /api/v1/groups/{groupId}/film-agreements",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/film-agreements`,
    statements: 3,
    // Measured 122→194.
    pages: 210,
  },
  {
    // P3.40 B: whom the club asks the leaders about (the demo's one). Measured
    // 3 statements, 37→63 pages, most of them the group's access.
    route: "GET /api/v1/clubs/{clubId}/groups/{groupId}/member-questions",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/groups/${key("svk-f2017")}/member-questions`,
    statements: 3,
    pages: 80,
  },
  {
    route: "GET /api/v1/me/film-objections/{personId}",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/me/film-objections/${key("maja")}`,
    statements: 2,
    // Measured 28→55.
    pages: 65,
  },
  {
    route: "PUT /api/v1/me/film-objections/{personId}",
    persona: "erik",
    method: "PUT",
    url: () => `/api/v1/me/film-objections/${key("maja")}`,
    body: () => ({ clubId: key("svk"), objected: true }),
    statements: 6,
    // Measured 110→174.
    pages: 190,
    reset: async () => {
      await t.query("admin", "DELETE FROM film_objections WHERE person_id = $1", [key("maja")]);
    },
  },
  {
    route: "GET /api/v1/public/clubs/{slug}/filming",
    persona: null,
    method: "GET",
    url: () => "/api/v1/public/clubs/strandvikens-vk/filming",
    statements: 1,
    // Measured 9→5.
    pages: 12,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/film-requests",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/film-requests`,
    statements: 1,
    // Measured 0→1.
    pages: 5,
    mfa: true,
  },
  // Activity profiles (P3.23, ADR 0073).
  {
    route: "GET /api/v1/clubs/{clubId}/activity-profiles",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/activity-profiles`,
    // The club, its own profiles and its tool settings by their indexes.
    statements: 3,
    pages: 30,
  },
  {
    route: "GET /api/v1/groups/{groupId}/profile",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/groups/${key("ikn-p2012")}/profile`,
    // The check of who may see the group, then its profile: 49→85 pages.
    statements: 2,
    pages: 110,
  },
  {
    route: "GET /api/v1/groups/{groupId}/parts",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/groups/${key("ikn-p2012")}/parts`,
    // The parts, the group's members and their names.
    statements: 5,
    pages: 400,
  },
  {
    route: "PUT /api/v1/groups/{groupId}/profile",
    persona: "goran",
    method: "PUT",
    url: () => `/api/v1/groups/${key("ikn-f2015")}/profile`,
    body: () => ({ profile: { key: "football" } }),
    // Measured 81→103 pages.
    statements: 6,
    pages: 130,
    reset: async () => {
      await t.query(
        "admin",
        "UPDATE groups SET profile_key = NULL, profile_id = NULL WHERE id = $1",
        [key("ikn-f2015")],
      );
    },
  },
  {
    route: "PUT /api/v1/groups/{groupId}/parts",
    persona: "ahmed",
    method: "PUT",
    url: () => `/api/v1/groups/${key("ikn-p2012")}/parts`,
    // One member to the other part, as a tap in the app does.
    body: () => ({ parts: divided }),
    // The division as it was and as it is, with the members' names: 292→642 pages.
    statements: 11,
    pages: 750,
    reset: async () => {
      const { rows } = await t.query<{ id: string; name: string; moved: string }>(
        "admin",
        `SELECT p.id, p.name, (SELECT m.id FROM group_memberships m
           WHERE m.group_id = p.group_id AND m.person_id = $2 AND m.valid_to IS NULL) AS moved
         FROM group_parts p WHERE p.group_id = $1 ORDER BY p.sort_order`,
        [key("ikn-p2012"), key("liam")],
      );
      const [red, white] = [rows[0]!, rows[1]!];
      await t.query(
        "admin",
        "UPDATE group_part_members SET part_id = $1 WHERE membership_id = $2",
        [white.id, white.moved],
      );
      divided = [
        { id: red.id, name: red.name, membershipIds: [red.moved] },
        { id: white.id, name: white.name, membershipIds: [] },
      ];
    },
  },
  // Repertoire (P3.23 part B): the choir's six works, five with sheet music.
  {
    route: "GET /api/v1/groups/{groupId}/works",
    persona: "aron",
    method: "GET",
    url: () => `/api/v1/groups/${key("smf-strandkoren")}/works?limit=6`,
    // Measured 70→75 pages.
    statements: 5,
    pages: 120,
  },
  {
    route: "POST /api/v1/groups/{groupId}/works",
    persona: "britt",
    method: "POST",
    url: () => `/api/v1/groups/${key("smf-strandkoren")}/works`,
    body: () => ({ title: "Budget", documentIds: [ids.sheet] }),
    // Measured 128→141 pages.
    statements: 9,
    pages: 190,
    reset: async () => {
      await t.query(
        "admin",
        `DELETE FROM repertoire_work_documents WHERE work_id IN
           (SELECT id FROM repertoire_works WHERE title = 'Budget')`,
      );
      await t.query("admin", "DELETE FROM repertoire_works WHERE title = 'Budget'");
    },
  },
  // The training library (P3.13): SVK's seven items and Erik's draft, by the
  // club's index; a session with its six exercises; writing, copying, showing.
  {
    route: "GET /api/v1/clubs/{clubId}/training-items",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/training-items?q=boll&limit=20`,
    // Measured 2→6 pages.
    statements: 1,
    pages: 20,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/training-items/{itemId}",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/training-items/${ids.session}`,
    // Measured 8→19 pages.
    statements: 4,
    pages: 35,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/training-items",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/training-items`,
    body: () => ({
      kind: "session",
      title: "Budget",
      language: "sv",
      blocks: [{ minutes: 10, exerciseVersionId: ids.exerciseVersion }],
    }),
    // Measured 90→126 pages.
    statements: 9,
    pages: 190,
    reset: async () => {
      await t.query("admin", "DELETE FROM training_items WHERE title = 'Budget'");
    },
  },
  {
    route: "PUT /api/v1/clubs/{clubId}/training-items/{itemId}",
    persona: "erik",
    method: "PUT",
    url: () => `/api/v1/clubs/${key("svk")}/training-items/${ids.exercise}`,
    body: () => ({
      ifVersion: ids.exerciseVersion,
      title: "Fingerslag i trianglar",
      language: "sv",
    }),
    // Measured 71→99 pages.
    statements: 10,
    pages: 150,
    reset: async () => {
      await t.query("admin", "UPDATE training_items SET current_version_id = $2 WHERE id = $1", [
        ids.exercise,
        ids.exerciseVersion,
      ]);
      await t.query("admin", "DELETE FROM training_item_versions WHERE item_id = $1 AND id <> $2", [
        ids.exercise,
        ids.exerciseVersion,
      ]);
    },
  },
  {
    route: "PATCH /api/v1/clubs/{clubId}/training-items/{itemId}",
    persona: "erik",
    method: "PATCH",
    url: () => `/api/v1/clubs/${key("svk")}/training-items/${ids.session}`,
    body: () => ({ status: "club" }),
    // Measured 52→75 pages.
    statements: 8,
    pages: 110,
    reset: async () => {
      await t.query("admin", "UPDATE training_items SET status = 'archived' WHERE id = $1", [
        ids.session,
      ]);
      await forgetTrainingEvents();
    },
  },
  {
    route: "DELETE /api/v1/clubs/{clubId}/training-items/{itemId}",
    persona: "erik",
    method: "DELETE",
    url: () => `/api/v1/clubs/${key("svk")}/training-items/${ids.exercise}`,
    // Measured 40→48 pages.
    statements: 3,
    pages: 75,
    reset: async () => {
      await t.query("admin", "UPDATE training_items SET status = 'club' WHERE id = $1", [
        ids.exercise,
      ]);
      await forgetTrainingEvents();
    },
  },
  {
    route: "POST /api/v1/clubs/{clubId}/training-items/{itemId}/copies",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/training-items/${ids.session}/copies`,
    body: () => ({ title: "Budget" }),
    // Measured 220→279 pages.
    statements: 11,
    pages: 400,
    reset: async () => {
      await t.query("admin", "DELETE FROM training_items WHERE title = 'Budget'");
    },
  },
  {
    route: "POST /api/v1/clubs/{clubId}/training-pictures",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/training-pictures`,
    body: () => ({ contentType: "image/png", size: 1000 }),
    // Measured 28→31 pages.
    statements: 2,
    pages: 50,
    reset: async () => {
      await t.query("admin", "DELETE FROM training_pictures WHERE size = 1000");
    },
  },
  {
    route: "POST /api/v1/clubs/{clubId}/training-pictures/{pictureId}/uploaded",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/training-pictures/${ids.trainingPicture}/uploaded`,
    // Measured 47→48 pages.
    statements: 3,
    pages: 75,
    reset: async () => {
      await t.query("admin", "UPDATE training_pictures SET status = 'uploading' WHERE id = $1", [
        ids.trainingPicture,
      ]);
    },
  },
  // Shared between clubs (part C): the newest page by the list's index, SVK's
  // session with its six exercises, a copy of it, and sharing it with them.
  {
    route: "GET /api/v1/shared-training-items",
    persona: "ahmed",
    method: "GET",
    url: () => "/api/v1/shared-training-items?limit=20",
    // Measured 1→4 pages.
    statements: 1,
    pages: 10,
  },
  {
    route: "GET /api/v1/shared-training-items/{sharedItemId}",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/shared-training-items/${ids.sharedItem}`,
    // Measured 27→51 pages.
    statements: 3,
    pages: 75,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/training-items/from-shared",
    persona: "ahmed",
    method: "POST",
    url: () => `/api/v1/clubs/${key("ikn")}/training-items/from-shared`,
    body: () => ({ sharedVersionId: ids.sharedVersion, title: "Budget" }),
    // Measured 322→402 pages.
    statements: 11,
    pages: 600,
    reset: async () => {
      await t.query("admin", "DELETE FROM training_items WHERE title = 'Budget'");
      await forgetTrainingEvents();
    },
  },
  {
    // Under another licence: everything is written anew.
    route: "POST /api/v1/clubs/{clubId}/training-items/{itemId}/publication",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/training-items/${ids.session}/publication`,
    body: () => ({
      ifVersion: ids.sessionVersion,
      reach: "public",
      licence: "cc-by-sa-4.0",
      confirmRights: true,
      confirmNoNames: true,
      confirmPicturesShowNobody: true,
    }),
    // Measured 281→558 pages.
    statements: 19,
    pages: 835,
    reset: async () => {
      // The showing case above leaves it archived.
      await t.query("admin", "UPDATE training_items SET status = 'club' WHERE id = $1", [
        ids.session,
      ]);
      await t.query(
        "admin",
        "UPDATE shared_training_items SET current_version_id = $2, licence = 'cc-by-4.0' WHERE id = $1",
        [ids.sharedItem, ids.sharedVersion],
      );
      await t.query(
        "admin",
        `WITH gone AS (DELETE FROM training_publications p USING shared_training_versions v
           WHERE v.id = p.shared_version_id AND v.licence = 'cc-by-sa-4.0' RETURNING v.id)
         DELETE FROM shared_training_versions WHERE id IN (SELECT id FROM gone)`,
      );
      await forgetTrainingEvents();
    },
  },
  {
    route: "DELETE /api/v1/clubs/{clubId}/training-items/{itemId}/publication",
    persona: "erik",
    method: "DELETE",
    url: () => `/api/v1/clubs/${key("svk")}/training-items/${ids.session}/publication`,
    // Measured 41→45 pages.
    statements: 3,
    pages: 70,
    reset: async () => {
      await t.query("admin", "UPDATE shared_training_items SET status = 'listed' WHERE id = $1", [
        ids.sharedItem,
      ]);
      await forgetTrainingEvents();
    },
  },
  // Shared with everyone (part D): the list and SVK's session as visitors read
  // them, a report without an account, and the operators' queue.
  {
    route: "GET /api/v1/public/training-items",
    persona: null,
    method: "GET",
    url: () => "/api/v1/public/training-items?limit=20",
    statements: 1,
    pages: 10,
  },
  {
    route: "GET /api/v1/public/training-items/{slug}",
    persona: null,
    method: "GET",
    url: () => `/api/v1/public/training-items/${ids.sharedSlug}`,
    statements: 4,
    pages: 75,
  },
  {
    route: "POST /api/v1/public/training-items/{slug}/reports",
    persona: null,
    method: "POST",
    url: () => `/api/v1/public/training-items/${ids.sharedSlug}/reports`,
    body: () => ({ reason: "people" }),
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    // Measured 10→14 pages.
    statements: 2,
    pages: 30,
    reset: async () => {
      await t.query("admin", "DELETE FROM shared_content_reports WHERE reason = 'people'");
    },
  },
  {
    route: "GET /api/v1/ops/shared-content-reports",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/shared-content-reports",
    mfa: true,
    statements: 1,
    pages: 30,
  },
  {
    route: "GET /api/v1/ops/shared-content-reports/{reportId}",
    persona: "operator",
    method: "GET",
    url: () => `/api/v1/ops/shared-content-reports/${ids.sharedReport}`,
    mfa: true,
    statements: 5,
    pages: 120,
  },
  // Plans (P3.13 part B): F2017's next training with the session its series has,
  // whole with six exercises; the series' plan by date; and choosing others.
  {
    route: "GET /api/v1/activities/{activityId}/training-plans",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/activities/${ids.planned}/training-plans`,
    // Measured 63→130 pages.
    statements: 6,
    pages: 195,
  },
  {
    route: "PUT /api/v1/activities/{activityId}/training-plans",
    persona: "erik",
    method: "PUT",
    url: () => `/api/v1/activities/${ids.planned}/training-plans`,
    body: () => ({ items: [{ versionId: ids.exerciseVersion, note: "Budget" }] }),
    // Measured 163→238 pages.
    statements: 11,
    pages: 355,
    reset: async () => {
      await t.query("admin", "DELETE FROM activity_training_plans WHERE activity_id = $1", [
        ids.planned,
      ]);
      await forgetPlanChanges();
    },
  },
  {
    route: "GET /api/v1/activity-series/{seriesId}/training-plans",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/activity-series/${DEMO_ACTIVITY_IDS.svkF2017Series}/training-plans`,
    // Measured 77→148 pages.
    statements: 6,
    pages: 220,
  },
  {
    route: "PUT /api/v1/activity-series/{seriesId}/training-plans",
    persona: "erik",
    method: "PUT",
    url: () => `/api/v1/activity-series/${DEMO_ACTIVITY_IDS.svkF2017Series}/training-plans`,
    body: () => ({ fromDate: "2090-01-10", items: [{ versionId: ids.exerciseVersion }] }),
    // Measured 158→259 pages.
    statements: 12,
    pages: 390,
    reset: async () => {
      await t.query("admin", "DELETE FROM series_training_plans WHERE from_date = '2090-01-10'");
      await forgetPlanChanges();
    },
  },
  // Badges (P3.23 part C): Spejarna's fifteen people and what they have, by the
  // person index; one person's; and "Naturen" to one, taken away again.
  {
    route: "GET /api/v1/groups/{groupId}/badge-awards",
    persona: "aron",
    method: "GET",
    url: () => `/api/v1/groups/${key("sjs-spejarna")}/badge-awards`,
    // Measured 116→172 pages.
    statements: 6,
    pages: 260,
  },
  {
    route: "POST /api/v1/groups/{groupId}/badge-awards",
    persona: "aron",
    method: "POST",
    url: () => `/api/v1/groups/${key("sjs-spejarna")}/badge-awards`,
    body: () => ({
      badgeId: ids.badge,
      personIds: [key("sofie")],
      awardedOn: new Date().toISOString().slice(0, 10),
    }),
    // Measured 226→333 pages.
    statements: 11,
    pages: 480,
    reset: async () => {
      await t.query("admin", "DELETE FROM badge_awards WHERE badge_id = $1", [ids.badge]);
    },
  },
  {
    route: "DELETE /api/v1/groups/{groupId}/badge-awards/{awardId}",
    persona: "aron",
    method: "DELETE",
    url: () => `/api/v1/groups/${key("sjs-spejarna")}/badge-awards/${DEMO_AWARD_ID}`,
    // Measured 88→124 pages.
    statements: 5,
    pages: 190,
    reset: async () => {
      await t.query(
        "admin",
        `INSERT INTO badge_awards (id, club_id, badge_id, person_id, awarded_on)
         VALUES ($1, $2, $3, $4, current_date) ON CONFLICT DO NOTHING`,
        [DEMO_AWARD_ID, key("sjs"), ids.badge, key("aron")],
      );
    },
  },
  {
    route: "GET /api/v1/people/{personId}/badges",
    persona: "camilla",
    method: "GET",
    url: () => `/api/v1/people/${key("sofie")}/badges?clubId=${key("sjs")}`,
    // Measured 25→39 pages.
    statements: 3,
    pages: 60,
  },
  // Public pages (P3.11), read by visitors who are not signed in. Measured as built, not
  // from the cache: the reset makes the cached answers old.
  {
    // Measured 236→497 pages (with the latest posts, part B).
    route: "GET /api/v1/public/clubs/{slug}/site",
    persona: null,
    method: "GET",
    url: () => "/api/v1/public/clubs/strandvikens-vk/site",
    statements: 2,
    pages: 670,
    reset: resetPublicPage,
  },
  {
    // Measured 155→150 pages: the sports of all the club's groups are read at once (0159).
    route: "GET /api/v1/public/clubs/{slug}/groups",
    persona: null,
    method: "GET",
    url: () => "/api/v1/public/clubs/strandvikens-vk/groups",
    statements: 2,
    pages: 340,
    reset: resetPublicPage,
  },
  {
    // Measured 248→570 pages.
    route: "GET /api/v1/public/clubs/{slug}/groups/{groupSlug}",
    persona: null,
    method: "GET",
    url: () => "/api/v1/public/clubs/strandvikens-vk/groups/herr-senior",
    statements: 2,
    pages: 760,
    reset: resetPublicPage,
  },
  {
    // Measured 157→295 pages.
    route: "GET /api/v1/public/clubs/{slug}/groups/{groupSlug}/squad",
    persona: null,
    method: "GET",
    url: () => "/api/v1/public/clubs/strandvikens-vk/groups/herr-senior/squad",
    statements: 2,
    pages: 400,
    reset: resetPublicPage,
  },
  {
    // Measured 30→31 pages: the page's state is checked in each function, which
    // looks the club up; a small clubs table is read whole, a large one by its index.
    route: "GET /api/v1/public/clubs/{slug}/events",
    persona: null,
    method: "GET",
    url: () => "/api/v1/public/clubs/strandvikens-vk/events",
    statements: 2,
    pages: 45,
    reset: resetPublicPage,
  },
  {
    // Measured 27→81 pages.
    route: "GET /api/v1/public/clubs/{slug}/contacts",
    persona: null,
    method: "GET",
    url: () => "/api/v1/public/clubs/strandvikens-vk/contacts",
    statements: 2,
    pages: 110,
    reset: resetPublicPage,
  },
  {
    // Measured 33→33 pages, for the same reason.
    route: "GET /api/v1/public/clubs/{slug}/privacy-policy",
    persona: null,
    method: "GET",
    url: () => "/api/v1/public/clubs/strandvikens-vk/privacy-policy",
    statements: 2,
    pages: 45,
    reset: resetPublicPage,
  },
  {
    // Measured 37→35 pages.
    route: "GET /api/v1/public/clubs/{slug}/sponsors",
    persona: null,
    method: "GET",
    url: () => "/api/v1/public/clubs/strandvikens-vk/sponsors",
    statements: 2,
    pages: 50,
    reset: resetPublicPage,
  },
  // Posts and pictures (part B): a club with twenty and then 600 of them.
  {
    // Measured 113→284 pages.
    route: "GET /api/v1/public/clubs/{slug}/posts",
    persona: null,
    method: "GET",
    url: () => "/api/v1/public/clubs/strandvikens-vk/posts",
    reset: resetShownPost,
    statements: 2,
    pages: 390,
  },
  {
    // Measured 58→194 pages.
    route: "GET /api/v1/public/clubs/{slug}/posts/{postSlug}",
    persona: null,
    method: "GET",
    url: () => `/api/v1/public/clubs/strandvikens-vk/posts/${POST_SLUG}`,
    reset: resetShownPost,
    statements: 2,
    pages: 260,
    // Reading the names: 14→25 pages, and 14→48 to plan it, from the larger
    // tables' statistics, which do not grow with a post or a club.
    settled: 40,
  },
  {
    // Measured 44→114 pages.
    route: "GET /api/v1/public/clubs/{slug}/media/{pictureId}/{size}",
    persona: null,
    method: "GET",
    url: () => `/api/v1/public/clubs/strandvikens-vk/media/${publicPost.picture}/480`,
    // A browser that has it: the bytes come from the storage, not from the database.
    headers: () => ({ "if-none-match": `"${publicPost.picture}-1-480"` }),
    reset: resetShownPost,
    statements: 2,
    pages: 155,
  },
  // The group's files and the blog inside the club (P3.29, ADR 0094).
  {
    // Measured 33→66 pages.
    route: "GET /api/v1/groups/{groupId}/files",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/files`,
    statements: 6,
    pages: 90,
  },
  {
    // Measured 610 pages at 600 posts: a page of posts from each reach, every row asked
    // by the row's policy, and their first pictures with today's consents. It
    // follows the page's length and the indexes' depth, not how many there are.
    route: "GET /api/v1/groups/{groupId}/posts",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/posts`,
    statements: 7,
    pages: 830,
  },
  {
    // Read with every page of a group, for its tab.
    // Measured 168 pages at 600 posts.
    route: "GET /api/v1/groups/{groupId}/posts/new",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/posts/new`,
    statements: 3,
    pages: 230,
  },
  {
    // Measured 577 pages at 600 posts, for the same reasons.
    route: "GET /api/v1/clubs/{clubId}/posts",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/posts`,
    statements: 3,
    pages: 780,
  },
  {
    // Measured 78→129 pages.
    route: "GET /api/v1/posts/{postId}",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/posts/${DEMO_POST_IDS.trip}`,
    statements: 6,
    pages: 175,
  },
  {
    // Each time somebody opens the group's blog.
    route: "POST /api/v1/groups/{groupId}/posts/seen",
    persona: "anna",
    method: "POST",
    url: () => `/api/v1/groups/${key("svk-f2017")}/posts/seen`,
    statements: 3,
    pages: 60,
  },
  {
    // From the club to the website: a new check of the text and the picture is asked for.
    // Measured 500→332 pages: the locks, the audit and the event of an approval, and who may.
    route: "PUT /api/v1/posts/{postId}/reach",
    persona: "erik",
    method: "PUT",
    url: () => `/api/v1/posts/${publicPost.id}/reach`,
    body: () => ({ reach: "public" }),
    reset: async () => {
      await resetShownPost();
      await t.query("admin", "UPDATE public_posts SET reach = 'club' WHERE id = $1", [
        publicPost.id,
      ]);
    },
    statements: 15,
    pages: 510,
  },
  {
    // Measured 128→195 pages.
    route: "GET /api/v1/groups/{groupId}/public-posts",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/public-posts`,
    statements: 7,
    pages: 260,
  },
  {
    // Measured 43→38 pages.
    route: "GET /api/v1/clubs/{clubId}/public-posts",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/public-posts?status=waiting`,
    mfa: true,
    statements: 6,
    pages: 70,
  },
  {
    // Measured 112→138 pages.
    route: "GET /api/v1/public-posts/{postId}",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/public-posts/${publicPost.id}`,
    statements: 8,
    pages: 190,
  },
  {
    // Measured 216→222 pages.
    route: "PUT /api/v1/groups/{groupId}/public-posts/{postId}",
    persona: "erik",
    method: "PUT",
    url: () => `/api/v1/groups/${key("svk-f2017")}/public-posts/${publicPost.id}`,
    body: () => ({ kind: "blog", title: "Budget", body: `Budget ${edits++}` }),
    statements: 13,
    pages: 300,
  },
  {
    // Measured 199→245 pages.
    route: "POST /api/v1/public-posts/{postId}/submit",
    persona: "johan",
    method: "POST",
    url: () => `/api/v1/public-posts/${DEMO_POST_IDS.waitingSenior}/submit`,
    reset: resetWaitingPost("draft"),
    statements: 12,
    pages: 330,
  },
  {
    // Measured 275→310 pages.
    route: "POST /api/v1/public-posts/{postId}/approve",
    persona: "anna",
    method: "POST",
    url: () => `/api/v1/public-posts/${DEMO_POST_IDS.waitingSenior}/approve`,
    body: () => ({ revision: 1 }),
    mfa: true,
    reset: resetWaitingPost("waiting"),
    statements: 15,
    pages: 420,
  },
  {
    // Measured 290→325 pages.
    route: "PUT /api/v1/public-posts/{postId}/pictures/{pictureId}",
    persona: "erik",
    method: "PUT",
    url: () => `/api/v1/public-posts/${publicPost.id}/pictures/${publicPost.picture}`,
    body: () => ({
      alt: `Budget ${edits++}`,
      recognisable: "picked",
      personIds: [key("elsa")],
    }),
    reset: resetPostPicture("ready"),
    statements: 19,
    pages: 430,
  },
  {
    // Measured 187→226 pages.
    route: "POST /api/v1/public-posts/{postId}/pictures/{pictureId}/uploaded",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/public-posts/${publicPost.id}/pictures/${publicPost.picture}/uploaded`,
    reset: resetPostPicture("uploading"),
    statements: 14,
    pages: 300,
  },
  {
    // Measured 294→846 pages: a page of 20 is read through one more index level,
    // and planned from larger statistics; 4,407 before it went from club to club.
    route: "GET /api/v1/me/public-appearances",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/public-appearances",
    statements: 2,
    pages: 1050,
    settled: 120,
  },
  {
    // Measured 359→515 pages.
    // P3.28 part C: +1 statement, which of the posts' latest 24 pictures a visitor may see now,
    // for the editor of the text about the club: all of them at once, never more.
    route: "GET /api/v1/clubs/{clubId}/public-site",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/public-site`,
    mfa: true,
    statements: 6,
    pages: 600,
  },
  {
    // Measured 358→475 pages (+1 statement as above: the answer is the same).
    route: "PATCH /api/v1/clubs/{clubId}/public-site",
    persona: "anna",
    method: "PATCH",
    url: () => `/api/v1/clubs/${key("svk")}/public-site`,
    body: () => ({ theme: "bold" }),
    mfa: true,
    statements: 7,
    pages: 600,
  },
  {
    // Measured 383→838 pages.
    route: "GET /api/v1/clubs/{clubId}/public-site/preview",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/public-site/preview`,
    mfa: true,
    statements: 2,
    pages: 1100,
  },
  {
    // Measured 9→10 pages.
    route: "GET /api/v1/clubs/{clubId}/public-contacts",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/public-contacts`,
    mfa: true,
    statements: 2,
    pages: 20,
  },
  {
    // Measured 59→152 pages.
    route: "GET /api/v1/groups/{groupId}/public-page",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/public-page`,
    mfa: true,
    statements: 6,
    pages: 210,
  },
  {
    // Measured 84→169 pages.
    route: "PATCH /api/v1/groups/{groupId}/public-page",
    persona: "erik",
    method: "PATCH",
    url: () => `/api/v1/groups/${key("svk-f2017")}/public-page`,
    body: () => ({ shows: "names" }),
    mfa: true,
    statements: 10,
    pages: 230,
  },
  {
    // Measured 29→69 pages.
    route: "GET /api/v1/clubs/{clubId}/public-marks/{item}/{sourceId}",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/public-marks/groups/${key("svk-herr")}`,
    mfa: true,
    statements: 3,
    pages: 100,
  },
  {
    // Measured 35→78 pages.
    route: "PUT /api/v1/clubs/{clubId}/public-marks/{item}/{sourceId}",
    persona: "anna",
    method: "PUT",
    url: () => `/api/v1/clubs/${key("svk")}/public-marks/groups/${key("svk-herr")}`,
    body: () => ({ shown: true }),
    mfa: true,
    statements: 4,
    pages: 110,
  },
  // Facility booking (P3.15, ADR 0079) on Strandvikens sporthall.
  {
    route: "GET /api/v1/clubs/{clubId}/booking-places",
    persona: "mats",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/booking-places`,
    // Measured 10→14 pages.
    statements: 3,
    pages: 40,
  },
  {
    // Whose system decides about a place (part D), with its spaces paired.
    route: "GET /api/v1/clubs/{clubId}/locations/{locationId}/booking-source",
    persona: "goran",
    method: "GET",
    url: () =>
      `/api/v1/clubs/${key("ikn")}/locations/${DEMO_ACTIVITY_IDS.norrbackaHall}/booking-source`,
    statements: 6,
    pages: 60,
  },
  {
    // A connection to an outside system and its last runs.
    route: "GET /api/v1/clubs/{clubId}/plugins/{pluginId}/connection",
    persona: "goran",
    method: "GET",
    mfa: true,
    url: () => `/api/v1/clubs/${key("ikn")}/plugins/dev.laganda.fake-booking/connection`,
    statements: 6,
    pages: 60,
  },
  {
    // A month of the hall.
    route: "GET /api/v1/clubs/{clubId}/booking-places/{placeId}/calendar",
    persona: "mats",
    method: "GET",
    url: () =>
      `/api/v1/clubs/${key("svk")}/booking-places/${DEMO_BOOKING_IDS.hall}/calendar?from=${bookingDay(7)}&to=${bookingDay(37)}`,
    // Measured 68→153 pages.
    statements: 3,
    pages: 220,
  },
  {
    // A weekly series over a year: a fixed number of statements.
    route: "POST /api/v1/clubs/{clubId}/booking-checks",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/booking-checks`,
    body: () => bookingSeries(),
    // One index probe per date and unit: about 240→330 pages.
    statements: 2,
    pages: 420,
  },
  {
    // The same series, confirmed at once.
    route: "POST /api/v1/groups/{groupId}/booking-requests",
    persona: "mats",
    method: "POST",
    url: () => `/api/v1/groups/${key("svk-f2017")}/booking-requests`,
    body: () => ({ ...bookingSeries(), purpose: "training", note: "budget" }),
    // Measured 8400→9000 (55 bookings and 110 taken units with their history) pages.
    statements: 16,
    pages: 11000,
    reset: async () => {
      await t.query("admin", "DELETE FROM booking_requests WHERE note = 'budget'");
      await forgetBookingHistory();
    },
  },
  {
    // An activity at a place that is booked (part C): saved and asked for.
    route: "POST /api/v1/groups/{groupId}/activities",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/groups/${key("svk-f2017")}/activities`,
    body: () => ({
      kind: "training",
      title: "budget",
      startsAt: `${bookingWednesday()}T08:00:00Z`,
      endsAt: `${bookingWednesday()}T09:00:00Z`,
      locationId: DEMO_ACTIVITY_IDS.strandvikenHall,
    }),
    // Measured 616→674 pages: the hall is booked at once, six units with their
    // indexes and foreign keys. (382→428 was a Sunday, when it is only asked for.)
    statements: 19,
    pages: 740,
    reset: () => forgetBudgetActivities(),
  },
  ...[60, 6].map((dates): Case => ({
    // A series books its place in the same number of statements however long it is.
    route: "POST /api/v1/groups/{groupId}/activity-series",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/groups/${key("svk-f2017")}/activity-series`,
    body: () => ({
      title: "budget",
      locationId: DEMO_ACTIVITY_IDS.strandvikenHall,
      rule: { freq: "daily", interval: 1, startTime: "08:00", durationMinutes: 60 },
      startsOn: bookingWednesday(),
      endsOn: bookingWednesday(dates - 1),
    }),
    // Measured 20500→22800 (60 dates of the whole hall: 60 activities, 60
    // bookings and 360 taken units with their history) pages.
    statements: 26,
    pages: 27000,
    reset: () => forgetBudgetActivities(),
  })),
  {
    route: "GET /api/v1/clubs/{clubId}/booking-requests",
    persona: "mats",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/booking-requests?status=approved&limit=50`,
    // Measured 178→190 pages.
    statements: 1,
    pages: 260,
  },
  {
    route: "GET /api/v1/groups/{groupId}/booking-requests",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/booking-requests?limit=50`,
    // Measured 192→240 pages.
    statements: 2,
    pages: 320,
  },
  {
    route: "GET /api/v1/me/booking-requests",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/booking-requests",
    // Measured 56→84 pages.
    statements: 1,
    pages: 120,
  },
  {
    // Ten times, two of them taken, each looked up once.
    route: "GET /api/v1/booking-requests/{bookingRequestId}",
    persona: "mats",
    method: "GET",
    url: () => `/api/v1/booking-requests/${DEMO_BOOKING_IDS.sundays}`,
    // Measured 187→261 pages.
    statements: 7,
    pages: 340,
  },
  {
    route: "POST /api/v1/booking-requests/{bookingRequestId}/decision",
    persona: "mats",
    method: "POST",
    url: () => `/api/v1/booking-requests/${DEMO_BOOKING_IDS.sundays}/decision`,
    body: () => ({ decision: "approve_free" }),
    // Measured 1800→2070 pages.
    statements: 18,
    pages: 2700,
    reset: async () => {
      await t.query(
        "admin",
        `WITH gone AS (DELETE FROM booking_occupancies WHERE booking_id IN
             (SELECT id FROM bookings WHERE request_id = $1)),
           b AS (UPDATE bookings SET status = 'requested' WHERE request_id = $1)
         UPDATE booking_requests SET status = 'requested', decided_at = NULL,
           decided_by_person_id = NULL WHERE id = $1`,
        [DEMO_BOOKING_IDS.sundays],
      );
      await forgetBookingHistory();
    },
  },
  {
    route: "PATCH /api/v1/groups/{groupId}/works/{workId}",
    persona: "britt",
    method: "PATCH",
    url: () => `/api/v1/groups/${key("smf-strandkoren")}/works/${ids.work}`,
    body: () => ({ minutes: 6, documentIds: [] }),
    // Measured 106→105 pages.
    statements: 10,
    pages: 150,
    reset: resetWork,
  },
  {
    route: "DELETE /api/v1/groups/{groupId}/works/{workId}",
    persona: "britt",
    method: "DELETE",
    url: () => `/api/v1/groups/${key("smf-strandkoren")}/works/${ids.work}`,
    // Measured 60→72 pages.
    statements: 5,
    pages: 110,
    reset: resetWork,
  },
  {
    route: "GET /api/v1/activities/{activityId}/works",
    persona: "aron",
    method: "GET",
    url: () => `/api/v1/activities/${DEMO_CONCERT_ID}/works`,
    // Measured 53→68 pages.
    statements: 5,
    pages: 110,
  },
  {
    route: "PUT /api/v1/activities/{activityId}/works",
    persona: "britt",
    method: "PUT",
    url: () => `/api/v1/activities/${DEMO_CONCERT_ID}/works`,
    body: () => ({ items: concertOrder.toReversed() }),
    // Measured 275→299 pages.
    statements: 12,
    pages: 380,
    reset: async () => {
      const { rows } = await t.query<{ workId: string; note: string | null }>(
        "admin",
        `SELECT work_id AS "workId", note FROM activity_works WHERE activity_id = $1
         ORDER BY sort_order`,
        [DEMO_CONCERT_ID],
      );
      concertOrder = rows;
    },
  },
  {
    route: "GET /api/v1/clubs/{clubId}/documents/{documentId}/versions/{versionId}/download",
    persona: "aron",
    method: "GET",
    url: () =>
      `/api/v1/clubs/${key("smf")}/documents/${ids.sheet}/versions/${ids.sheetVersion}/download`,
    // Measured 39→50 pages.
    statements: 6,
    pages: 90,
  },
  {
    route: "PUT /api/v1/groups/{groupId}/memberships/{membershipId}/fields",
    persona: "goran",
    method: "PUT",
    url: () => `/api/v1/groups/${key("ikn-f2015")}/memberships/${detailed}/fields`,
    body: () => ({ fields: { own_skor: true } }),
    // Measured 85→103 pages.
    statements: 5,
    pages: 130,
    reset: async () => {
      await t.query(
        "admin",
        `UPDATE groups g SET profile_key = NULL, profile_id = p.id
         FROM activity_profiles p WHERE g.id = $1 AND p.club_id = g.club_id AND p.name = 'Gåfotboll'`,
        [key("ikn-f2015")],
      );
      const { rows } = await t.query<{ id: string }>(
        "admin",
        `UPDATE group_memberships SET profile_fields = '{}' WHERE id = (
           SELECT id FROM group_memberships
           WHERE group_id = $1 AND function = 'member' AND valid_to IS NULL ORDER BY id LIMIT 1)
         RETURNING id`,
        [key("ikn-f2015")],
      );
      detailed = rows[0]!.id;
    },
  },
  {
    route: "GET /api/v1/groups/{groupId}/playing-time",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/groups/${key("ikn-p2012")}/playing-time`,
    // Measured 48→90 pages.
    // P3.23: the team's profile and the club's tools in one statement.
    statements: 8,
    pages: 140,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/match-formats",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/match-formats`,
    // Measured 2→2 pages.
    statements: 2,
    pages: 20,
  },
  // The forms a team plays, with the club's notes on their rules (P3.24).
  {
    route: "GET /api/v1/groups/{groupId}/match-formats",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/match-formats`,
    statements: 4,
    pages: 110,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/match-formats/{format}/rules",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/match-formats/volleyball_4v4_5/rules`,
    statements: 3,
    pages: 20,
  },
  // Governing documents and tasks (P2.4): Peter on IK Norrbacka's board, with
  // an action item and the board's minutes waiting for his signature.
  {
    route: "GET /api/v1/me/tasks",
    persona: "peter",
    method: "GET",
    url: () => "/api/v1/me/tasks",
    // app.my_tasks: 57 pages with a reused plan, 93 when PostgreSQL plans its
    // queries at each call (reading the catalogue). It chooses by sampled
    // statistics, so both occur on the same data; neither grows with it.
    statements: 2,
    pages: 100,
  },
  {
    route: "POST /api/v1/me/task-assignments/{assignmentId}/status",
    persona: "peter",
    method: "POST",
    url: () => `/api/v1/me/task-assignments/${ids.assignment}/status`,
    body: () => ({ status: "planned" }),
    statements: 3,
    pages: 70,
  },
  {
    route: "GET /api/v1/me/signature-requests",
    persona: "peter",
    method: "GET",
    url: () => "/api/v1/me/signature-requests",
    statements: 1,
    pages: 40,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/governing-documents/{documentId}",
    persona: "peter",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/governing-documents/${ids.minutes}`,
    statements: 11,
    pages: 90,
  },
  {
    // With pictures in the text (P3.28 part C): one question more, by the document.
    route: "GET /api/v1/clubs/{clubId}/governing-documents/{documentId}",
    persona: "peter",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/governing-documents/${PICTURED_DOCUMENT_ID}`,
    statements: 12,
    pages: 90,
  },
  // Announcements (P2.3, ADR 0053): Erik in IK Norrbacka's F2015.
  {
    route: "GET /api/v1/me/announcements",
    persona: "erik",
    method: "GET",
    url: () => "/api/v1/me/announcements",
    // The pinned ones and the rest in one question (0156), names by key and
    // audiences from the person's own rows (0157): 118 to 126 pages with the
    // large data, down from 278; room for the difference between machines.
    statements: 2,
    pages: 170,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/groups/{groupId}/announcements",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/groups/${key("ikn-f2015")}/announcements`,
    statements: 4,
    pages: 90,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/announcements/{announcementId}",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/announcements/${ids.announcement}`,
    statements: 5,
    pages: 80,
  },
  {
    // With pictures in the text (P3.28 part B): one question more, by the announcement.
    route: "GET /api/v1/clubs/{clubId}/announcements/{announcementId}",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/announcements/${PICTURED_ANNOUNCEMENT_ID}`,
    statements: 6,
    pages: 85,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/announcements/{announcementId}/read",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/clubs/${key("ikn")}/announcements/${ids.announcement}/read`,
    statements: 4,
    pages: 50,
  },
  // The file archive (P2.2, ADR 0049): Erik in IK Norrbacka's F2015.
  {
    route: "GET /api/v1/me/documents",
    persona: "erik",
    method: "GET",
    url: () => "/api/v1/me/documents",
    // One uploader lookup per club with files (Erik: SVK's welcome folder too, P3.18).
    statements: 3,
    // P3.8: Erik reads F2017's cash desk, so its receipt folder is his too.
    // Measured 287 on a CI runner (2026-12-13), above the earlier 280.
    pages: 320,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/folders",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/folders`,
    statements: 1,
    // P3.20: Volleybollsektionen's cash desk adds a receipt folder to SVK (was 30).
    pages: 35,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/groups/{groupId}/folders",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/groups/${key("ikn-f2015")}/folders`,
    statements: 2,
    pages: 90,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/folders/{folderId}",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/folders/${ids.folder}`,
    statements: 8,
    pages: 90,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/documents/{documentId}",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/documents/${ids.document}`,
    statements: 7,
    pages: 90,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/documents/{documentId}/download",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/documents/${ids.document}/download`,
    statements: 5,
    pages: 80,
  },
  {
    route: "GET /api/v1/activities/{activityId}/attachments",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/activities/${ids.cup}/attachments`,
    statements: 5,
    pages: 160,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/documents/seen",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/clubs/${key("ikn")}/documents/seen`,
    body: () => ({ groupId: key("ikn-f2015") }),
    statements: 1,
    pages: 20,
  },
  // The club's access state and plan (banners; P1.13 in the apps).
  {
    route: "GET /api/v1/clubs/{clubId}/entitlements",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/entitlements`,
    statements: 4,
    pages: 40,
  },
  ...(BILLING ? BILLING_CASES : []),
  // Group administration (P1.10a; the app adds members from P3.2 part C).
  {
    route: "GET /api/v1/groups/{groupId}/candidates",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/candidates?q=an&function=member`,
    // The name search's trigram pages vary by a few between runs (CI
    // measured 144 with SVK's two more members of P1.15 A3, 131 before);
    // the growth check below still bounds it against the data's size.
    statements: 3,
    pages: 160,
  },
  {
    route: "GET /api/v1/groups/{groupId}/archive-preview",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/archive-preview`,
    statements: 4,
    // P3.20: SVK F2017 is two levels below Volleybollsektionen; the ancestor
    // chain (authorization) reads two more groups (was 60).
    pages: 80,
  },
  {
    route: "GET /api/v1/groups/{groupId}/seasons",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/seasons`,
    statements: 2,
    // P3.20: SVK F2017 is two levels below Volleybollsektionen; the ancestor
    // chain (authorization) reads two more groups (was 50).
    pages: 70,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/seasons",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/seasons`,
    statements: 2,
    pages: 10,
  },
  // Protected identity (P1.12): Samira reads who opened Nadia's profile
  // (demo views in IKN); Anna, with a second factor, reads SVK's log.
  {
    route: "GET /api/v1/people/{personId}/access-log",
    persona: "samira",
    method: "GET",
    url: () => `/api/v1/people/${key("nadia")}/access-log`,
    statements: 3,
    pages: 30,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/profile-views",
    persona: "anna",
    method: "GET",
    mfa: true,
    url: () => `/api/v1/clubs/${key("svk")}/profile-views`,
    statements: 4,
    pages: 40,
  },
  // Calendar subscriptions (P1.11): the list (web and app) and the feeds
  // calendar apps fetch: Anna's "My schedule" for two children in two clubs,
  // Erik's F2017 group calendar (demo secrets, docs/seed-data.md). Both feeds
  // run the schedule query of the owner's family (answer links), as
  // GET /api/v1/me/schedule does. The answer links (GET/POST
  // /api/v1/calendar-answers/{token}) read one schedule entry and are left out.
  {
    route: "GET /api/v1/me/calendar-feeds",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/calendar-feeds",
    statements: 2,
    pages: 8,
  },
  {
    // P1.14: SVK F2017 runs until further notice, so the feed's 370 days ahead
    // hold about 105 of its sessions (12 before): the pages follow the feed's
    // size, which the window bounds, not the amount of data.
    route: "GET /cal/{secret}.ics (my schedule)",
    persona: "anna",
    method: "GET",
    url: () => "/cal/demo-anna-my-schedule.ics",
    // P2.10: the call-ups' branch of the schedule (ad hoc guests, revocations).
    statements: 7,
    pages: 640,
  },
  {
    route: "GET /cal/{secret}.ics (group)",
    persona: "erik",
    method: "GET",
    url: () => "/cal/demo-erik-f2017.ics",
    statements: 10,
    // 643 pages measured on a CI runner (2026-12-02): the pages read vary a
    // little between machines.
    pages: 700,
  },
  // Waiting lists (P1.10b; in the app from P3.2 part C). Writes that change the queue
  // (apply, offer, admit, accept) cannot run twice on the same data; their
  // statements are counted in waitlists.integration.test.ts.
  {
    route: "GET /api/v1/groups/{groupId}/waitlist",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/waitlist`,
    statements: 3,
    // P2.7b: the owner sees every applicant (six in F2017, two before).
    pages: 450,
  },
  {
    route: "GET /api/v1/groups/{groupId}/waitlist/summary",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/waitlist/summary`,
    statements: 3,
    pages: 110,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/waitlists",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/waitlists`,
    statements: 3,
    pages: 320,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/open-groups",
    persona: "henrik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/open-groups`,
    statements: 1,
    pages: 90,
  },
  {
    route: "GET /api/v1/me/waitlists",
    persona: "henrik",
    method: "GET",
    url: () => "/api/v1/me/waitlists",
    statements: 6,
    // P2.7b: the demo's queued children have their parents and join requests.
    // P3.23: 58→131 pages with the demo's two new clubs.
    pages: 150,
  },
  // Club-defined roles (P1.15 A2): the app's "my roles" (the relationship
  // set plus the club's roles by club), the roles page (roles with their
  // permissions and holder counts by the role indexes, and the people who
  // gave themselves a role) and who holds a permission (keyset by person).
  {
    route: "GET /api/v1/me/permissions",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/me/permissions?clubId=${key("svk")}`,
    // P2.7: the template roles' new permissions (plugins, grants, background
    // checks) are more role_permissions rows for each club's roles.
    // P2.11: one more template role (Klädansvarig) and three permissions.
    // P3.5: four bookkeeping permissions on seven template roles.
    // P3.8: the cash desk permissions on the template roles.
    // P3.22: the match permissions on the template roles.
    statements: 1,
    pages: 260,
  },
  // What the caller may do per group (the function search, once when its box
  // is first used): the club's groups by name, their profiles, their scopes.
  {
    route: "GET /api/v1/me/group-permissions",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/me/group-permissions?clubId=${key("svk")}&limit=200`,
    statements: 3,
    pages: 400,
  },
  {
    route: "GET /api/v1/club-types",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/club-types",
    // P1.15 B: the active club types with their roles (a small global catalogue,
    // one statement; each role's permissions by its key, about 75 pages).
    statements: 1,
    pages: 100,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/invitation-options",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/invitation-options`,
    // P1.15 A4: the club's active groups (groups_club_idx), its roles with
    // their permissions, the groups' ancestors in one statement. It grows
    // with the club's groups, not with the data (about 90 pages, 125 on the
    // larger data; P2.7's template permissions about 155).
    // P2.11: one more template role (Klädansvarig) and three permissions.
    // P3.5: four bookkeeping permissions on seven template roles.
    // P3.8: the cash desk permissions and SVK's group role "Läser lagkassan"
    // (125→213 pages).
    statements: 3,
    // P3.20: SVK F2017 is two levels below Volleybollsektionen; the ancestor
    // chain (authorization) reads two more groups. P3.23: the roles'
    // permissions are read once for the club (250→165 pages), then from an
    // index alone (96 pages).
    pages: 150,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/administrators",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/administrators`,
    // P1.15 A3: the administrators (app.club_administrators by the role and
    // person indexes) with the club's grace period, the open suspension
    // requests, the people's summaries.
    statements: 3,
    pages: 90,
  },
  // Administration in the app (P3.2): a role's holders, a member search to
  // give a role, the managers, the group roles one may give, a role's preview.
  {
    route: "GET /api/v1/clubs/{clubId}/role-matrix",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/role-matrix?roleId=${ids.role}&limit=50`,
    // Measured 3 statements, 8→13 pages.
    statements: 3,
    pages: 40,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/members",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/members?q=an&limit=10`,
    // The register's search (P1.9): measured 2 statements, 86→185 pages.
    // Sara may read fees: one more for the page's membership fees (P3.7,
    // by person index).
    statements: 3,
    pages: 260,
  },
  {
    // Everyone who misses some consent (P3.33 part F).
    route: "GET /api/v1/clubs/{clubId}/members",
    persona: "johan",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/members?missingConsent=any&limit=10`,
    // Only the web asks. The count goes through the club's members and their
    // consents by index: measured 3 statements, 198→400 pages.
    statements: 3,
    pages: 500,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/managers",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/managers`,
    // Measured 2 statements, 7→11 pages.
    statements: 2,
    pages: 30,
  },
  {
    route: "GET /api/v1/groups/{groupId}/assignable-roles",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/assignable-roles`,
    // The club's group roles and my permissions (no escalation): measured 2
    // statements, 139→211 pages.
    statements: 2,
    // P3.20: SVK F2017 is two levels below Volleybollsektionen; the ancestor
    // chain (authorization) reads two more groups (was 280).
    // P3.23: a permission more in the club managers' role, wider rows in groups
    // (301 measured, was 300).
    pages: 320,
  },
  // Members and joining in the app (P3.2 part B, #17).
  {
    route: "GET /api/v1/clubs",
    persona: "emma",
    method: "GET",
    url: () => "/api/v1/clubs?q=strand&limit=20",
    // The listed clubs by name (clubs_search index): measured 1 statement, 3→6 pages.
    statements: 1,
    pages: 20,
  },
  {
    route: "GET /api/v1/invitations/lookup",
    persona: "emma",
    method: "GET",
    url: () => "/api/v1/invitations/lookup?code=KNB7DEMA",
    // The invitation by its code's hash, its club, groups and roles, and the
    // club's language (one row by key; the text is written in it): measured
    // 4 statements, 11→6 pages.
    statements: 4,
    pages: 20,
  },
  {
    route: "GET /api/v1/me/join-requests",
    persona: "henrik",
    method: "GET",
    url: () => "/api/v1/me/join-requests",
    // Mine and my wards' requests with their clubs and people: measured 3
    // statements, 23→53 pages.
    statements: 3,
    pages: 90,
  },
  {
    route: "GET /api/v1/me/manager-handovers",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/manager-handovers",
    // Proposals to or from me (by the person indexes): measured 1 statement, 1 page.
    statements: 1,
    pages: 15,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/join-requests",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/join-requests?status=pending&limit=50`,
    // The club's pending requests (club and status index), the people and the
    // preferred groups: measured 3 statements, 88→189 pages.
    statements: 3,
    pages: 260,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/invitations",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/invitations`,
    // The club's invitations (club index), their group rows and creators:
    // measured 4 statements, 79→115 pages.
    statements: 4,
    pages: 180,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/roles/{roleId}/preview",
    persona: "sara",
    method: "POST",
    mfa: true,
    url: () => `/api/v1/clubs/${key("svk")}/roles/${ids.role}/preview`,
    body: () => ({ permissions: ["club.members.read"] }),
    // The role, its holders and their other roles: measured 4 statements, 50→63 pages;
    // 95→101 with the permissions of facility booking (P3.15).
    statements: 4,
    pages: 120,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/roles",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/roles`,
    // P1.15 B: plus the club type's template (by the club's row and the
    // template's keys) and the archived roles' keys; P2.7's template
    // permissions add a few pages.
    // P2.11: one more template role (Klädansvarig) and three permissions.
    // P3.5: four bookkeeping permissions on seven template roles.
    // P3.8: the cash desk permissions on the template roles.
    statements: 5,
    pages: 350,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/permissions/{permission}/holders",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/permissions/group.participate/holders?limit=50`,
    statements: 2,
    pages: 90,
  },
  // History panels and the audit log (P1.9, web only; ADR 0042). Read
  // through the history pool: the scope, the club rows' history, the global
  // rows' history, the current rows behind the page and the names it
  // mentions in one read-only transaction (at most five statements), then
  // the people for the presenter; the rest is authorization. The pages are
  // mostly one index probe per record and monthly partition: bounded by the
  // scope and the retention, not by the club's size.
  {
    route: "GET /api/v1/people/{personId}/history",
    // A member's history is the registrar's (P1.15 A2): Anna is also SVK's registrar.
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/people/${key("elsa")}/history?clubId=${key("svk")}`,
    statements: 9,
    pages: 900,
  },
  {
    route: "GET /api/v1/groups/{groupId}/history",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/history`,
    statements: 6,
    pages: 300,
  },
  {
    route: "GET /api/v1/activities/{activityId}/history",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/activities/${ids.activity}/history`,
    statements: 7,
    // P3.9: its load data makes the history larger, not the queries (170→252 pages).
    pages: 280,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/history",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/history`,
    // P2.9: 4 statements, 87→103 pages (SVK's history holds its programme now).
    // 2026-12-21: 73→104 locally, up to 78→122 in CI. The page of 51 changes is
    // read through record_changes_club_table_idx; with the load clubs writing
    // at the same time, SVK's newest rows lie on more heap pages, at most one
    // per row: bounded by the page size, not by the data.
    statements: 4,
    // P3.15: 110→143 (the hall's bookings are among the latest rows).
    // P3.9: 135→181 (so are the seed's claims, batch and buy-outs).
    // P3.11 part B: 157→243 (and the posts written while measuring).
    pages: 320,
    mfa: true,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/audit-events",
    persona: "sara",
    method: "GET",
    // A long page of what the seed did, which has something to name (one
    // statement more), and not what the other cases wrote last.
    url: () =>
      `/api/v1/clubs/${key("svk")}/audit-events?limit=100&to=${new Date(measuringSince).toISOString()}`,
    statements: 4,
    pages: 60,
    mfa: true,
  },
  {
    route: "GET /api/v1/me",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me",
    // The person, the account (with the right to the test server, S.4) and a
    // pending deletion (P1.8b).
    statements: 3,
    pages: 10,
  },
  {
    route: "GET /api/v1/me/clubs",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/clubs",
    statements: 1,
    pages: 25,
  },
  {
    route: "GET /api/v1/me/groups",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/groups",
    statements: 3,
    // With the groups for one occasion that hers are in: a few index pages per group (P3.39 C).
    pages: 50,
  },
  {
    route: "GET /api/v1/me/wards",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/wards",
    statements: 3,
    pages: 50,
  },
  {
    route: "GET /api/v1/me/wards/{personId}/guardians",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/me/wards/${key("elsa")}/guardians`,
    statements: 8,
    pages: 90,
  },
  {
    route: "GET /api/v1/me/schedule",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/me/schedule?${range()}`,
    // P2.10: one statement for the page's revoked call-ups.
    statements: 6,
    // P2.7c: SVK F2017's away match added one more activity (226 measured in CI).
    pages: 280,
  },
  {
    route: "GET /api/v1/me/events",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/events?limit=50",
    statements: 17,
    pages: 350,
  },
  {
    route: "GET /api/v1/me/sessions",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/sessions",
    statements: 0,
    pages: 0,
  },
  {
    route: "GET /api/v1/me/notifications",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/notifications",
    statements: 4,
    pages: 20,
  },
  {
    route: "GET /api/v1/me/notifications/unread-count",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/notifications/unread-count",
    statements: 1,
    pages: 10,
  },
  {
    route: "GET /api/v1/me/notification-settings",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/notification-settings",
    statements: 1,
    pages: 10,
  },
  {
    // The memberships of the reader and their children, then each of those clubs' automations.
    route: "GET /api/v1/me/message-automations",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/message-automations",
    statements: 1,
    pages: 60,
  },
  {
    route: "GET /api/v1/clubs/{clubId}",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}`,
    statements: 4,
    pages: 25,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/groups",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/groups?limit=200`,
    statements: 1,
    pages: 10,
  },
  {
    route: "GET /api/v1/groups/{groupId}",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}`,
    // The group, its owners, the number waiting (P1.10b) and (owners: Erik) its
    // places and whether it can be deleted (P1.10a).
    // P3.23: its activity profile in one statement.
    statements: 8,
    pages: 150,
  },
  {
    route: "GET /api/v1/groups/{groupId}/members",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/members?limit=50`,
    statements: 3,
    // P3.20: SVK F2017 is two levels below Volleybollsektionen; the ancestor
    // chain (authorization) reads two more groups (was 250).
    pages: 265,
  },
  {
    route: "GET /api/v1/people/{personId}",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/people/${key("elsa")}?clubId=${key("svk")}`,
    // P2.7d: the guardians' login emails for the registrar (one statement).
    statements: 8,
    pages: 110,
  },
  {
    route: "GET /api/v1/activities/{activityId}",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/activities/${ids.activity}`,
    // P2.10: one statement for my and my wards' revoked call-ups.
    // P3.23: the profile's details about the activity in one statement.
    // P3.15 part C: whether its place is booked, in one statement.
    statements: 10,
    // P3.20: SVK F2017 is two levels below Volleybollsektionen; the ancestor
    // chain (authorization) reads two more groups (was 150).
    pages: 220,
  },
  {
    route: "GET /api/v1/activities/{activityId}/responses/summary",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/activities/${ids.activity}/responses/summary`,
    // P2.10: the demo's activity and the Tuesday series now have a call-up (who is called up, per member).
    // P3.23: the answers by part of the group in one statement.
    statements: 7,
    pages: 240,
  },
  {
    route: "GET /api/v1/activities/{activityId}/responses",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/activities/${ids.activity}/responses?limit=200`,
    // P2.10: the demo's activity and the Tuesday series now have a call-up (who is called up, per member).
    statements: 6,
    pages: 400,
  },
  {
    route: "GET /api/v1/activities/{activityId}/attendance",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/activities/${ids.activity}/attendance`,
    // P2.10: the demo's activity and the Tuesday series now have a call-up (who is called up, per member).
    // P3.23: the parts of the group in one statement.
    statements: 9,
    pages: 300,
  },
  {
    route: "GET /api/v1/events/{eventId}",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/events/${ids.event}`,
    // One more with a fee (P3.6): the family's payment requests by registration.
    statements: 15,
    // P3.20: SVK F2017 is two levels below Volleybollsektionen; the ancestor
    // chain (authorization) reads two more groups (was 170).
    pages: 190,
  },
  {
    route: "GET /api/v1/meta/client",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/meta/client",
    statements: 0,
    pages: 0,
  },
  {
    route: "GET /api/v1/meta/source",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/meta/source",
    statements: 0,
    pages: 0,
  },
  // The map file that is served (P3.30): from object storage, kept a minute.
  {
    route: "GET /api/v1/maps/current",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/maps/current",
    statements: 0,
    pages: 0,
  },
  // The letters of the app's map: from memory.
  {
    route: "GET /api/v1/maps/glyphs/{version}/{font}/{file}",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/maps/glyphs/000000000000/Figtree/0-255.pbf",
    statements: 0,
    pages: 0,
  },
  // The hosting organisation: every web page's footer. Kept in memory for
  // half a minute, so at most one read of its single row. The operators'
  // page reads and saves the same row. Changing a name: the person's row.
  {
    route: "GET /api/v1/meta/hosting",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/meta/hosting",
    statements: 1,
    pages: 5,
  },
  {
    route: "GET /api/v1/ops/hosting",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/hosting",
    mfa: true,
    statements: 1,
    pages: 10,
  },
  {
    route: "PUT /api/v1/ops/hosting",
    persona: "operator",
    method: "PUT",
    url: () => "/api/v1/ops/hosting",
    body: () => ({ name: "Hosting", url: null, texts: { sv: "Text", en: null, nb: null } }),
    mfa: true,
    statements: 5,
    pages: 40,
  },
  // What running the installation costs (D.1): the account in one statement;
  // a change also writes the audit event, the record and the margin.
  {
    route: "GET /api/v1/ops/costs",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/costs",
    mfa: true,
    statements: 1,
    pages: 15,
  },
  {
    route: "POST /api/v1/ops/costs/entries",
    persona: "operator",
    method: "POST",
    url: () => "/api/v1/ops/costs/entries",
    body: () => ({ flow: "cost", month: COST_MONTH, kind: "maps", amountMinor: 100 }),
    mfa: true,
    statements: 6,
    pages: 60,
  },
  {
    route: "PATCH /api/v1/ops/costs/entries/{entryId}",
    persona: "operator",
    method: "PATCH",
    url: () => `/api/v1/ops/costs/entries/${COST_ENTRY_ID}`,
    body: () => ({ confirmed: true }),
    mfa: true,
    statements: 7,
    pages: 60,
  },
  {
    route: "PUT /api/v1/ops/costs/entries/{entryId}/months/{month}",
    persona: "operator",
    method: "PUT",
    url: () => `/api/v1/ops/costs/entries/${COST_SERIES_ID}/months/${COST_MONTH}`,
    body: () => ({ amountMinor: 100, confirmed: true }),
    mfa: true,
    statements: 7,
    // Half of them are the policies' question whether the operator has `billing`, per statement (62).
    pages: 65,
  },
  {
    route: "PUT /api/v1/ops/costs/settings",
    persona: "operator",
    method: "PUT",
    url: () => "/api/v1/ops/costs/settings",
    body: () => ({ warnFirstMonths: 9, warnSecondMonths: 7, limitMonths: 6, currency: "SEK" }),
    mfa: true,
    statements: 6,
    pages: 60,
  },
  // The limits for training programmes' files (P3.38): two tables of one row.
  {
    route: "GET /api/v1/ops/storage",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/storage",
    mfa: true,
    statements: 1,
    pages: 15,
  },
  {
    route: "PUT /api/v1/ops/storage",
    persona: "operator",
    method: "PUT",
    url: () => "/api/v1/ops/storage",
    body: () => ({ trainingFilmMb: 24, trainingPersonMb: 250, trainingTotalGb: 50 }),
    mfa: true,
    statements: 3,
    pages: 60,
    reset: async () => {
      await t.query("admin", "UPDATE ops.storage_settings SET training_film_mb = 25");
    },
  },
  // Statistics for the operator (P3.48 part A): the newest figure, a period's
  // points (here 90 days in six-hour steps, the most rows), its days, and (part
  // B) what was opened and pressed. 70 pages before part B, which reads a row per
  // day, function and platform: some 320 for 90 days, at most 2,600 for the two
  // years that are kept, and the same however many people or clubs there are.
  {
    route: "GET /api/v1/ops/statistics",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/statistics?period=quarter",
    mfa: true,
    statements: 4,
    pages: 400,
  },
  // Known vulnerabilities (S.8): the last look with its two numbers, and a page
  // of what was found. The table holds what one version's libraries have, some
  // tens of rows, whatever the installation holds.
  {
    route: "GET /api/v1/ops/vulnerabilities",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/vulnerabilities",
    mfa: true,
    statements: 2,
    pages: 10,
  },
  // What the web and the app count (P3.48 part B): added in memory, no SQL.
  {
    route: "POST /api/v1/statistics/use",
    persona: "anna",
    method: "POST",
    url: () => "/api/v1/statistics/use",
    body: () => ({ opened: [{ topic: "chat.mine", times: 1 }], presses: [] }),
    statements: 0,
    pages: 0,
  },
  // The installation's functions (P3.46): a row per function somebody has chosen for.
  {
    route: "GET /api/v1/ops/features",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/features",
    mfa: true,
    statements: 1,
    pages: 15,
  },
  {
    route: "PUT /api/v1/ops/features/{feature}",
    persona: "operator",
    method: "PUT",
    url: () => "/api/v1/ops/features/sponsors",
    // On, as in the configuration: turned off it would be gone for the cases after this.
    body: () => ({ choice: "on" }),
    mfa: true,
    // One at a time, the choices, the choice, its audit event, what the
    // operator did and the notice; then this process reads them again.
    // 7 statements, 82→88 pages.
    statements: 7,
    pages: 110,
    reset: async () => {
      await t.query("admin", "UPDATE ops.installation_features SET choice = 'env'");
    },
  },
  // Who may start a club (ADR 0018): one row, once somebody has chosen.
  {
    route: "GET /api/v1/ops/club-creation",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/club-creation",
    mfa: true,
    statements: 1,
    pages: 15,
  },
  {
    route: "PUT /api/v1/ops/club-creation",
    persona: "operator",
    method: "PUT",
    url: () => "/api/v1/ops/club-creation",
    body: () => ({ choice: "approval" }),
    mfa: true,
    // One at a time, the choice before, the choice, its audit event and what
    // the operator did; then this process reads it again.
    statements: 6,
    pages: 110,
    reset: async () => {
      await t.query("admin", "DELETE FROM ops.club_creation");
    },
  },
  // Keys to services outside and the mail server (P3.47): a row per secret somebody has changed.
  {
    route: "GET /api/v1/ops/secrets",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/secrets",
    mfa: true,
    statements: 2,
    pages: 30,
  },
  {
    route: "PUT /api/v1/ops/secrets/{name}",
    persona: "operator",
    method: "PUT",
    url: () => "/api/v1/ops/secrets/RIKSBANK_API_KEY",
    body: () => ({ value: "a-made-up-key" }),
    mfa: true,
    // One at a time, the value, the row about it (with history), its audit event, what the
    // operator did and the notice; then this process reads them again. 12 statements, 110 pages.
    statements: 12,
    pages: 150,
    reset: () => resetSecrets(),
  },
  {
    route: "DELETE /api/v1/ops/secrets/{name}",
    persona: "operator",
    method: "DELETE",
    url: () => "/api/v1/ops/secrets/RIKSBANK_API_KEY",
    mfa: true,
    // 10 statements, 105 pages.
    statements: 10,
    pages: 150,
    reset: () => resetSecrets(),
  },
  {
    route: "POST /api/v1/ops/secrets/mail/trial",
    persona: "operator",
    method: "POST",
    url: () => "/api/v1/ops/secrets/mail/trial",
    body: () => BUDGET_MAIL_SERVER,
    mfa: true,
    // 12 statements, 75 pages.
    statements: 12,
    pages: 110,
    reset: () => resetSecrets(),
  },
  {
    route: "POST /api/v1/ops/secrets/mail/confirm",
    persona: "operator",
    method: "POST",
    url: () => "/api/v1/ops/secrets/mail/confirm",
    body: () => ({ code: "12345678" }),
    mfa: true,
    // Without a login service, where the change is made at once: where there is one it is only
    // asked for, which is less. 15 statements, 164 pages.
    statements: 15,
    pages: 200,
    reset: () => resetSecrets(),
  },
  {
    route: "POST /api/v1/ops/secrets/mail/restore",
    persona: "operator",
    method: "POST",
    url: () => "/api/v1/ops/secrets/mail/restore",
    body: () => ({ to: "previous" }),
    mfa: true,
    // 13 statements, 181 pages.
    statements: 13,
    pages: 220,
    reset: () => resetSecrets(),
  },
  {
    route: "PATCH /api/v1/people/{personId}/name",
    persona: "anna",
    method: "PATCH",
    url: () => `/api/v1/people/${key("anna")}/name`,
    body: () => ({ givenName: "Anna", familyName: "Berg" }),
    statements: 5,
    pages: 60,
  },
  {
    route: "PUT /api/v1/activities/{activityId}/responses/{personId}",
    persona: "anna",
    method: "PUT",
    url: () => `/api/v1/activities/${ids.activity}/responses/${key("elsa")}`,
    body: () => ({ status: "attending" }),
    // P2.10: the roster's branch of those called up from other groups.
    // P3.23: the answers by part of the group in one statement.
    statements: 10,
    pages: 270,
  },
  {
    route: "POST /api/v1/me/notifications/read",
    persona: "anna",
    method: "POST",
    url: () => "/api/v1/me/notifications/read",
    body: () => ({ ids: [ids.activity] }),
    statements: 2,
    pages: 10,
  },
  // What is new in the product (P3.49): the texts are in memory, so the list
  // reads the account's row and nothing else, and seeing them is one update.
  {
    route: "GET /api/v1/news",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/news",
    statements: 1,
    pages: 10,
  },
  {
    route: "POST /api/v1/me/news/seen",
    persona: "anna",
    method: "POST",
    url: () => "/api/v1/me/news/seen",
    body: () => ({ upTo: 1 }),
    statements: 1,
    pages: 10,
  },
  // Chat (P2.1): "Mina chattar", a group's channels, a chat and its pages,
  // sending, read receipts. SVK F2017's team channel as Erik.
  {
    route: "GET /api/v1/me/chats",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/chats",
    statements: 12,
    pages: 150,
  },
  // A child's chats for their parent (P2.1 part B): Anna for Elsa.
  {
    route: "GET /api/v1/me/wards/{personId}/chats",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/me/wards/${key("elsa")}/chats`,
    statements: 12,
    pages: 150,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/groups/{groupId}/chats",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/groups/${key("svk-f2017")}/chats`,
    statements: 9,
    pages: 160,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/groups/{groupId}/leaders-chat",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/groups/${key("svk-f2017")}/leaders-chat`,
    statements: 2,
    pages: 160,
  },
  {
    // Whether "Send message" is shown on a person's page: a parent and the coach (P3.33).
    route: "GET /api/v1/clubs/{clubId}/direct-chats/{personId}",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/direct-chats/${key("erik")}`,
    statements: 2,
    pages: 110,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/groups/{groupId}/leaders-chat",
    // The chat he has (the seed's): found by its index, its leaders brought up to date.
    persona: "mikael",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/groups/${key("svk-f2017")}/leaders-chat`,
    statements: 18,
    pages: 560,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/chats/{chatId}",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/chats/${ids.chat}`,
    statements: 11,
    pages: 350,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/chats/{chatId}/messages",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/chats/${ids.chat}/messages`,
    statements: 7,
    pages: 60,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/chats/{chatId}/messages",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/chats/${ids.chat}/messages`,
    body: () => ({ body: "Budget" }),
    // The mute check (P2.1 B) and the outbox event for push (P2.1 C) included.
    statements: 10,
    // P3.20: SVK F2017 is two levels below Volleybollsektionen; the ancestor
    // chain (authorization) reads two more groups (was 140).
    pages: 155,
  },
  {
    // With somebody named (P3.44): who they are to the writer, that they are in
    // the chat, and the row of the name.
    route: "POST /api/v1/clubs/{clubId}/chats/{chatId}/messages",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/chats/${ids.chat}/messages`,
    body: () => ({
      body: "@Anna, budget",
      mentions: [{ personId: key("anna"), start: 0, length: 5 }],
    }),
    statements: 13,
    pages: 190,
  },
  {
    // The messages with the names in them: no statement more than without.
    route: "GET /api/v1/clubs/{clubId}/chats/{chatId}/messages",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/chats/${ids.chat}/messages`,
    statements: 7,
    pages: 65,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/chats/{chatId}/read",
    persona: "anna",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/chats/${ids.chat}/read`,
    body: () => ({ messageId: ids.message }),
    statements: 5,
    pages: 50,
  },
  {
    route: "POST /api/v1/realtime/tickets",
    persona: "anna",
    method: "POST",
    url: () => "/api/v1/realtime/tickets",
    statements: 2,
    pages: 20,
  },
  // Privacy (P1.8a).
  {
    route: "GET /api/v1/me/consents",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/consents",
    statements: 4,
    pages: 160,
  },
  {
    route: "GET /api/v1/people/{personId}/consents",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/people/${key("elsa")}/consents?clubId=${key("svk")}`,
    statements: 7,
    // P3.20: SVK F2017 is two levels below Volleybollsektionen; the ancestor
    // chain (authorization) reads two more groups (was 60).
    pages: 80,
  },
  {
    route: "PUT /api/v1/people/{personId}/consents/{purpose}",
    persona: "anna",
    method: "PUT",
    url: () => `/api/v1/people/${key("elsa")}/consents/video_publication?clubId=${key("svk")}`,
    body: () => ({ textVersion: "default:1" }),
    statements: 6,
    // P3.20: SVK F2017 is two levels below Volleybollsektionen; the ancestor
    // chain (authorization) reads two more groups (was 60).
    pages: 80,
  },
  {
    route: "GET /api/v1/groups/{groupId}/consents",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/consents`,
    statements: 5,
    pages: 400,
  },
  // Questions about personal data (P3.31): Mikael, SVK's contact, and what
  // Johan asked, which he has answered (the club's index by state, the case's
  // conversation by its own).
  {
    route: "GET /api/v1/clubs/{clubId}/privacy/overview",
    persona: "mikael",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/privacy/overview`,
    mfa: true,
    statements: 5,
    pages: 90,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/privacy/cases",
    persona: "mikael",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/privacy/cases?state=answered`,
    mfa: true,
    statements: 2,
    pages: 30,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/privacy/cases/{caseId}",
    persona: "mikael",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/privacy/cases/${privacyCaseId}`,
    mfa: true,
    statements: 4,
    pages: 70,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/privacy/cases/{caseId}/messages",
    persona: "mikael",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/privacy/cases/${privacyCaseId}/messages`,
    mfa: true,
    statements: 4,
    pages: 35,
  },
  {
    route: "GET /api/v1/me/privacy-cases",
    persona: "johan",
    method: "GET",
    url: () => "/api/v1/me/privacy-cases",
    statements: 2,
    pages: 15,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/privacy/my-cases/{caseId}",
    persona: "johan",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/privacy/my-cases/${privacyCaseId}`,
    statements: 3,
    pages: 35,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/privacy/my-cases/{caseId}/messages",
    persona: "johan",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/privacy/my-cases/${privacyCaseId}/messages`,
    statements: 2,
    pages: 30,
  },
  // Assessments and breaches (P3.31 parts B and C): a few rows per club.
  {
    route: "GET /api/v1/clubs/{clubId}/privacy/assessments",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/privacy/assessments`,
    statements: 4,
    pages: 60,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/privacy/assessments/{function}",
    persona: "mikael",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/privacy/assessments/public_page`,
    statements: 8,
    pages: 100,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/privacy/breaches",
    persona: "mikael",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/privacy/breaches?state=closed`,
    mfa: true,
    statements: 2,
    pages: 30,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/privacy/breaches/{breachId}",
    persona: "mikael",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/privacy/breaches/${privacyBreachId}`,
    mfa: true,
    statements: 5,
    pages: 60,
  },
  {
    route: "GET /api/v1/public/clubs/{slug}/privacy",
    persona: null,
    method: "GET",
    url: () => "/api/v1/public/clubs/strandvikens-vk/privacy",
    statements: 2,
    pages: 60,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/privacy",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/privacy`,
    statements: 4,
    pages: 20,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/privacy-policy",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/privacy-policy`,
    statements: 3,
    pages: 20,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/setting-decisions",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/setting-decisions`,
    statements: 2,
    pages: 20,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/consent-texts",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/consent-texts?purpose=photo_publication`,
    statements: 6,
    pages: 30,
  },
  {
    route: "GET /api/v1/me/clubs/{clubId}/assignments",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/me/clubs/${key("svk")}/assignments`,
    statements: 4,
    pages: 25,
  },
  {
    route: "GET /api/v1/me/clubs/{clubId}/leave-preview",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/me/clubs/${key("svk")}/leave-preview?personId=${key("elsa")}`,
    // One more since P3.7: the person's open fee invoices (by payer index).
    statements: 6,
    pages: 30,
  },
  {
    route: "GET /api/v1/me/data-exports",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/data-exports",
    // The requests, their subjects through the presenter (P1.8b).
    statements: 3,
    pages: 20,
  },
  {
    route: "GET /api/v1/me/account/deletion",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/account/deletion",
    // Wards and their logins, assignments in every club, a pending request.
    // Anna also holds the registrar role in her club since P1.15 A2: one more
    // assignment to explain, a few pages, not a cost that grows with the data.
    // One more since P3.7: open fee invoices per club (by payer index).
    statements: 4,
    pages: 90,
  },
  {
    route: "GET /api/v1/me/wards/{personId}/erasure",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/me/wards/${key("elsa")}/erasure`,
    // As the deletion preview, for one ward (only that ward's logins: 0157).
    statements: 5,
    pages: 75,
  },
  // Call-ups across groups (P2.10): the call-up page (the activity's groups,
  // guests and a search of the club), one person's toggle and the series'
  // grid of eight sessions, as Erik. The toggle is last: it sets the call-up.
  {
    route: "GET /api/v1/activities/{activityId}/invitees",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/activities/${ids.activity}/invitees?q=wi`,
    statements: 12,
    // P3.20: SVK F2017 is two levels below Volleybollsektionen; the ancestor
    // chain (authorization) reads two more groups (was 420).
    pages: 440,
  },
  {
    route: "GET /api/v1/activity-series/{seriesId}/invitees",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/activity-series/${ids.series}/invitees`,
    statements: 10,
    // P3.20: SVK F2017 is two levels below Volleybollsektionen; the ancestor
    // chain (authorization) reads two more groups (was 220).
    pages: 235,
  },
  {
    route: "PUT /api/v1/activities/{activityId}/invitees/{personId}",
    persona: "erik",
    method: "PUT",
    url: () => `/api/v1/activities/${ids.activity}/invitees/${key("elsa")}`,
    body: () => ({ calledUp: true }),
    statements: 19,
    // P3.20: SVK F2017 is two levels below Volleybollsektionen; the ancestor
    // chain (authorization) reads two more groups (was 360).
    pages: 380,
  },
  // The call-up in the app (ADR 0101): whether it follows the group, others of
  // the club by name, and a series' standing call-up, whose coming sessions
  // all follow in one request.
  {
    route: "PUT /api/v1/activities/{activityId}/invitees",
    persona: "erik",
    method: "PUT",
    url: () => `/api/v1/activities/${ids.activity}/invitees`,
    // As it is: the case before must find the same call-up again.
    body: () => ({ inviteesOnly: true, followsGroups: false }),
    statements: 18,
    pages: 330,
  },
  {
    route: "GET /api/v1/groups/{groupId}/callable-people",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/callable-people?q=an`,
    // The register's name search, measured with the same name as in the two
    // other cases of it. With "wi" it was 59→173 pages: the search itself
    // 14→91, as the small data has almost nobody of that name.
    statements: 6,
    pages: 200,
  },
  {
    route: "PUT /api/v1/activity-series/{seriesId}/invitees",
    persona: "erik",
    method: "PUT",
    url: () => `/api/v1/activity-series/${ids.series}/invitees`,
    body: () => ({ inviteesOnly: true, followsGroups: true }),
    statements: 18,
    pages: 330,
  },
  {
    route: "PUT /api/v1/activity-series/{seriesId}/invitees/{personId}",
    persona: "erik",
    method: "PUT",
    url: () => `/api/v1/activity-series/${ids.series}/invitees/${key("elsa")}`,
    body: () => ({ calledUp: true }),
    statements: 18,
    pages: 330,
  },
  // Clothing sizes (P2.11): mine and my wards' (the app's settings), the
  // twice-yearly "Stämmer" and the team's list for its leaders.
  {
    route: "GET /api/v1/me/sizes",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/sizes",
    statements: 5,
    pages: 130,
  },
  {
    route: "POST /api/v1/me/sizes/{personId}/confirm",
    persona: "anna",
    method: "POST",
    url: () => `/api/v1/me/sizes/${key("elsa")}/confirm`,
    statements: 4,
    pages: 90,
  },
  {
    route: "PUT /api/v1/me/sizes/{personId}",
    persona: "anna",
    method: "PUT",
    url: () => `/api/v1/me/sizes/${key("elsa")}`,
    body: () => ({ top: "140" }),
    statements: 4,
    pages: 90,
  },
  {
    route: "GET /api/v1/groups/{groupId}/sizes",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/sizes`,
    statements: 4,
    // P3.20: SVK F2017 is two levels below Volleybollsektionen; the ancestor
    // chain (authorization) reads two more groups (was 130).
    pages: 145,
  },
  // Payments (P3.6): Erik's open request for Maja (Höstcupen, 150 kr), his
  // list, starting a payment with the fake provider (the attempt removed
  // before each request) and asking about Sara's paid one, as the
  // app does while it waits; the event's paid column for its organiser and
  // the club's payments for Sara (treasurer, web). Each starts from the
  // person, the request or the club.
  {
    route: "GET /api/v1/me/payments",
    persona: "erik",
    method: "GET",
    url: () => "/api/v1/me/payments",
    statements: 6,
    pages: 120,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/payment-requests/{requestId}",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/payment-requests/${ids.majaRequest}`,
    statements: 8,
    pages: 120,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/payment-requests/{requestId}/payments",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/payment-requests/${ids.majaRequest}/payments`,
    body: () => ({ method: "fake" }),
    reset: async () => {
      await t.query("admin", "DELETE FROM payments WHERE request_id = $1", [ids.majaRequest]);
    },
    statements: 25,
    pages: 300,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/payments/{paymentId}/refresh",
    persona: "sara",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/payments/${ids.alvaPayment}/refresh`,
    statements: 10,
    pages: 150,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/events/{eventId}/payments",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/events/${ids.event}/payments`,
    statements: 11,
    pages: 170,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/payments",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/payments`,
    statements: 5,
    pages: 120,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/payments/{paymentId}",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/payments/${ids.alvaPayment}`,
    statements: 5,
    pages: 120,
  },
  // Member fees (P3.7): a parent's fees and invoices ("Avgifter och
  // betalningar"), Erik's overdue invoice with its reminder, the payer of a
  // child; the treasurer's invoices, plans, settings, the summary and the
  // reminder preview (from the partial index of unpaid invoices); a
  // leader's paid-or-not list for the group. Each starts from the person,
  // the invoice, the group or the club.
  {
    route: "GET /api/v1/me/fees",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/fees",
    statements: 6,
    pages: 90,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/fee-invoices/{invoiceId}",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/fee-invoices/${ids.erikInvoice}`,
    statements: 9,
    pages: 60,
  },
  {
    route: "GET /api/v1/people/{personId}/fee-payer",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/people/${key("elsa")}/fee-payer?clubId=${key("svk")}`,
    statements: 8,
    pages: 90,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/fee-invoices",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/fee-invoices`,
    statements: 5,
    pages: 100,
  },
  // The treasurer's sums lead here (P3.33 part F), from partial indexes.
  ...(["overdue", "credited"] as const).map((sum) => ({
    route: "GET /api/v1/clubs/{clubId}/fee-invoices",
    persona: "sara" as const,
    method: "GET" as const,
    url: () => `/api/v1/clubs/${key("svk")}/fee-invoices?sum=${sum}`,
    statements: 5,
    pages: 100,
  })),
  {
    route: "GET /api/v1/clubs/{clubId}/fee-plans",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/fee-plans`,
    statements: 3,
    pages: 20,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/fee-settings",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/fee-settings`,
    statements: 3,
    pages: 20,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/fees/summary",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/fees/summary`,
    statements: 3,
    pages: 20,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/invoice-reminders",
    persona: "sara",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/invoice-reminders`,
    body: () => ({ send: false }),
    statements: 7,
    pages: 80,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/groups/{groupId}/fees",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/groups/${key("svk-f2017")}/fees`,
    statements: 7,
    pages: 180,
  },
  // Fee runs in a job and the export (P3.10): the runs waiting (partial
  // index), one run, its invoices a page at a time, and the file of a year,
  // which starts from the club's invoices by issue date.
  {
    route: "GET /api/v1/clubs/{clubId}/invoice-runs",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/invoice-runs?state=open`,
    statements: 2,
    pages: 15,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/invoice-runs/{runId}",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/invoice-runs/${ids.previewedRun}`,
    statements: 2,
    pages: 15,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/invoice-runs/{runId}/drafts",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/invoice-runs/${ids.previewedRun}/drafts?limit=50`,
    statements: 4,
    pages: 110,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/fees/export",
    persona: "sara",
    method: "GET",
    url: () => {
      const year = new Date().getFullYear();
      return `/api/v1/clubs/${key("svk")}/fees/export?from=${year}-01-01&to=${year}-12-31&kind=invoices`;
    },
    statements: 2,
    pages: 50,
  },
  // One group's automations (P3.10): what its leader can add, those added
  // and one with its runs.
  {
    route: "GET /api/v1/groups/{groupId}/applets",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/applets`,
    statements: 3,
    pages: 110,
  },
  {
    route: "GET /api/v1/groups/{groupId}/automations",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/automations`,
    statements: 3,
    pages: 90,
  },
  {
    route: "GET /api/v1/groups/{groupId}/automations/{automationId}",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/automations/${ids.teamAutomation}`,
    statements: 3,
    pages: 90,
  },
  {
    route: "GET /api/v1/groups/{groupId}/automations/{automationId}/runs",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/automations/${ids.teamAutomation}/runs`,
    statements: 3,
    pages: 90,
  },
  // Automations (P3.18): the catalogue, the club's applets and its
  // installed automations with one's runs (the run log), switching one on
  // with one tap, a member's message from an automation and the operator's
  // review queue. Each starts from the club, the installation, the
  // message or the review status (partial indexes).
  {
    route: "GET /api/v1/applets",
    persona: "sara",
    method: "GET",
    url: () => "/api/v1/applets?limit=50",
    statements: 2,
    pages: 30,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/applets",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/applets`,
    statements: 2,
    pages: 15,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/automations",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/automations`,
    statements: 3,
    pages: 30,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/automations/{automationId}",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/automations/${ids.welcomeAutomation}`,
    statements: 3,
    pages: 30,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/automations/{automationId}/runs",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/automations/${ids.welcomeAutomation}/runs`,
    statements: 4,
    pages: 50,
  },
  {
    route: "PATCH /api/v1/clubs/{clubId}/automations/{automationId}",
    persona: "sara",
    method: "PATCH",
    url: () => `/api/v1/clubs/${key("svk")}/automations/${ids.welcomeAutomation}`,
    body: () => ({ enabled: true }),
    statements: 8,
    pages: 90,
  },
  {
    route: "GET /api/v1/me/automation-messages/{clubId}/{messageId}",
    persona: "peter",
    method: "GET",
    url: () => `/api/v1/me/automation-messages/${key("ikn")}/${ids.peterMessage}?locale=sv`,
    statements: 4,
    pages: 30,
  },
  {
    route: "GET /api/v1/ops/applet-reviews",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/applet-reviews",
    mfa: true,
    statements: 3,
    pages: 30,
  },
  // A team's matches from a calendar link (P3.43): the demo's Herr senior. By
  // the group's index, and each link's entries by the link's; never from all.
  {
    route: "GET /api/v1/groups/{groupId}/match-calendars",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-herr")}/match-calendars`,
    statements: 6,
    pages: 150,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/match-calendars",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/match-calendars`,
    statements: 2,
    pages: 60,
  },
  // Moving a match between clubs (P3.42 part D): Vera in Bergby asks SVK's F2017
  // and two teams by links. From the match, the request or the team, by their
  // indexes; what is in the way is one team's own calendar for some hours.
  {
    route: "GET /api/v1/activities/{activityId}/move",
    persona: "vera",
    who: () => VERA,
    method: "GET",
    url: () => `/api/v1/activities/${DEMO_MATCH_MOVE_IDS.match}/move`,
    reset: () => askedAgain(""),
    statements: 10,
    pages: 150,
  },
  {
    route: "POST /api/v1/activities/{activityId}/move/check",
    persona: "vera",
    who: () => VERA,
    method: "POST",
    url: () => `/api/v1/activities/${DEMO_MATCH_MOVE_IDS.match}/move/check`,
    body: () => ({ times: moveTimes() }),
    statements: 6,
    pages: 90,
  },
  {
    route: "GET /api/v1/activities/{activityId}/move-teams",
    persona: "vera",
    who: () => VERA,
    method: "GET",
    url: () => `/api/v1/activities/${DEMO_MATCH_MOVE_IDS.match}/move-teams?q=strand`,
    statements: 3,
    pages: 100,
  },
  {
    route: "POST /api/v1/activities/{activityId}/move",
    persona: "vera",
    who: () => VERA,
    method: "POST",
    url: () => `/api/v1/activities/${DEMO_MATCH_MOVE_IDS.match}/move`,
    body: () => ({
      times: moveTimes(),
      reason: "place",
      words: "Budget",
      teams: [{ clubId: key("svk"), groupId: key("svk-f2017") }],
      links: [{ name: "Budget" }],
    }),
    reset: () => askedAgain("withdrawn"),
    statements: 23,
    pages: 480,
  },
  {
    route: "PUT /api/v1/activities/{activityId}/moves/{moveId}/words",
    persona: "vera",
    who: () => VERA,
    method: "PUT",
    url: () => `/api/v1/activities/${DEMO_MATCH_MOVE_IDS.match}/moves/${matchMove.id}/words`,
    body: () => ({ words: "Budget" }),
    reset: () => askedAgain(""),
    statements: 14,
    pages: 190,
  },
  {
    route: "POST /api/v1/activities/{activityId}/moves/{moveId}/withdraw",
    persona: "vera",
    who: () => VERA,
    method: "POST",
    url: () => `/api/v1/activities/${DEMO_MATCH_MOVE_IDS.match}/moves/${matchMove.id}/withdraw`,
    reset: () => askedAgain(""),
    statements: 12,
    pages: 230,
  },
  {
    route: "POST /api/v1/activities/{activityId}/moves/{moveId}/teams/{askId}/confirm",
    persona: "vera",
    who: () => VERA,
    method: "POST",
    url: () =>
      `/api/v1/activities/${DEMO_MATCH_MOVE_IDS.match}/moves/${matchMove.id}/teams/${matchMove.link}/confirm`,
    body: () => ({ answeredAt: MOVE_ANSWERED }),
    reset: () => askedAgain(""),
    statements: 14,
    pages: 200,
  },
  {
    route: "POST /api/v1/activities/{activityId}/moves/{moveId}/teams/{askId}/link",
    persona: "vera",
    who: () => VERA,
    method: "POST",
    url: () =>
      `/api/v1/activities/${DEMO_MATCH_MOVE_IDS.match}/moves/${matchMove.id}/teams/${matchMove.link}/link`,
    reset: () => askedAgain(""),
    statements: 15,
    pages: 290,
  },
  {
    route: "DELETE /api/v1/activities/{activityId}/moves/{moveId}/teams/{askId}",
    persona: "vera",
    who: () => VERA,
    method: "DELETE",
    url: () =>
      `/api/v1/activities/${DEMO_MATCH_MOVE_IDS.match}/moves/${matchMove.id}/teams/${matchMove.link}`,
    reset: () => askedAgain(""),
    statements: 15,
    pages: 250,
  },
  // The move itself: the activity's own rules, as when a leader changes its time.
  {
    route: "POST /api/v1/activities/{activityId}/moves/{moveId}/choose",
    persona: "vera",
    who: () => VERA,
    method: "POST",
    url: () => `/api/v1/activities/${DEMO_MATCH_MOVE_IDS.match}/moves/${matchMove.id}/choose`,
    body: () => ({ timeId: matchMove.time }),
    reset: () => askedAgain("agreed"),
    statements: 31,
    pages: 560,
  },
  {
    route: "GET /api/v1/groups/{groupId}/match-moves",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/match-moves`,
    reset: () => askedAgain(""),
    // A page of twenty, each read in the club that asks (61→657 pages): the demo has one.
    statements: 2,
    pages: 850,
    settled: 640,
  },
  {
    route: "GET /api/v1/groups/{groupId}/match-moves/{askId}",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/match-moves/${matchMove.ask}`,
    reset: () => askedAgain(""),
    statements: 3,
    pages: 210,
  },
  {
    route: "PUT /api/v1/groups/{groupId}/match-moves/{askId}/answer",
    persona: "erik",
    method: "PUT",
    url: () => `/api/v1/groups/${key("svk-f2017")}/match-moves/${matchMove.ask}/answer`,
    body: () => ({
      answers: matchMove.times.map((timeId) => ({ timeId, can: true })),
      activityId: DEMO_MATCH_MOVE_IDS.theirMatch,
      seenAnsweredAt: null,
    }),
    reset: () => askedAgain(""),
    statements: 8,
    pages: 560,
  },
  {
    route: "GET /api/v1/public/match-moves/{key}",
    persona: null,
    method: "GET",
    url: () => `/api/v1/public/match-moves/${MOVE_KEY}`,
    reset: () => askedAgain(""),
    statements: 1,
    pages: 65,
  },
  // Watches (P3.19): the club's sources and watches, the inbox (keyset)
  // with its unread count, marking an item read or handled, forwarding it
  // as a draft, and the operators' source list. Each starts from the club's
  // subscriptions and each source's items by (source, time) (indexes),
  // never from all items; the unread count stops at 100.
  {
    route: "GET /api/v1/clubs/{clubId}/watch-sources",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/watch-sources`,
    statements: 1,
    pages: 30,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/watches",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/watches`,
    statements: 1,
    pages: 20,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/watches/items",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/watches/items?limit=30`,
    statements: 1,
    // A page per followed source from its item index (the next 31 of
    // each, about one heap page per item as items of many sources arrive
    // together), merged: the cost follows the subscriptions and the page.
    pages: 260,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/watches/items/unread-count",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/watches/items/unread-count`,
    statements: 1,
    pages: 50,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/watches/items/{itemId}/read",
    persona: "sara",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/watches/items/${watch.item}/read`,
    statements: 2,
    pages: 40,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/watches/items/{itemId}/handled",
    persona: "sara",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/watches/items/${watch.item}/handled`,
    statements: 2,
    pages: 40,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/watches/items/{itemId}/forward",
    persona: "sara",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/watches/items/${watch.item}/forward`,
    body: () => ({}),
    statements: 9,
    pages: 220,
  },
  {
    route: "GET /api/v1/ops/watch-sources",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/watch-sources?limit=50",
    mfa: true,
    statements: 1,
    pages: 50,
  },
  // The operator console's pages (P3.26 part B): they read last night's
  // numbers and the failed jobs, never the clubs' large tables.
  {
    route: "GET /api/v1/ops/overview",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/overview",
    mfa: true,
    // The forum's cases before it leave rows behind that the counts' indexes
    // would fetch one by one: as if autovacuum had been there.
    reset: async () => {
      await t.query("admin", "VACUUM forums, forum_threads, forum_reports, forum_decisions");
    },
    // Twelve of them are the backup status (the last run of each kind).
    // What waits in the forum (P3.42 part B; only where it is on): 38 pages
    // became 50. Three index reads that stop at a hundred, however much waits.
    statements: 17,
    pages: 54,
  },
  {
    route: "GET /api/v1/ops/clubs",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/clubs?limit=50",
    mfa: true,
    statements: 2,
    pages: 30,
  },
  {
    route: "GET /api/v1/ops/clubs/{clubId}",
    persona: "operator",
    method: "GET",
    url: () => `/api/v1/ops/clubs/${key("svk")}`,
    mfa: true,
    // Also with an open invitation from an operator: its waiting time and whether it was seen.
    statements: 6,
    // The job queue is read whole: here everything the seed enqueued, no worker
    // running, and not what the cases above enqueued.
    pages: 110,
    reset: forgetNewJobs,
  },
  {
    route: "GET /api/v1/ops/club-creation-requests",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/club-creation-requests?status=pending&limit=50",
    mfa: true,
    statements: 1,
    pages: 20,
  },
  {
    route: "GET /api/v1/ops/jobs",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/jobs",
    mfa: true,
    statements: 3,
    // The job queue is read whole: here everything the seed enqueued, no worker
    // running, and not what the cases above enqueued.
    pages: 110,
    reset: forgetNewJobs,
  },
  {
    route: "GET /api/v1/ops/applets",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/applets?limit=50",
    mfa: true,
    statements: 2,
    pages: 70,
  },
  {
    route: "GET /api/v1/ops/database-report",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/database-report?days=7",
    mfa: true,
    statements: 2,
    pages: 30,
  },
  {
    route: "GET /api/v1/ops/operators",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/operators",
    mfa: true,
    statements: 1,
    pages: 20,
  },
  {
    route: "GET /api/v1/ops/operator-actions",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/operator-actions?limit=50",
    mfa: true,
    statements: 1,
    pages: 20,
  },
  // Updates of the server (P3.26 part E): asked again every few seconds while
  // one is under way.
  {
    route: "GET /api/v1/ops/server-updates",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/server-updates",
    mfa: true,
    statements: 3,
    pages: 15,
  },
  // The rest of the server (part E2), likewise.
  {
    route: "GET /api/v1/ops/server-maintenance",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/server-maintenance",
    mfa: true,
    statements: 3,
    pages: 15,
  },
  // Who may switch the app to the test server (S.4).
  {
    route: "GET /api/v1/ops/test-users",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/test-users?limit=50",
    mfa: true,
    statements: 1,
    pages: 20,
  },
  // Messages to the clubs (part C): the counts are kept on the message and per
  // club, so no page counts the clubs or the receipts.
  {
    route: "GET /api/v1/ops/platform-messages",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/platform-messages?limit=50",
    mfa: true,
    statements: 2,
    pages: 20,
  },
  {
    route: "GET /api/v1/ops/platform-messages/{messageId}",
    persona: "operator",
    method: "GET",
    url: () => `/api/v1/ops/platform-messages/${ids.platformMessage}`,
    mfa: true,
    statements: 2,
    pages: 30,
  },
  {
    route: "GET /api/v1/ops/platform-messages/{messageId}/unconfirmed",
    persona: "operator",
    method: "GET",
    url: () => `/api/v1/ops/platform-messages/${ids.platformMessage}/unconfirmed?limit=50`,
    mfa: true,
    statements: 3,
    pages: 30,
  },
  // Support cases (part D): each by its keys, the lists by their indexes; what
  // the access opens is one page at a time, with its line in the club's log first.
  {
    route: "GET /api/v1/clubs/{clubId}/support-cases",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/support-cases?limit=50`,
    mfa: true,
    statements: 1,
    pages: 30,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/support-cases/{caseId}",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/support-cases/${ids.supportCase}`,
    mfa: true,
    statements: 3,
    pages: 40,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/support-cases",
    persona: "sara",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/support-cases`,
    body: () => ({ subject: "Budget", body: "Budget", page: "/clubs" }),
    mfa: true,
    reset: async () => {
      await forgetSupportWrites();
      await t.query("admin", "DELETE FROM support_cases WHERE created_at > $1 AND club_id = $2", [
        measuringSince,
        key("svk"),
      ]);
    },
    statements: 7,
    pages: 165,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/support-cases/{caseId}/messages",
    persona: "sara",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/support-cases/${ids.supportCase}/messages`,
    body: () => ({ body: "Budget" }),
    mfa: true,
    reset: forgetSupportWrites,
    statements: 5,
    pages: 110,
  },
  {
    route: "PUT /api/v1/clubs/{clubId}/support-cases/{caseId}/access",
    persona: "sara",
    method: "PUT",
    url: () => `/api/v1/clubs/${key("svk")}/support-cases/${ids.supportCase}/access`,
    body: () => ({ hours: 24 }),
    mfa: true,
    reset: forgetSupportWrites,
    statements: 5,
    pages: 150,
  },
  {
    route: "DELETE /api/v1/clubs/{clubId}/support-cases/{caseId}/access",
    persona: "sara",
    method: "DELETE",
    url: () => `/api/v1/clubs/${key("svk")}/support-cases/${ids.supportCase}/access`,
    mfa: true,
    reset: forgetSupportWrites,
    statements: 3,
    pages: 55,
  },
  {
    route: "GET /api/v1/ops/support/cases",
    persona: "volunteer",
    method: "GET",
    url: () => "/api/v1/ops/support/cases?limit=50",
    mfa: true,
    statements: 1,
    pages: 120,
  },
  {
    route: "GET /api/v1/ops/support/cases/{caseId}",
    persona: "volunteer",
    method: "GET",
    url: () => `/api/v1/ops/support/cases/${ids.supportCase}`,
    mfa: true,
    statements: 4,
    pages: 50,
  },
  {
    route: "POST /api/v1/ops/support/cases/{caseId}/take",
    persona: "volunteer",
    method: "POST",
    url: () => `/api/v1/ops/support/cases/${ids.freeSupportCase}/take`,
    body: () => supportNote,
    mfa: true,
    reset: forgetSupportWrites,
    statements: 5,
    pages: 90,
  },
  {
    route: "POST /api/v1/ops/support/cases/{caseId}/messages",
    persona: "volunteer",
    method: "POST",
    url: () => `/api/v1/ops/support/cases/${ids.supportCase}/messages`,
    body: () => ({ ...supportNote, body: "Budget" }),
    mfa: true,
    reset: forgetSupportWrites,
    statements: 8,
    pages: 180,
  },
  {
    route: "POST /api/v1/ops/support/cases/{caseId}/notes",
    persona: "volunteer",
    method: "POST",
    url: () => `/api/v1/ops/support/cases/${ids.supportCase}/notes`,
    body: () => ({ body: "Budget" }),
    mfa: true,
    reset: forgetSupportWrites,
    statements: 4,
    pages: 70,
  },
  {
    route: "POST /api/v1/ops/support/cases/{caseId}/close",
    persona: "volunteer",
    method: "POST",
    url: () => `/api/v1/ops/support/cases/${ids.supportCase}/close`,
    body: () => supportNote,
    mfa: true,
    reset: forgetSupportWrites,
    statements: 6,
    pages: 130,
  },
  {
    route: "GET /api/v1/ops/support/cases/{caseId}/access/settings",
    persona: "volunteer",
    method: "GET",
    url: () => `/api/v1/ops/support/cases/${ids.supportCase}/access/settings`,
    mfa: true,
    statements: 4,
    pages: 60,
  },
  {
    route: "GET /api/v1/ops/support/cases/{caseId}/access/groups",
    persona: "volunteer",
    method: "GET",
    url: () => `/api/v1/ops/support/cases/${ids.supportCase}/access/groups`,
    mfa: true,
    statements: 4,
    pages: 70,
  },
  {
    route: "GET /api/v1/ops/support/cases/{caseId}/access/roles",
    persona: "volunteer",
    method: "GET",
    url: () => `/api/v1/ops/support/cases/${ids.supportCase}/access/roles`,
    mfa: true,
    statements: 4,
    pages: 70,
  },
  {
    route: "GET /api/v1/ops/support/cases/{caseId}/access/members",
    persona: "volunteer",
    method: "GET",
    url: () => `/api/v1/ops/support/cases/${ids.supportCase}/access/members`,
    mfa: true,
    // A page of members with their groups, each by its keys: measured 352→646 pages.
    statements: 5,
    pages: 800,
  },
  {
    route: "GET /api/v1/me/platform-messages/{messageId}",
    persona: "kari",
    method: "GET",
    url: () => `/api/v1/me/platform-messages/${ids.platformMessage}?locale=sv`,
    statements: 1,
    pages: 30,
  },
  {
    route: "POST /api/v1/me/platform-messages/{messageId}/read",
    persona: "kari",
    method: "POST",
    url: () => `/api/v1/me/platform-messages/${ids.platformMessage}/read`,
    reset: unreadPlatformMessage,
    statements: 3,
    pages: 40,
  },
  {
    route: "POST /api/v1/me/platform-messages/{messageId}/confirm",
    persona: "kari",
    method: "POST",
    url: () => `/api/v1/me/platform-messages/${ids.platformMessage}/confirm`,
    reset: unreadPlatformMessage,
    statements: 4,
    // Three tables with their checks, the record history and the club's log.
    pages: 130,
  },
  // Dietary needs (P3.4): mine and my wards' (the app's settings), a
  // parent saves and withdraws a child's, the team's list for its leaders.
  // The family's age rules are read in one go (not per person).
  {
    route: "GET /api/v1/me/dietary",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/dietary",
    statements: 5,
    pages: 90,
  },
  {
    route: "PUT /api/v1/me/dietary/{personId}",
    persona: "anna",
    method: "PUT",
    url: () => `/api/v1/me/dietary/${key("elsa")}`,
    body: () => ({
      choices: ["vegetarian", "nut_allergy"],
      severe: ["nut_allergy"],
      consent: true,
    }),
    statements: 7,
    pages: 130,
  },
  {
    route: "DELETE /api/v1/me/dietary/{personId}",
    persona: "anna",
    method: "DELETE",
    url: () => `/api/v1/me/dietary/${key("elsa")}`,
    statements: 4,
    pages: 80,
  },
  {
    route: "GET /api/v1/groups/{groupId}/dietary",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/dietary`,
    statements: 4,
    pages: 100,
  },
  // My training (P3.25): the page's one request (people, workouts, sums and
  // the clubs' sessions of a month), a workout sent twice, read and changed.
  {
    route: "GET /api/v1/me/training",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/me/training?${trainingMonth()}`,
    statements: 5,
    pages: 200,
  },
  {
    route: "PUT /api/v1/me/training/consent",
    persona: "erik",
    method: "PUT",
    url: () => "/api/v1/me/training/consent",
    body: () => ({ textVersion: TRAINING_CONSENT_TEXT_VERSION }),
    statements: 5,
    pages: 100,
  },
  {
    route: "GET /api/v1/me/workouts",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/workouts",
    statements: 3,
    pages: 90,
  },
  {
    route: "POST /api/v1/me/workouts",
    persona: "anna",
    method: "POST",
    url: () => "/api/v1/me/workouts",
    body: () => ({
      clientId: uuidv7(),
      form: "run",
      startedAt: new Date(Date.now() - 3_600_000).toISOString(),
      timeZone: "Europe/Stockholm",
      distanceM: 5000,
      durationS: 1500,
      note: "Bra",
    }),
    statements: 6,
    pages: 130,
  },
  {
    route: "GET /api/v1/me/workouts/{workoutId}",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/me/workouts/${ids.workout}`,
    statements: 4,
    pages: 40,
  },
  {
    route: "PATCH /api/v1/me/workouts/{workoutId}",
    persona: "anna",
    method: "PATCH",
    url: () => `/api/v1/me/workouts/${ids.workout}`,
    body: () => ({
      form: "run",
      startedAt: new Date(Date.now() - 86_400_000).toISOString(),
      timeZone: "Europe/Stockholm",
      distanceM: 5100,
      note: "Bra",
    }),
    statements: 5,
    // Measured 57→81: one's own workout needs no look at one's children (0244).
    pages: 95,
  },
  // Sharing workouts with a team's leaders (P3.25 part D): Alva's and Maja's
  // with F2017, whose leader Erik is; Sara chooses for Alva, who is nine.
  {
    route: "GET /api/v1/groups/{groupId}/shared-workouts",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/shared-workouts?limit=50`,
    statements: 4,
    // Measured 264→574.
    pages: 650,
  },
  {
    route: "GET /api/v1/groups/{groupId}/shared-workouts/{workoutId}",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/shared-workouts/${sharedWorkout.id}`,
    statements: 3,
    // Measured 93→220: the leaders of the team, its choices and the comments, by keys.
    pages: 245,
  },
  {
    route: "POST /api/v1/groups/{groupId}/shared-workouts/{workoutId}/comments",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/groups/${key("svk-f2017")}/shared-workouts/${sharedWorkout.id}/comments`,
    body: () => ({ text: "Bra" }),
    statements: 9,
    // Measured 196→406.
    pages: 460,
  },
  {
    route: "GET /api/v1/groups/{groupId}/training-tips",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/training-tips`,
    statements: 4,
    // Measured 55→131.
    pages: 150,
  },
  {
    route: "POST /api/v1/groups/{groupId}/training-tips",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/groups/${key("svk-f2017")}/training-tips`,
    body: () => ({ form: "run", title: "Budget" }),
    statements: 11,
    // Measured 184→216.
    pages: 250,
  },
  {
    route: "GET /api/v1/me/training/shares",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/me/training/shares?personId=${key("alva")}`,
    statements: 3,
    // Measured 94→158.
    pages: 180,
  },
  {
    route: "PUT /api/v1/me/training/shares/{groupId}",
    persona: "sara",
    method: "PUT",
    url: () => `/api/v1/me/training/shares/${key("svk-f2017")}`,
    body: () => ({
      personId: key("alva"),
      scope: "all",
      includeOlder: true,
      textVersion: TRAINING_SHARE_TEXT_VERSION,
    }),
    statements: 4,
    // Measured 129→199.
    pages: 230,
  },
  {
    route: "GET /api/v1/me/workouts/{workoutId}/sharing",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/me/workouts/${sharedWorkout.id}/sharing`,
    statements: 2,
    // Measured 80→128.
    pages: 150,
  },
  {
    route: "PUT /api/v1/me/workouts/{workoutId}/sharing/{groupId}",
    persona: "sara",
    method: "PUT",
    url: () => `/api/v1/me/workouts/${sharedWorkout.id}/sharing/${key("svk-f2017")}`,
    body: () => ({ choice: "shared" }),
    statements: 4,
    // Measured 121→187.
    pages: 215,
  },
  {
    route: "GET /api/v1/me/workouts/{workoutId}/as-shared",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/me/workouts/${sharedWorkout.id}/as-shared`,
    statements: 3,
    // Measured 32→46.
    pages: 55,
  },
  {
    route: "GET /api/v1/me/workouts/{workoutId}/comments",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/me/workouts/${sharedWorkout.id}/comments`,
    statements: 4,
    // Measured 67→124.
    pages: 145,
  },
  {
    route: "POST /api/v1/me/workouts/{workoutId}/comments",
    persona: "sara",
    method: "POST",
    url: () => `/api/v1/me/workouts/${sharedWorkout.id}/comments`,
    body: () => ({ groupId: key("svk-f2017"), text: "Tack" }),
    statements: 9,
    // Measured 144→202.
    pages: 230,
  },
  {
    route: "GET /api/v1/me/training/tips",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/me/training/tips?personId=${key("alva")}`,
    statements: 3,
    // Measured 77→197.
    pages: 225,
  },
  {
    route: "GET /api/v1/me/training/tips/{tipId}",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/me/training/tips/${sharedWorkout.tip}?personId=${key("alva")}`,
    statements: 3,
    // Measured 45→66.
    pages: 80,
  },
  {
    route: "POST /api/v1/me/training/tips/{tipId}/dismiss",
    persona: "sara",
    method: "POST",
    url: () => `/api/v1/me/training/tips/${sharedWorkout.aside}/dismiss?personId=${key("alva")}`,
    statements: 2,
    // Measured 25→39.
    pages: 50,
  },
  // Friends (P3.25 part E): Aron has twenty, of whom Johan is one, and sings in
  // a choir whose other members he may ask.
  {
    route: "GET /api/v1/me/training/friends",
    persona: "aron",
    method: "GET",
    url: () => `/api/v1/me/training/friends`,
    statements: 2,
    // Measured 354→467.
    pages: 550,
  },
  {
    route: "PUT /api/v1/me/training/friends/sharing",
    persona: "aron",
    method: "PUT",
    url: () => `/api/v1/me/training/friends/sharing`,
    body: () => ({ scope: "all" }),
    statements: 4,
    // Measured 39→48.
    pages: 60,
  },
  {
    route: "POST /api/v1/me/training/friends/questions",
    persona: "aron",
    method: "POST",
    url: () => `/api/v1/me/training/friends/questions`,
    body: () => ({ personId: FRIENDS.stranger }),
    reset: resetFriends,
    statements: 4,
    // Measured 104→177.
    pages: 210,
  },
  {
    route: "POST /api/v1/me/training/friends/questions/{questionId}/answer",
    persona: "aron",
    method: "POST",
    url: () => `/api/v1/me/training/friends/questions/${FRIENDS.question}/answer`,
    body: () => ({ accept: true }),
    reset: resetFriends,
    statements: 3,
    // Measured 86→109.
    pages: 130,
  },
  {
    route: "POST /api/v1/me/training/friends/code",
    persona: "aron",
    method: "POST",
    url: () => `/api/v1/me/training/friends/code`,
    reset: resetFriends,
    statements: 3,
    // Measured 39→49.
    pages: 60,
  },
  {
    route: "POST /api/v1/me/training/friends/code/use",
    persona: "aron",
    method: "POST",
    url: () => `/api/v1/me/training/friends/code/use`,
    body: () => ({ code: FRIENDS.code }),
    reset: resetFriends,
    statements: 4,
    // Measured 110→144.
    pages: 170,
  },
  {
    route: "DELETE /api/v1/me/training/friends/{personId}",
    persona: "aron",
    method: "DELETE",
    url: () => `/api/v1/me/training/friends/${FRIENDS.friend}`,
    reset: resetFriends,
    statements: 2,
    // Measured 103→107.
    pages: 130,
  },
  {
    route: "GET /api/v1/me/training/friends/feed",
    persona: "aron",
    method: "GET",
    url: () => `/api/v1/me/training/friends/feed?limit=20`,
    statements: 2,
    // Measured 469→823.
    pages: 950,
  },
  {
    route: "GET /api/v1/me/training/friends/comments",
    persona: "aron",
    method: "GET",
    url: () => `/api/v1/me/training/friends/comments`,
    statements: 1,
    // Measured 22→71.
    pages: 90,
  },
  {
    route: "GET /api/v1/groups/{groupId}/training-friends/candidates",
    persona: "aron",
    method: "GET",
    url: () => `/api/v1/groups/${key("smf-strandkoren")}/training-friends/candidates`,
    statements: 4,
    // Measured 592→793.
    pages: 920,
  },
  {
    route: "GET /api/v1/friend-workouts/{workoutId}",
    persona: "aron",
    method: "GET",
    url: () => `/api/v1/friend-workouts/${FRIENDS.shown}`,
    statements: 2,
    // Measured 64→151.
    pages: 180,
  },
  {
    route: "PUT /api/v1/friend-workouts/{workoutId}/cheer",
    persona: "aron",
    method: "PUT",
    url: () => `/api/v1/friend-workouts/${FRIENDS.shown}/cheer`,
    statements: 3,
    // Measured 89→124.
    pages: 150,
  },
  {
    route: "POST /api/v1/friend-workouts/{workoutId}/comments",
    persona: "aron",
    method: "POST",
    url: () => `/api/v1/friend-workouts/${FRIENDS.shown}/comments`,
    body: () => ({ text: "Bra" }),
    reset: resetFriends,
    statements: 5,
    // Measured 146→196.
    pages: 230,
  },
  {
    route: "GET /api/v1/me/workouts/{workoutId}/friends",
    persona: "johan",
    method: "GET",
    url: () => `/api/v1/me/workouts/${FRIENDS.workout}/friends`,
    statements: 2,
    // Measured 43→71.
    pages: 90,
  },
  {
    route: "PUT /api/v1/me/workouts/{workoutId}/friends",
    persona: "johan",
    method: "PUT",
    url: () => `/api/v1/me/workouts/${FRIENDS.workout}/friends`,
    body: () => ({ choice: "default" }),
    statements: 4,
    // Measured 71→99.
    pages: 120,
  },
  {
    route: "POST /api/v1/me/workouts/{workoutId}/friends/comments",
    persona: "johan",
    method: "POST",
    url: () => `/api/v1/me/workouts/${FRIENDS.workout}/friends/comments`,
    body: () => ({ friendId: key("aron"), text: "Tack" }),
    reset: resetFriends,
    statements: 5,
    // Measured 103→131.
    pages: 160,
  },
  {
    route: "GET /api/v1/ops/training-friends/reports",
    persona: "operator",
    method: "GET",
    url: () => `/api/v1/ops/training-friends/reports?status=open`,
    mfa: true,
    statements: 1,
    // Measured 16→27.
    pages: 40,
  },
  // Programmes between friends (P3.38 part C): Johan has given Aron nine, and
  // Aron ten friends three each, of a programme that he has changed since.
  {
    route: "POST /api/v1/me/training-programmes/{trainingProgrammeId}/friends",
    persona: "aron",
    method: "POST",
    url: () => `/api/v1/me/training-programmes/${FRIEND_GIFTS.programme}/friends`,
    body: () => ({ clientId: uuidv7(), personIds: FRIEND_GIFTS.friends }),
    reset: resetFriendGifts,
    statements: 9,
    // Measured 2516→2731 (ten friends).
    pages: 3100,
  },
  {
    route: "GET /api/v1/me/training/friend-programmes/given",
    persona: "aron",
    method: "GET",
    url: () => `/api/v1/me/training/friend-programmes/given?limit=20`,
    statements: 2,
    // Measured 442→689.
    pages: 800,
  },
  {
    route: "POST /api/v1/friend-programmes/{friendProgrammeId}/newest",
    persona: "aron",
    method: "POST",
    url: () => `/api/v1/friend-programmes/${FRIEND_GIFTS.given}/newest`,
    reset: resetFriendGifts,
    statements: 8,
    // Measured 416→457.
    pages: 530,
  },
  {
    route: "GET /api/v1/me/training/friend-programmes",
    persona: "aron",
    method: "GET",
    url: () => `/api/v1/me/training/friend-programmes`,
    statements: 2,
    // Measured 164→374.
    pages: 430,
  },
  {
    route: "GET /api/v1/friend-programmes/{friendProgrammeId}",
    persona: "aron",
    method: "GET",
    url: () => `/api/v1/friend-programmes/${FRIEND_GIFTS.got}`,
    statements: 2,
    // Measured 73→155.
    pages: 180,
  },
  {
    route: "POST /api/v1/friend-programmes/{friendProgrammeId}/add",
    persona: "aron",
    method: "POST",
    url: () => `/api/v1/friend-programmes/${FRIEND_GIFTS.got}/add`,
    body: () => ({ revision: 1 }),
    reset: resetFriendGifts,
    statements: 8,
    // Measured 256→383.
    pages: 440,
  },
  {
    route: "POST /api/v1/friend-programmes/{friendProgrammeId}/put-aside",
    persona: "aron",
    method: "POST",
    url: () => `/api/v1/friend-programmes/${FRIEND_GIFTS.got}/put-aside`,
    reset: resetFriendGifts,
    statements: 2,
    // Measured 103→186.
    pages: 215,
  },
  {
    route: "GET /api/v1/ops/training-friends/programme-reports",
    persona: "operator",
    method: "GET",
    url: () => `/api/v1/ops/training-friends/programme-reports?status=open`,
    mfa: true,
    statements: 1,
    // Measured 13→17.
    pages: 30,
  },
  // A plan for one person's development (P3.41): Elsa's with F2017, whose
  // leaders Erik and Sara are; Anna decides for her, who is nine.
  {
    route: "GET /api/v1/me/development-plans",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/me/development-plans?personId=${key("elsa")}`,
    statements: 4,
    pages: 230,
  },
  {
    route: "GET /api/v1/development-plans/{planId}",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/development-plans/${developmentPlan.id}`,
    statements: 7,
    pages: 810,
  },
  {
    route: "GET /api/v1/development-plans/{planId}/followups",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/development-plans/${developmentPlan.id}/followups?limit=50`,
    statements: 3,
    pages: 200,
  },
  {
    route: "POST /api/v1/development-plans/{planId}/followups",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/development-plans/${developmentPlan.id}/followups`,
    body: () => ({ text: "Budget" }),
    statements: 12,
    pages: 810,
  },
  {
    route: "PUT /api/v1/development-plans/{planId}/followups/{followupId}",
    persona: "erik",
    method: "PUT",
    url: () =>
      `/api/v1/development-plans/${developmentPlan.id}/followups/${developmentPlan.followup}`,
    body: () => ({ text: "Budget" }),
    statements: 5,
    pages: 530,
  },
  // Follow-ups on time (part C): Aron's, in the choir, has works to choose and under a goal.
  {
    route: "GET /api/v1/development-plans/{planId} (works)",
    persona: "aron",
    method: "GET",
    url: () => `/api/v1/development-plans/${choirPlanId}`,
    statements: 12,
    pages: 530,
  },
  {
    route: "GET /api/v1/development-plans/{planId}/goal-choices",
    persona: "aron",
    method: "GET",
    url: () => `/api/v1/development-plans/${choirPlanId}/goal-choices?limit=50`,
    statements: 6,
    pages: 200,
  },
  {
    route: "GET /api/v1/development-plans/{planId}/followup-templates",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/development-plans/${developmentPlan.id}/followup-templates`,
    statements: 2,
    pages: 60,
  },
  {
    route: "PUT /api/v1/development-plans/{planId}/next-followup",
    persona: "erik",
    method: "PUT",
    url: () => `/api/v1/development-plans/${developmentPlan.id}/next-followup`,
    body: () => ({ day: new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10) }),
    reset: async () => {
      await t.query(
        "admin",
        "UPDATE development_plans SET next_on = NULL, next_chosen_on = NULL WHERE id = $1",
        [developmentPlan.id],
      );
    },
    statements: 7,
    pages: 590,
  },
  // Its conversation (part B): the first message is there from the start.
  {
    route: "GET /api/v1/development-plans/{planId}/conversation",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/development-plans/${developmentPlan.id}/conversation?limit=50`,
    statements: 8,
    pages: 600,
  },
  {
    route: "POST /api/v1/development-plans/{planId}/conversation/messages",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/development-plans/${developmentPlan.id}/conversation/messages`,
    body: () => ({ text: "Budget" }),
    // Everybody who reads it is found, for the real-time event.
    statements: 13,
    pages: 1450,
  },
  {
    route: "PUT /api/v1/development-plans/{planId}/conversation/messages/{messageId}",
    persona: "erik",
    method: "PUT",
    url: () =>
      `/api/v1/development-plans/${developmentPlan.id}/conversation/messages/${developmentPlan.message}`,
    body: () => ({ text: `Budget ${uuidv7()}` }),
    statements: 10,
    pages: 920,
  },
  {
    route: "PUT /api/v1/development-plans/{planId}/conversation/read",
    persona: "anna",
    method: "PUT",
    url: () => `/api/v1/development-plans/${developmentPlan.id}/conversation/read`,
    body: () => ({ messageId: developmentPlan.message }),
    statements: 3,
    pages: 150,
  },
  {
    route: "GET /api/v1/development-plans/{planId}/draft",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/development-plans/${developmentPlan.id}/draft`,
    statements: 2,
    pages: 40,
  },
  {
    route: "PUT /api/v1/development-plans/{planId}/draft",
    persona: "erik",
    method: "PUT",
    url: () => `/api/v1/development-plans/${developmentPlan.id}/draft`,
    body: () => ({ text: "Budget" }),
    statements: 4,
    pages: 500,
  },
  {
    route: "POST /api/v1/development-plans/{planId}/goals",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/development-plans/${developmentPlan.id}/goals`,
    body: () => ({ text: "Budget" }),
    reset: resetDevelopmentPlan,
    statements: 12,
    pages: 780,
  },
  {
    route: "PUT /api/v1/development-plans/{planId}/goals/{goalId}",
    persona: "anna",
    method: "PUT",
    url: () => `/api/v1/development-plans/${developmentPlan.id}/goals/${developmentPlan.goal}`,
    body: () => ({ text: "Budget" }),
    statements: 10,
    pages: 550,
  },
  {
    route: "PUT /api/v1/development-plans/{planId}/goals/{goalId}/status",
    persona: "anna",
    method: "PUT",
    url: () =>
      `/api/v1/development-plans/${developmentPlan.id}/goals/${developmentPlan.goal}/status`,
    body: () => ({ status: "reached" }),
    reset: resetDevelopmentPlan,
    statements: 7,
    pages: 540,
  },
  {
    route: "GET /api/v1/groups/{groupId}/development-plans",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/development-plans?limit=50`,
    statements: 5,
    pages: 310,
  },
  {
    route: "GET /api/v1/groups/{groupId}/development-plan-offers",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/development-plan-offers`,
    statements: 4,
    pages: 60,
  },
  {
    route: "POST /api/v1/groups/{groupId}/development-plan-offers",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/groups/${key("svk-f2017")}/development-plan-offers`,
    body: () => ({ personId: key("maja") }),
    reset: resetDevelopmentPlan,
    statements: 11,
    pages: 490,
  },
  {
    route: "GET /api/v1/groups/{groupId}/development-plan-settings",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/development-plan-settings`,
    statements: 3,
    pages: 60,
  },
  // The gym (part C): a session of eight exercises, one's exercises with the
  // last time, and one exercise's progress.
  {
    route: "POST /api/v1/me/workouts",
    persona: "anna",
    method: "POST",
    url: () => "/api/v1/me/workouts",
    body: () => ({
      clientId: uuidv7(),
      form: "gym",
      startedAt: new Date(Date.now() - 3_600_000).toISOString(),
      timeZone: "Europe/Stockholm",
      exercises: gymSession(),
    }),
    statements: 6,
    // Eight rows, each with its history, its foreign key and four indexes (357 with the load data).
    pages: 400,
  },
  {
    route: "GET /api/v1/me/exercises",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/exercises",
    statements: 2,
    pages: 150,
  },
  {
    route: "GET /api/v1/me/exercises/{exerciseId}/progress",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/me/exercises/${ids.gymExercise}/progress`,
    statements: 2,
    pages: 90,
  },
  // One's own figures over time (P3.38 part D): Mikael has trained every other
  // day for more than three years, with ten splits and four exercises each time.
  {
    route: "GET /api/v1/me/training/development",
    persona: "mikael",
    method: "GET",
    url: () => "/api/v1/me/training/development",
    statements: 2,
    pages: 60,
  },
  {
    route: "GET /api/v1/me/training/development/{form}",
    persona: "mikael",
    method: "GET",
    url: () => "/api/v1/me/training/development/run",
    statements: 3,
    pages: 250,
    // Measured 43→230 pages with 3 and 603 workouts of ten splits: one's own, by the
    // indexes, two years of them for the months and at most the 5,000 newest with splits.
    settled: 130,
  },
  {
    route: "GET /api/v1/me/exercises/{exerciseId}/development",
    persona: "mikael",
    method: "GET",
    url: () => `/api/v1/me/exercises/${OVER_TIME_EXERCISE}/development`,
    statements: 2,
    pages: 150,
    // Measured 32→137 pages with 3 and 603 times: at most the 5,000 newest are read.
    settled: 60,
  },
  // Own programmes (P3.38): the list, one with its picture and when its
  // sessions were done, saving, and a session done from it.
  {
    route: "GET /api/v1/me/training-programmes",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/training-programmes",
    // Measured 48→82 pages, all of the growth in the index levels of the access helper.
    statements: 2,
    pages: 95,
  },
  {
    route: "POST /api/v1/me/training-programmes",
    persona: "anna",
    method: "POST",
    url: () => "/api/v1/me/training-programmes",
    body: () => ({ clientId: uuidv7(), content: programmeContent() }),
    // Measured 146→231 pages: ten thousand characters are kept beside the row.
    statements: 6,
    pages: 260,
    reset: resetProgrammes,
  },
  {
    route: "GET /api/v1/me/training-programmes/{trainingProgrammeId}",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/me/training-programmes/${ids.trainingProgramme}`,
    // Measured 29→61 pages.
    statements: 4,
    pages: 75,
  },
  {
    route: "PUT /api/v1/me/training-programmes/{trainingProgrammeId}",
    persona: "anna",
    method: "PUT",
    url: () => `/api/v1/me/training-programmes/${spareProgramme.id}`,
    body: () => ({ revision: 1, content: programmeContent() }),
    // Measured 160→221 pages: the text again, the old one out.
    statements: 6,
    pages: 250,
    reset: resetProgrammes,
  },
  {
    route: "DELETE /api/v1/me/training-programmes/{trainingProgrammeId}",
    persona: "anna",
    method: "DELETE",
    url: () => `/api/v1/me/training-programmes/${spareProgramme.id}`,
    // Measured 115→134. Raised from 120 with P3.38 part B: a trigger keeps the
    // pictures and films that others have by a programme that was given, and
    // two more foreign keys are looked up. The same for every programme.
    statements: 4,
    pages: 145,
    reset: resetProgrammes,
  },
  {
    route: "POST /api/v1/me/workouts",
    persona: "anna",
    method: "POST",
    url: () => "/api/v1/me/workouts",
    body: () => ({
      clientId: uuidv7(),
      form: "run",
      startedAt: new Date(Date.now() - 3_600_000).toISOString(),
      timeZone: "Europe/Stockholm",
      programme: { programmeId: ids.trainingProgramme, sessionId: ids.trainingSession },
    }),
    statements: 7,
    pages: 150,
  },
  // A picture for one. "Sent" takes its cheapest path (looked at already): the
  // first call asks the storage, and adds the state and the event (2 more).
  {
    route: "POST /api/v1/me/training-media",
    persona: "anna",
    method: "POST",
    url: () => "/api/v1/me/training-media",
    body: () => ({
      id: uuidv7(),
      kind: "picture",
      contentType: "image/jpeg",
      size: 250_000,
      shows: "nobody",
    }),
    // Measured 90→140 pages.
    statements: 6,
    pages: 160,
    reset: async () => {
      await t.query(
        "admin",
        "DELETE FROM training_media WHERE person_id = $1 AND programme_id IS NULL",
        [key("anna")],
      );
    },
  },
  {
    route: "GET /api/v1/me/training-media/{trainingMediaId}",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/me/training-media/${ids.programmePicture}`,
    statements: 2,
    pages: 40,
  },
  {
    route: "POST /api/v1/me/training-media/{trainingMediaId}/sent",
    persona: "anna",
    method: "POST",
    url: () => `/api/v1/me/training-media/${ids.programmePicture}/sent`,
    statements: 2,
    pages: 40,
  },
  // Programmes that a leader gives (P3.38 part B): a team with ten of them,
  // Alva's as her mother reads and answers them, and as the leader gives one.
  {
    route: "GET /api/v1/groups/{groupId}/given-programmes",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/given-programmes?limit=20`,
    // Measured 100→260 pages.
    statements: 4,
    pages: 290,
  },
  {
    route: "POST /api/v1/groups/{groupId}/given-programmes",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/groups/${key("svk-f2017")}/given-programmes`,
    body: () => ({ clientId: uuidv7(), content: programmeContent() }),
    // Measured 364→537 pages.
    statements: 16,
    pages: 600,
  },
  {
    route: "GET /api/v1/me/training/given-programmes",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/me/training/given-programmes?personId=${key("alva")}`,
    // Measured 138→230 pages.
    statements: 4,
    pages: 260,
  },
  {
    route: "GET /api/v1/given-programmes/{givenProgrammeId}",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/given-programmes/${givenProgramme.id}`,
    // Measured 189→267 pages.
    statements: 4,
    pages: 300,
  },
  {
    route: "POST /api/v1/given-programmes/{givenProgrammeId}/add",
    persona: "sara",
    method: "POST",
    url: () => `/api/v1/given-programmes/${givenProgramme.id}/add`,
    body: () => ({ personId: key("alva"), revision: 1 }),
    // Measured 463→663 pages.
    statements: 16,
    pages: 740,
    reset: async () => {
      await t.query("admin", "DELETE FROM training_programmes WHERE person_id = $1", [key("alva")]);
    },
  },
  {
    route: "POST /api/v1/given-programmes/{givenProgrammeId}/put-aside",
    persona: "sara",
    method: "POST",
    url: () => `/api/v1/given-programmes/${givenProgramme.id}/put-aside?personId=${key("alva")}`,
    // Measured 167→251 pages.
    statements: 4,
    pages: 280,
    reset: async () => {
      await t.query("admin", "DELETE FROM given_programme_answers WHERE person_id = $1", [
        key("alva"),
      ]);
    },
  },
  // Profile pictures (P3.3): a parent sets their child's picture (the
  // upload link, the "uploaded" call, the state while the worker processes
  // it) and removes it. Repeated calls of "uploaded" take its cheapest path
  // (already processing); its first call adds the audit event and the
  // outbox event (2 statements more).
  {
    route: "POST /api/v1/people/{personId}/picture/uploads",
    persona: "anna",
    method: "POST",
    url: () => `/api/v1/people/${key("elsa")}/picture/uploads`,
    body: () => ({ contentType: "image/jpeg", size: 250_000 }),
    statements: 8,
    pages: 120,
  },
  {
    route: "POST /api/v1/people/{personId}/picture/uploads/{pictureId}/complete",
    persona: "anna",
    method: "POST",
    url: () => `/api/v1/people/${key("elsa")}/picture/uploads/${ids.picture}/complete`,
    statements: 4,
    pages: 60,
  },
  {
    route: "GET /api/v1/people/{personId}/picture",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/people/${key("elsa")}/picture`,
    statements: 4,
    pages: 60,
  },
  {
    route: "DELETE /api/v1/people/{personId}/picture",
    persona: "anna",
    method: "DELETE",
    url: () => `/api/v1/people/${key("elsa")}/picture?clubId=${key("svk")}`,
    statements: 4,
    pages: 60,
  },
  // Team cash desks (P3.8): IKN P2012's desk, kept by Peter (its team
  // manager and IKN's treasurer, books kept for the budgets) and read by
  // Ahmed (head coach, also through the families' summary). In IKN, so the
  // desks' writes do not fill SVK's history, audit log and vouchers. Each starts from the desk (by ID or its group's
  // unique index), its entries' (desk, date) and its contributions' indexes;
  // the overview from the club's desks. Writes lock the desk's row.
  {
    route: "GET /api/v1/clubs/{clubId}/cash-desks",
    persona: "peter",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/cash-desks`,
    statements: 7,
    pages: 40,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/cash-desks",
    persona: "peter",
    method: "POST",
    mfa: true,
    url: () => `/api/v1/clubs/${key("ikn")}/cash-desks`,
    body: () => ({ groupId: cashDesk.spareGroup, holding: "cash" }),
    reset: () => resetSpareDesk(),
    statements: 17,
    pages: 450,
  },
  {
    route: "PATCH /api/v1/clubs/{clubId}/cash-desks/{deskId}",
    persona: "peter",
    method: "PATCH",
    mfa: true,
    url: () => `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}`,
    body: () => ({ sharesSummary: true }),
    statements: 4,
    pages: 50,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/cash-desk-transfers",
    persona: "peter",
    method: "POST",
    mfa: true,
    url: () => `/api/v1/clubs/${key("ikn")}/cash-desk-transfers`,
    body: () => ({
      fromDeskId: cashDesk.id,
      toDeskId: null,
      amountMinor: 100,
      date: budgetDay(0),
      text: "Till föreningen",
    }),
    // Three for the books' monthly sums at the commit (P3.10): two locks and the sums.
    // A voucher just written is not read back before it gets its number.
    statements: 32,
    pages: 500,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/cash-desks/{deskId}/reconciliations",
    persona: "peter",
    method: "POST",
    url: () => `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}/reconciliations`,
    body: () => ({ throughDate: budgetDay(-1), statementMinor: 0 }),
    statements: 8,
    pages: 120,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/cash-desks/{deskId}/reconciliations",
    persona: "peter",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}/reconciliations`,
    statements: 2,
    pages: 15,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/cash-desks/export",
    persona: "peter",
    method: "GET",
    url: () =>
      `/api/v1/clubs/${key("ikn")}/cash-desks/export?deskId=${cashDesk.id}&from=${budgetDay(-30)}&to=${budgetDay(-1)}`,
    statements: 2,
    pages: 40,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/cash-desk-categories",
    persona: "peter",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/cash-desk-categories`,
    statements: 1,
    pages: 10,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/cash-desk-categories",
    persona: "peter",
    method: "POST",
    url: () => `/api/v1/clubs/${key("ikn")}/cash-desk-categories`,
    body: () => ({ kind: "income", names: { sv: "Lotter", en: "Raffle", nb: "Lodd" } }),
    statements: 5,
    pages: 100,
  },
  {
    route: "PATCH /api/v1/clubs/{clubId}/cash-desk-categories/{categoryId}",
    persona: "peter",
    method: "PATCH",
    url: () => `/api/v1/clubs/${key("ikn")}/cash-desk-categories/${cashDesk.kiosk}`,
    body: () => ({ sortOrder: 5 }),
    statements: 5,
    pages: 40,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/groups/{groupId}/cash-desk",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/groups/${key("ikn-p2012")}/cash-desk`,
    // And the club's projects: 9 statements, 38 pages.
    statements: 9,
    pages: 50,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/groups/{groupId}/cash-desk/summary",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/groups/${key("ikn-p2012")}/cash-desk/summary`,
    // version, budget, lines, accounts, cost centres and groups: 7 statements, 14→15 pages.
    statements: 7,
    pages: 40,
  },
  // Sections and collections (P3.20): IK Norrbacka's football section (P2012
  // below it, Karin owns it and keeps the register) and a collection of its
  // two youth groups (made in the setup).
  {
    route: "POST /api/v1/groups/{groupId}/move",
    persona: "goran",
    method: "POST",
    url: () => `/api/v1/groups/${key("ikn-p2012")}/move`,
    body: () => ({ parentGroupId: key("ikn-innebandy") }),
    // The scope and the new parent's (authorization); in the transaction the
    // lock, the parent, the reach it changes, the update (its closure and
    // cost centre by triggers), the audit and the event, and the group.
    statements: 9,
    pages: 350,
    reset: async () => {
      await t.query("admin", "UPDATE groups SET parent_group_id = $1 WHERE id = $2", [
        key("ikn-fotboll"),
        key("ikn-p2012"),
      ]);
    },
  },
  {
    route: "GET /api/v1/groups/{groupId}/tree",
    persona: "karin",
    method: "GET",
    url: () => `/api/v1/groups/${key("ikn-fotboll")}/tree?limit=50`,
    statements: 3,
    pages: 80,
  },
  {
    route: "GET /api/v1/groups/{groupId}/collection",
    persona: "goran",
    method: "GET",
    url: () => `/api/v1/groups/${sections.collection}/collection`,
    statements: 5,
    pages: 90,
  },
  {
    route: "PUT /api/v1/groups/{groupId}/collection",
    persona: "goran",
    method: "PUT",
    url: () => `/api/v1/groups/${sections.collection}/collection`,
    // A preview of a rule: written and read back in a savepoint, rolled back.
    body: () => ({ rule: { kinds: ["team", "training_group"] }, preview: true }),
    statements: 8,
    pages: 160,
  },
  {
    route: "GET /api/v1/groups/{groupId}/reached-members",
    persona: "karin",
    method: "GET",
    url: () => `/api/v1/groups/${key("ikn-fotboll")}/reached-members?limit=50`,
    statements: 3,
    pages: 300,
  },
  // A section with 40 teams and 1,000 people (P3.39 part B, ADR 0101): an
  // activity for everybody it reaches, as a player, a team's coach and the
  // section's leader. What a reader of one team pays must not follow the
  // section's size; its leader's lists read a page of names, and the whole
  // section only from the indexes of its groups.
  ...sectionCases(),
  // A group for one occasion with three of its teams (P3.39 part C).
  ...occasionCases(),
  {
    route: "GET /api/v1/groups/{groupId}/money-summary",
    persona: "peter",
    method: "GET",
    url: () => `/api/v1/groups/${key("ikn-fotboll")}/money-summary`,
    statements: 5,
    pages: 200,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/cash-desks/{deskId}/entries",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}/entries`,
    statements: 7,
    pages: 70,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/cash-desks/{deskId}/entries",
    persona: "peter",
    method: "POST",
    url: () => `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}/entries`,
    body: () => ({
      kind: "cost",
      date: budgetDay(0),
      amountMinor: 2_400,
      categoryId: cashDesk.cups,
      text: "Cupavgift",
      payee: "Vårcupen",
    }),
    // Three for the books' monthly sums at the commit (P3.10): two locks and the sums.
    // A voucher just written is not read back before it gets its number.
    statements: 36,
    pages: 480,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/cash-desks/{deskId}/entries/{entryId}/reversal",
    persona: "peter",
    method: "POST",
    url: () =>
      `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}/entries/${cashDesk.fresh}/reversal`,
    body: () => ({ reason: "Fel belopp" }),
    reset: () => freshCashDeskEntry(),
    // Three for the books' monthly sums at the commit (P3.10): two locks and the sums.
    // Measured 499→523 pages, nearly all of them the indexes and the history of two vouchers' rows.
    statements: 43,
    pages: 600,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/cash-desks/{deskId}/entries/{entryId}/receipts",
    persona: "peter",
    method: "POST",
    url: () =>
      `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}/entries/${cashDesk.fresh}/receipts`,
    body: () => ({ explanation: "Kvittot kom bort" }),
    reset: () => freshCashDeskEntry(),
    statements: 10,
    pages: 90,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/cash-desks/{deskId}/receipt-uploads",
    persona: "peter",
    method: "POST",
    url: () => `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}/receipt-uploads`,
    body: () => ({ fileName: "kvitto.jpg", size: 250_000 }),
    statements: 8,
    pages: 120,
  },
  {
    route:
      "POST /api/v1/clubs/{clubId}/cash-desks/{deskId}/receipts/{documentId}/versions/{versionId}/uploaded",
    persona: "peter",
    method: "POST",
    url: () =>
      `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}/receipts/${cashDesk.upload.documentId}/versions/${cashDesk.upload.versionId}/uploaded`,
    body: () => ({}),
    reset: () => freshReceiptUpload(),
    statements: 6,
    pages: 95,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/cash-desks/{deskId}/receipts/{documentId}/download",
    persona: "ahmed",
    method: "GET",
    url: () =>
      `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}/receipts/${cashDesk.receipt}/download`,
    statements: 5,
    pages: 45,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/cash-desks/{deskId}/contributions",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}/contributions`,
    statements: 3,
    pages: 55,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/cash-desks/{deskId}/contributions",
    persona: "peter",
    method: "POST",
    url: () => `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}/contributions`,
    body: () => ({ title: "Cup i Göteborg", amountMinor: 30_000, dueDate: budgetDay(30) }),
    statements: 8,
    pages: 130,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/cash-desks/{deskId}/contributions/{contributionId}",
    persona: "ahmed",
    method: "GET",
    url: () =>
      `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}/contributions/${cashDesk.contribution}`,
    statements: 4,
    pages: 35,
  },
  {
    route:
      "POST /api/v1/clubs/{clubId}/cash-desks/{deskId}/contributions/{contributionId}/reminders",
    persona: "peter",
    method: "POST",
    url: () =>
      `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}/contributions/${cashDesk.contribution}/reminders`,
    body: () => ({}),
    reset: () =>
      t
        .query(
          "admin",
          "UPDATE cash_desk_contributions SET last_reminded_on = NULL WHERE id = $1",
          [cashDesk.contribution],
        )
        .then(() => undefined),
    statements: 9,
    pages: 100,
  },
  {
    route:
      "POST /api/v1/clubs/{clubId}/cash-desks/{deskId}/contributions/{contributionId}/cancellations",
    persona: "peter",
    method: "POST",
    url: () =>
      `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}/contributions/${cashDesk.fresh}/cancellations`,
    body: () => ({}),
    reset: () => freshContribution(),
    statements: 25,
    pages: 360,
  },
  // Paying claims and buying out duties (P3.9), in IKN: Anna claims, Peter
  // (treasurer) pays, Ahmed plans P2012's duties; Sara sees SVK's credits.
  {
    route: "GET /api/v1/me/expense-claims",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/expense-claims",
    // 56→99 pages.
    statements: 2,
    pages: 130,
  },
  {
    route: "GET /api/v1/me/expense-claims/claimable",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/me/expense-claims/claimable?clubId=${key("ikn")}`,
    // 40→72 pages.
    // And the club's projects: 6 statements, 72 pages.
    statements: 6,
    pages: 100,
  },
  {
    route: "POST /api/v1/me/expense-claims",
    persona: "anna",
    method: "POST",
    url: () => "/api/v1/me/expense-claims",
    body: () => ({
      kind: "purchase",
      clubId: key("ikn"),
      groupId: key("ikn-f2015"),
      lines: [
        {
          spentOn: budgetDay(-1),
          description: "Bollar",
          amountMinor: 25_000,
          categoryId: cashDesk.cups,
        },
      ],
      explanation: "Kvittot försvann",
    }),
    reset: () => resetClaims(),
    // 126→150 pages.
    statements: 8,
    pages: 220,
  },
  {
    route: "PATCH /api/v1/clubs/{clubId}/expense-claims/{claimId}/accounting",
    persona: "sara",
    method: "PATCH",
    url: () => `/api/v1/clubs/${key("svk")}/expense-claims/${payouts.svkClaim}/accounting`,
    body: () => ({ projectId: payouts.hostcup }),
    reset: async () => {
      await t.query("admin", "UPDATE expense_claims SET project_id = NULL WHERE id = $1", [
        payouts.svkClaim,
      ]);
    },
    // The claim locked, the objects by club, one update, audit: 71→91 pages.
    statements: 9,
    pages: 130,
  },
  {
    route: "GET /api/v1/me/payout-accounts/{clubId}",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/me/payout-accounts/${key("ikn")}`,
    // 12→24 pages.
    statements: 3,
    pages: 40,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/payout-batches",
    persona: "peter",
    method: "POST",
    mfa: true,
    url: () => `/api/v1/clubs/${key("ikn")}/payout-batches`,
    // The preview, which every batch starts with; nothing is written.
    body: () => ({ method: "bank_file" }),
    // 28→46 pages.
    statements: 5,
    pages: 70,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/payout-batches",
    persona: "peter",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/payout-batches`,
    // 3→6 pages.
    statements: 2,
    pages: 15,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/payout-batches/{batchId}",
    persona: "peter",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/payout-batches/${payouts.batch}`,
    // 24→35 pages.
    statements: 5,
    pages: 55,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/payout-batches/{batchId}/file",
    persona: "peter",
    method: "GET",
    mfa: true,
    url: () => `/api/v1/clubs/${key("ikn")}/payout-batches/${payouts.batch}/file`,
    // 38→43 pages.
    statements: 8,
    pages: 70,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/payout-batches/{batchId}/payment-list",
    persona: "peter",
    method: "GET",
    mfa: true,
    url: () => `/api/v1/clubs/${key("ikn")}/payout-batches/${payouts.batch}/payment-list`,
    // 40→52 pages.
    statements: 6,
    pages: 80,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/groups/{groupId}/duty-buyouts",
    persona: "ahmed",
    method: "GET",
    url: () =>
      `/api/v1/clubs/${key("ikn")}/groups/${key("ikn-p2012")}/duty-buyouts?seasonId=${payouts.season}`,
    // 31→66 pages.
    statements: 3,
    pages: 90,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/groups/{groupId}/duty-quotas",
    persona: "ahmed",
    method: "GET",
    url: () =>
      `/api/v1/clubs/${key("ikn")}/groups/${key("ikn-p2012")}/duty-quotas?seasonId=${payouts.season}`,
    // 56→100 pages.
    statements: 7,
    pages: 140,
  },
  // The app's writes (P3.9 part B): a claim's receipt, buying out one of
  // Elsa's shifts, undoing Maja's, one marked by hand, and a PDF receipt.
  {
    route: "POST /api/v1/clubs/{clubId}/expense-claims/receipt-uploads",
    persona: "anna",
    method: "POST",
    url: () => `/api/v1/clubs/${key("ikn")}/expense-claims/receipt-uploads`,
    body: () => ({ fileName: "kvitto.jpg", size: 250_000 }),
    // 108→122 pages.
    statements: 9,
    pages: 160,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/duty-buyouts",
    persona: "anna",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/duty-buyouts`,
    body: () => ({
      groupId: key("svk-f2017"),
      seasonId: payouts.svkSeason,
      countsForPersonId: key("elsa"),
      shares: 1,
      amountMinor: 25_000,
    }),
    reset: () => resetBuyouts(),
    // 144→160 pages.
    statements: 17,
    pages: 210,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/duty-buyouts/{buyoutId}/cancellation",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/duty-buyouts/${payouts.majaBuyout}/cancellation`,
    body: () => ({}),
    reset: () => resetBuyouts(),
    // 125 pages.
    statements: 12,
    pages: 170,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/groups/{groupId}/duty-buyouts",
    persona: "ahmed",
    method: "POST",
    url: () => `/api/v1/clubs/${key("ikn")}/groups/${key("ikn-p2012")}/duty-buyouts`,
    body: () => ({
      seasonId: payouts.season,
      countsForPersonId: payouts.player,
      shares: 1,
      amountMinor: 30_000,
      paidOn: budgetDay(-1),
      received: "cash",
    }),
    reset: () => resetBuyouts(),
    // Posted at once, as a cost of a cash desk. 449→503 pages.
    statements: 41,
    pages: 650,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/payment-requests/{requestId}/receipt",
    persona: "anna",
    method: "GET",
    url: () =>
      `/api/v1/clubs/${key("svk")}/payment-requests/${payouts.elsaRequest}/receipt?kind=payment`,
    // 3 pages.
    statements: 3,
    pages: 10,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/fee-credits",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/fee-credits`,
    // 9→12 pages.
    statements: 2,
    pages: 20,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/cash-desks/{deskId}",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}`,
    // 11→15 pages.
    statements: 2,
    pages: 25,
  },
  {
    route: "PATCH /api/v1/me/preferences",
    persona: "anna",
    method: "PATCH",
    url: () => "/api/v1/me/preferences",
    body: () => ({ theme: "dark" }),
    statements: 1,
    pages: 10,
  },
];

/**
 * Endpoints the app calls that are measured elsewhere or are not worth a
 * budget here, with the reason.
 */
/** The app's duty planner's period: two weeks back, six weeks ahead. */
function dutyPeriod(): string {
  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  return `from=${day(-14)}&to=${day(42)}`;
}

/** Five weeks, as the month of "Min träning" at its longest. */
function trainingMonth(): string {
  const at = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString();
  return `from=${at(-21)}&to=${at(14)}`;
}

/** Eight exercises with four sets each. */
const gymSession = () =>
  Array.from({ length: 8 }, (_, i) => ({
    name: `Budget ${i}`,
    sets: Array.from({ length: 4 }, () => ({ reps: 5, weightG: 60_000 })),
  }));

/** Six sessions with eight exercises each. */
const programmeContent = () => ({
  title: "Budget",
  sessions: Array.from({ length: 6 }, (_, i) => ({
    id: uuidv7(),
    title: `Budget ${i}`,
    form: "gym" as const,
    exercises: Array.from({ length: 8 }, (__, n) => ({
      id: uuidv7(),
      name: `Budget ${n}`,
      text: "Så gör du. ".repeat(20),
      sets: Array.from({ length: 4 }, () => ({ reps: 5, weightG: 60_000 })),
    })),
  })),
});

/** A second programme of Anna's, that the cases change and delete, as it is kept. */
const spareProgramme = { id: "", sealed: "" };
/** Her two programmes again, whatever the cases above saved. */
async function resetProgrammes(): Promise<void> {
  await t.query("admin", "DELETE FROM training_programmes WHERE person_id = $1 AND id <> $2", [
    key("anna"),
    ids.trainingProgramme,
  ]);
  await t.query(
    "admin",
    "INSERT INTO training_programmes (id, person_id, client_id, sealed) VALUES ($1, $2, $1, $3)",
    [spareProgramme.id, key("anna"), spareProgramme.sealed],
  );
}

const OVER_TIME_EXERCISE = uuidv7();
/**
 * Mikael sees his own figures over time (P3.38 part D): `count` workouts, every
 * other day, one after the other in the table as they are written down. Without
 * triggers: their history would only fill the disk.
 */
async function addOverTime(from: number, count: number): Promise<void> {
  const me = `'${key("mikael")}'`;
  await t.query(
    "admin",
    `BEGIN; SET LOCAL session_replication_role = replica;
     INSERT INTO training_consents (person_id, text_version, consented_by_person_id)
       VALUES (${me}, ${TRAINING_CONSENT_TEXT_VERSION}, ${me}) ON CONFLICT DO NOTHING;
     INSERT INTO training_development_choices (person_id, text_version)
       VALUES (${me}, 1) ON CONFLICT DO NOTHING;
     INSERT INTO workouts (person_id, client_id, form, started_at, time_zone, duration_s, distance_m,
       splits)
     SELECT ${me}, uuidv7(), 'run', now() - make_interval(days => 2 * n), 'Europe/Stockholm', 1800,
       4000 + n, (SELECT jsonb_agg(jsonb_build_object('distanceM', 1000, 'durationS', 240 + k,
         'rest', false)) FROM generate_series(1, 10) k)
     FROM generate_series(${from + count}, ${from + 1}, -1) n;
     INSERT INTO workout_exercises (workout_id, person_id, started_at, sort_order, exercise_key,
       from_library, sealed_name, sets)
     SELECT w.id, w.person_id, w.started_at, k, CASE WHEN k = 1 THEN '${OVER_TIME_EXERCISE}'::uuid
         ELSE uuidv7() END, false, 'load',
       '[{"reps": 5, "weightG": 60000, "seconds": null}, {"reps": 8, "weightG": 50000, "seconds": null}]'
     FROM workouts w, generate_series(1, 4) k
     WHERE w.person_id = ${me} AND w.splits IS NOT NULL
       AND w.started_at < now() - make_interval(days => ${2 * from + 1})
     ORDER BY w.started_at, k;
     COMMIT`,
  );
}

/** Alva's newest workout, shared with F2017, and a tip for the team (P3.25 part D). */
const sharedWorkout = { id: uuidv7(), tip: uuidv7(), aside: uuidv7() };
/**
 * Alva and Maja share all their workouts, enough to fill a page from the start,
 * with some comments and tips; under load everybody in every team does.
 * Without triggers: their history would only fill the disk.
 */
async function addSharedWorkouts(load: boolean): Promise<void> {
  const [club, team, alva, maja] = ["svk", "svk-f2017", "alva", "maja"].map((k) => `'${key(k)}'`);
  const mine = `(${alva}, ${maja})`;
  const where = load
    ? `gm.group_id <> ${team}`
    : `gm.group_id = ${team} AND gm.person_id IN ${mine}`;
  await t.query(
    "admin",
    `BEGIN; SET LOCAL session_replication_role = replica;
     INSERT INTO club_training_settings (club_id, sharing_on)
       SELECT id, true FROM clubs WHERE ${load ? "id <>" : "id ="} ${club};
     INSERT INTO training_consents (person_id, text_version, consented_by_person_id)
       SELECT DISTINCT gm.person_id, ${TRAINING_CONSENT_TEXT_VERSION}, gm.person_id
       FROM group_memberships gm WHERE ${where} ON CONFLICT DO NOTHING;
     INSERT INTO workouts (person_id, client_id, form, started_at, time_zone, duration_s)
       SELECT p, uuidv7(), 'run', now() - make_interval(hours => 20 * n), 'Europe/Stockholm', 1800
       FROM unnest(ARRAY[${alva}, ${maja}]::uuid[]) p, generate_series(1, 40) n WHERE NOT ${load};
     INSERT INTO workouts (id, person_id, client_id, form, started_at, time_zone, duration_s)
       SELECT '${sharedWorkout.id}', ${alva}, uuidv7(), 'run', now() - interval '1 hour',
         'Europe/Stockholm', 1800 WHERE NOT ${load};
     INSERT INTO workout_shares (person_id, group_id, scope, kinds, text_version,
         chosen_by_person_id, by_guardian)
       SELECT DISTINCT gm.person_id, gm.group_id, 'all', '{basic,sets}'::text[], 1, gm.person_id,
         ${!load} FROM group_memberships gm
       WHERE ${where} AND gm.valid_to IS NULL AND gm.participates;
     INSERT INTO workout_tips (id, club_id, group_id, author_person_id, everyone, form, title,
         from_day, until_day)
       SELECT CASE WHEN ${load} OR n > 2 THEN uuidv7() WHEN n = 1 THEN '${sharedWorkout.tip}'::uuid
           ELSE '${sharedWorkout.aside}'::uuid END,
         g.club_id, g.id, '${key("erik")}', true, 'run', 'Budget', current_date - n,
         current_date + 20
       FROM groups g, generate_series(1, 10) n
       WHERE ${load ? `g.id <> ${team}` : `g.id = ${team}`};
     COMMIT`,
  );
  // Sealed as the service does it, so that they can be read.
  if (load) return;
  await asPersona("sara", "POST", `/api/v1/me/workouts/${sharedWorkout.id}/comments`, {
    groupId: key("svk-f2017"),
    text: "Hon tyckte det var kul",
  });
}

/** Friends (P3.25 part E): what the cases read and change. */
const FRIENDS = {
  /** Johan's workout, and the ID his friends know it by. */
  workout: uuidv7(),
  shown: "",
  /** In the choir: one to ask, one who has asked Aron, one with a code, a friend. */
  ...{ stranger: "", asker: "", owner: "", friend: "" },
  question: uuidv7(),
  code: "budget",
};
/** What the cases asked, answered, ended or wrote: as it was. */
async function resetFriends(): Promise<void> {
  await t.query(
    "admin",
    `BEGIN; SET LOCAL session_replication_role = replica;
     DELETE FROM training_friendships WHERE '${key("aron")}' IN (asked_by_person_id, asked_person_id)
       AND created_at > '${measuringSince}';
     DELETE FROM training_friendships WHERE id = '${FRIENDS.question}';
     DELETE FROM training_friend_refusals
       WHERE '${key("aron")}' IN (person_id, asker_person_id);
     DELETE FROM training_friend_codes WHERE person_id IN ('${key("aron")}', '${FRIENDS.owner}');
     DELETE FROM workout_friend_comments WHERE created_at > '${measuringSince}'
       AND workout_id = '${FRIENDS.workout}';
     INSERT INTO training_friendships (id, asked_by_person_id, asked_person_id, status, young)
       VALUES ('${FRIENDS.question}', '${FRIENDS.asker}', '${key("aron")}', 'asked', false);
     INSERT INTO training_friendships (asked_by_person_id, asked_person_id, status, young,
         friends_since)
       VALUES ('${FRIENDS.friend}', '${key("aron")}', 'friends', false, now() - interval '9 days')
       ON CONFLICT DO NOTHING;
     INSERT INTO training_friend_codes (person_id, code_hash, expires_at)
       VALUES ('${FRIENDS.owner}',
         '${createHash("sha256").update(FRIENDS.code, "utf8").digest("base64url")}',
         now() + interval '1 day');
     COMMIT`,
  );
}
/**
 * Aron's twenty friends with forty workouts each, some comments and a report;
 * under load everybody with "Min träning" has three friends, "Heja!" and
 * comments, and there are closed reports. Without triggers, as above.
 */
async function addFriends(load: boolean): Promise<void> {
  const [aron, johan, choir] = [key("aron"), key("johan"), key("smf-strandkoren")];
  const run = (statements: string) =>
    t.query("admin", `BEGIN; SET LOCAL session_replication_role = replica; ${statements}; COMMIT`);
  if (load) {
    await run(`
      INSERT INTO training_friend_shares (person_id, scope, since, text_version)
        SELECT person_id, 'all', now() - interval '90 days', ${TRAINING_FRIENDS_TEXT_VERSION} FROM training_consents
        ON CONFLICT DO NOTHING;
      CREATE TEMP TABLE pairs ON COMMIT DROP AS
        SELECT uuidv7() AS id, a.person_id AS one, b.person_id AS other
        FROM (SELECT person_id, row_number() OVER (ORDER BY person_id) AS n
          FROM training_friend_shares) a
        JOIN (SELECT person_id, row_number() OVER (ORDER BY person_id) AS n
          FROM training_friend_shares) b ON b.n BETWEEN a.n + 1 AND a.n + 3
        WHERE NOT ('${aron}' IN (a.person_id, b.person_id) OR '${johan}' IN (a.person_id, b.person_id));
      INSERT INTO training_friendships (id, asked_by_person_id, asked_person_id, status, young,
          friends_since)
        SELECT id, one, other, 'friends', false, now() - interval '9 days' FROM pairs
        ON CONFLICT DO NOTHING;
      CREATE TEMP TABLE done ON COMMIT DROP AS
        SELECT uuidv7() AS id, p.id AS friendship, p.one, p.other FROM pairs p
        JOIN training_friendships f ON f.id = p.id;
      INSERT INTO workouts (id, person_id, client_id, form, started_at, time_zone, duration_s)
        SELECT id, one, id, 'run', now() - interval '5 days', 'Europe/Stockholm', 1800 FROM done;
      INSERT INTO workout_cheers (workout_id, person_id, friendship_id)
        SELECT id, one, friendship FROM done;
      INSERT INTO workout_friend_comments (workout_id, person_id, friendship_id, by_owner, sealed)
        SELECT id, one, friendship, false, 'x' FROM done;
      INSERT INTO workout_friend_comment_reports (id, reporter_person_id, reported_person_id,
          reason, written_at, sealed, status, outcome, closed_at)
        SELECT uuidv7(interval '-30 days'), one, other, 'other', now(), 'x', 'closed', 'no_action',
          now() FROM done LIMIT 5000;
      INSERT INTO friend_programmes (friendship_id, from_asker, client_id, source_programme_id, source_revision, sealed,
          sealed_head, media_left_out, offered_at)
        SELECT friendship, n % 2 = 0, uuidv7(), uuidv7(), 1, 'x', 'x', false, now() - make_interval(days => n)
        FROM done, generate_series(1, 10) n;
      INSERT INTO training_programmes (person_id, client_id, sealed, friend_origin_id,
          friend_revision, friend_given_at)
        SELECT DISTINCT ON (g.friendship_id) f.asked_person_id, g.id, 'x', g.id, 1, g.offered_at
        FROM friend_programmes g JOIN training_friendships f ON f.id = g.friendship_id
        WHERE g.from_asker AND g.sealed_head = 'x';
      INSERT INTO friend_programme_reports (id, origin_id, origin_revision, reporter_person_id,
          reported_person_id, reason, written_at, sealed, status, outcome, closed_at)
        SELECT uuidv7(interval '-30 days'), id, 1, one, other, 'other', now(), 'x', 'closed',
          'no_action', now() FROM done LIMIT 5000`);
    return;
  }
  const { rows } = await t.query<{ id: string }>(
    "admin",
    `SELECT gm.person_id AS id FROM group_memberships gm JOIN people p ON p.id = gm.person_id
     WHERE gm.group_id = $1 AND gm.person_id <> $2 AND gm.valid_to IS NULL AND gm.participates
       AND p.birth_date < current_date - interval '19 years' ORDER BY 1`,
    [choir, aron],
  );
  const mates = rows.map((r) => r.id);
  Object.assign(FRIENDS, {
    ...{ stranger: mates[0], asker: mates[1], owner: mates[2], friend: mates[3] },
  });
  const friends = `(SELECT unnest(ARRAY[${[...mates.slice(3, 22), johan].map((id) => `'${id}'`).join(", ")}]::uuid[]))`;
  await run(`
    INSERT INTO training_consents (person_id, text_version, consented_by_person_id)
      SELECT p, ${TRAINING_CONSENT_TEXT_VERSION}, p FROM unnest(ARRAY['${aron}', '${johan}',
        ${mates.map((id) => `'${id}'`).join(", ")}]::uuid[]) p ON CONFLICT DO NOTHING;
    INSERT INTO training_friend_shares (person_id, scope, since, text_version)
      SELECT p, 'all', now() - interval '90 days', ${TRAINING_FRIENDS_TEXT_VERSION} FROM unnest(ARRAY['${aron}', '${johan}',
        ${mates.map((id) => `'${id}'`).join(", ")}]::uuid[]) p;
    INSERT INTO training_friendships (asked_by_person_id, asked_person_id, status, young,
        friends_since)
      SELECT p, '${aron}', 'friends', false, now() - interval '9 days' FROM ${friends} x(p);
    INSERT INTO workouts (person_id, client_id, form, started_at, time_zone, duration_s)
      SELECT p, uuidv7(), 'run', now() - make_interval(hours => 20 * n), 'Europe/Stockholm', 1800
      FROM ${friends} x(p), generate_series(1, 40) n;
    INSERT INTO workouts (id, person_id, client_id, form, started_at, time_zone, duration_s)
      VALUES ('${FRIENDS.workout}', '${johan}', uuidv7(), 'gym', now() - interval '1 hour',
        'Europe/Stockholm', 1800)`);
  const { rows: refs } = await t.query<{ ref: string }>(
    "admin",
    "SELECT app.friend_workout_ref($1) AS ref",
    [FRIENDS.workout],
  );
  FRIENDS.shown = refs[0]!.ref;
  // Sealed as the service does it, so that they can be read.
  const written = `/api/v1/friend-workouts/${FRIENDS.shown}/comments`;
  await asPersona("aron", "POST", written, { text: "Starkt" });
  const { id } = await asPersona<{ id: string }>("aron", "POST", written, { text: "Otrevligt" });
  await asPersona(
    "johan",
    "POST",
    `/api/v1/me/workouts/${FRIENDS.workout}/friends/comments/${id}/report`,
    { reason: "other" },
  );
  await addFriendGifts();
}

/** Programmes between friends (P3.38 part C): Aron's, one he gave, whom to, one he got. */
const FRIEND_GIFTS = { programme: "", given: "", friends: [] as string[], got: "" };
/** What the cases gave, renewed, added or put aside: as it was. */
async function resetFriendGifts(): Promise<void> {
  await t.query(
    "admin",
    `BEGIN; SET LOCAL session_replication_role = replica;
     DELETE FROM friend_programmes WHERE created_at > '${measuringSince}';
     DELETE FROM training_programmes WHERE friend_origin_id = '${FRIEND_GIFTS.got}';
     UPDATE friend_programmes SET put_aside = false WHERE id = '${FRIEND_GIFTS.got}';
     UPDATE friend_programmes SET source_revision = 1, offered_at = now() - interval '2 days'
       WHERE id = '${FRIEND_GIFTS.given}';
     COMMIT`,
  );
}
async function addFriendGifts(): Promise<void> {
  const older = () =>
    t.query("admin", "UPDATE friend_programmes SET offered_at = offered_at - interval '2 days'");
  const { rows } = await t.query<{ id: string }>(
    "admin",
    `SELECT asked_by_person_id AS id FROM training_friendships
     WHERE asked_person_id = $1 AND status = 'friends' AND asked_by_person_id <> $2
     ORDER BY 1 DESC LIMIT 10`,
    [key("aron"), FRIENDS.friend],
  );
  FRIEND_GIFTS.friends = rows.map((r) => r.id);
  const write = (persona: string) =>
    asPersona<{ id: string }>(persona, "POST", "/api/v1/me/training-programmes", {
      clientId: uuidv7(),
      content: programmeContent(),
    });
  const give = async (persona: string, programme: string, personIds: string[]) => {
    const { items } = await asPersona<{ items: { id: string }[] }>(
      persona,
      "POST",
      `/api/v1/me/training-programmes/${programme}/friends`,
      { clientId: uuidv7(), personIds },
    );
    return items[0]!.id;
  };
  const [own, johans] = [await write("aron"), await write("johan")];
  FRIEND_GIFTS.programme = own.id;
  for (let i = 0; i < 3; i += 1) {
    FRIEND_GIFTS.given = await give("aron", own.id, FRIEND_GIFTS.friends);
    await older();
  }
  for (let i = 0; i < 10; i += 1) {
    FRIEND_GIFTS.got = await give("johan", johans.id, [key("aron")]);
    // One reported, for those who moderate.
    if (i === 0) {
      await asPersona("aron", "POST", `/api/v1/friend-programmes/${FRIEND_GIFTS.got}/report`, {
        reason: "other",
      });
    }
  }
  await older();
  await asPersona("aron", "PUT", `/api/v1/me/training-programmes/${own.id}`, {
    revision: 1,
    content: programmeContent(),
  });
}

/** Erik's newest programme for F2017 (P3.38 part B). */
const givenProgramme = { id: "" };
/**
 * Ten programmes that Erik has given F2017; under load every team has fifty,
 * each answered by all in it. As above without triggers.
 */
async function addGivenProgrammes(load: boolean): Promise<void> {
  if (!load) {
    for (let i = 0; i < 9; i += 1) {
      const given = await asPersona<{ id: string }>(
        "erik",
        "POST",
        `/api/v1/groups/${key("svk-f2017")}/given-programmes`,
        { clientId: uuidv7(), content: programmeContent() },
      );
      givenProgramme.id = given.id;
    }
    // The team has added them, all but Alva: the leader's list counts them.
    await t.query(
      "admin",
      `INSERT INTO given_programme_answers (given_programme_id, person_id, answer,
           answered_by_person_id, by_guardian)
         SELECT p.id, gm.person_id, 'added', gm.person_id, false
         FROM given_programmes p JOIN (SELECT DISTINCT group_id, person_id FROM group_memberships
             WHERE valid_to IS NULL AND participates) gm ON gm.group_id = p.group_id
         WHERE p.group_id = $1 AND gm.person_id <> $2`,
      [key("svk-f2017"), key("alva")],
    );
    return;
  }
  await t.query(
    "admin",
    `BEGIN; SET LOCAL session_replication_role = replica;
     INSERT INTO given_programmes (club_id, group_id, author_person_id, client_id, sealed,
         sealed_head)
       SELECT g.club_id, g.id, '${key("erik")}', uuidv7(), '', ''
       FROM groups g, generate_series(1, 50) WHERE g.id <> '${key("svk-f2017")}';
     INSERT INTO given_programme_answers (given_programme_id, person_id, answer,
         answered_by_person_id, by_guardian)
       SELECT DISTINCT p.id, gm.person_id, 'put_aside', gm.person_id, false
       FROM given_programmes p JOIN group_memberships gm ON gm.group_id = p.group_id
       WHERE p.group_id <> '${key("svk-f2017")}' AND gm.valid_to IS NULL AND gm.participates
         AND p.id IN (SELECT DISTINCT ON (group_id) id FROM given_programmes);
     COMMIT`,
  );
}

/** Elsa's plan of the demo data (P3.41): with an active goal and a follow-up of Erik's. */
const developmentPlan = { id: "", goal: "", followup: uuidv7(), message: uuidv7() };
/** Aron's in Strandkören, with a work of its repertoire under his goal. */
const choirPlanId = uuidv7();
/** A page of follow-ups and one of messages in it, sealed as the service does it so that they can be read. */
async function readDevelopmentPlan(services: ReturnType<typeof createCoreServices>): Promise<void> {
  const { rows } = await t.query<{ id: string; goal: string }>(
    "admin",
    `SELECT p.id, g.id AS goal FROM development_plans p
     JOIN development_goals g ON g.plan_id = p.id AND g.status = 'active' WHERE p.person_id = $1`,
    [key("elsa")],
  );
  Object.assign(developmentPlan, rows[0]);
  // Not in the demo data: one more plan there is read each night by the job that cleans up.
  const goalId = uuidv7();
  const sealedGoal = await t.db.withSystem("budget", { clubId: key("smf") }, (tx) =>
    services.encryption.encrypt(
      tx,
      key("smf"),
      JSON.stringify({ text: "Budget", practice: "" }),
      `development_goals:${goalId}`,
    ),
  );
  const choir = [key("smf"), choirPlanId, key("aron")];
  for (const [text, values] of [
    [
      `INSERT INTO development_plan_switches (club_id, group_id, is_on)
       VALUES ($1, NULL, true), ($1, $2, true)`,
      [key("smf"), key("smf-strandkoren")],
    ],
    [
      `INSERT INTO development_plans (club_id, id, person_id, person_yes_at, person_yes_text, opened_at)
       VALUES ($1, $2, $3, now(), 1, now())`,
      choir,
    ],
    [
      `INSERT INTO development_plan_groups (club_id, plan_id, person_id, group_id, chosen_by_person_id)
       VALUES ($1, $2, $3, $4, $3)`,
      [...choir, key("smf-strandkoren")],
    ],
    [
      `INSERT INTO development_goals (club_id, plan_id, proposed_by_person_id, id, status, sealed,
         proposed_as, agreed_at) VALUES ($1, $2, $3, $4, 'active', $5, 'person', now())`,
      [...choir, goalId, sealedGoal],
    ],
    [
      `INSERT INTO development_goal_items (club_id, plan_id, goal_id, position, work_id)
       SELECT $1, $2, $3, 0, id FROM repertoire_works WHERE club_id = $1 AND title = 'Aftonen'`,
      [key("smf"), choirPlanId, goalId],
    ],
  ] as const) {
    await t.query("admin", text, [...values]);
  }
  for (let n = 0; n < 50; n += 1) {
    const id = n === 0 ? developmentPlan.followup : uuidv7();
    const sealed = await t.db.withSystem("budget", { clubId: key("svk") }, (tx) =>
      services.encryption.encrypt(tx, key("svk"), "Budget", `development_followups:${id}`),
    );
    await t.query(
      "admin",
      `INSERT INTO development_followups (id, club_id, plan_id, author_person_id, written_as, day,
         sealed) VALUES ($1, $2, $3, $4, 'leader', current_date, $5)`,
      [id, key("svk"), developmentPlan.id, key("erik"), sealed],
    );
    const message = n === 0 ? developmentPlan.message : uuidv7();
    const words = JSON.stringify({ text: "Budget", as: "leader", goalId: developmentPlan.goal });
    const sealedMessage = await t.db.withSystem("budget", { clubId: key("svk") }, (tx) =>
      services.encryption.encrypt(tx, key("svk"), words, `chat_messages:${message}`),
    );
    await t.query(
      "admin",
      `INSERT INTO chat_messages (id, club_id, chat_id, sender_person_id, body, sealed)
       SELECT $1, club_id, chat_id, $3, '', $4 FROM development_plans WHERE id = $2`,
      [message, developmentPlan.id, key("erik"), sealedMessage],
    );
  }
}
/**
 * Everybody in Elsa's team but Maja, who is offered one, has one from the start: a leader's request looks at
 * those of the teams they lead, which is as many as a team has players.
 */
async function addTeamsPlans(teams: string): Promise<void> {
  await t.query(
    "admin",
    `BEGIN; SET LOCAL session_replication_role = replica;
     INSERT INTO development_plans (club_id, person_id, person_yes_at, person_yes_text,
         guardian_yes_at, guardian_yes_text, guardian_yes_by_person_id, opened_at)
       SELECT DISTINCT gm.club_id, gm.person_id, now(), 1, now(), 1, gm.person_id, now()
       FROM group_memberships gm WHERE gm.valid_to IS NULL AND gm.participates
         AND gm.group_id IN (${teams}) AND gm.person_id <> '${key("maja")}'
       ON CONFLICT DO NOTHING;
     INSERT INTO development_plan_groups (club_id, plan_id, person_id, group_id, chosen_by_person_id)
       SELECT DISTINCT p.club_id, p.id, p.person_id, gm.group_id, p.person_id
       FROM development_plans p JOIN group_memberships gm ON gm.person_id = p.person_id
         AND gm.club_id = p.club_id AND gm.valid_to IS NULL AND gm.participates
       WHERE gm.group_id IN (${teams}) ON CONFLICT DO NOTHING;
     COMMIT`,
  );
}
/**
 * Under load everybody in every team has one, with a year of follow-ups, and
 * Elsa's is years old. Without triggers: their history would only fill the disk.
 */
async function addDevelopmentPlans(): Promise<void> {
  const [club, elsa, erik, aron] = ["svk", "elsa", "erik", "aron"].map((k) => `'${key(k)}'`);
  await addTeamsPlans("SELECT id FROM groups WHERE kind = 'team'");
  await t.query(
    "admin",
    `BEGIN; SET LOCAL session_replication_role = replica;
     INSERT INTO development_plan_switches (club_id, group_id, is_on)
       SELECT id, NULL::uuid, true FROM clubs
       UNION ALL SELECT club_id, id, true FROM groups WHERE kind = 'team'
       ON CONFLICT DO NOTHING;
     INSERT INTO development_goals (club_id, plan_id, status, sealed, proposed_by_person_id,
         proposed_as, agreed_at)
       SELECT p.club_id, p.id, 'active', 'load', p.person_id, 'person', now()
       FROM development_plans p, generate_series(1, 3)
       WHERE p.person_id NOT IN (${elsa}, ${aron});
     -- A choir's works of many years, older than the demo's, and those under other people's goals.
     INSERT INTO repertoire_works (id, club_id, group_id, title)
       SELECT uuidv7(interval '-9 years'), g.club_id, g.id, 'load ' || n
       FROM groups g, generate_series(1, 600) n WHERE g.id = '${key("smf-strandkoren")}'
       UNION ALL SELECT uuidv7(interval '-9 years'), g.club_id, g.id, 'load'
       FROM groups g, generate_series(1, 5) n;
     INSERT INTO development_goal_items (club_id, plan_id, goal_id, position, work_id)
       SELECT g.club_id, g.plan_id, g.id, n, uuidv7() FROM development_goals g,
         generate_series(1, 3) n WHERE g.plan_id <> '${choirPlanId}'
         AND g.plan_id <> '${developmentPlan.id}';
     INSERT INTO development_followup_templates (club_id, name, questions)
       SELECT id, 'load ' || n, ARRAY['load?'] FROM clubs, generate_series(1, 18) n;
     UPDATE development_plans SET next_on = current_date + 20, next_chosen_on = current_date
       WHERE next_on IS NULL;
     INSERT INTO development_followups (club_id, plan_id, author_person_id, written_as, day, sealed)
       SELECT p.club_id, p.id, p.person_id, 'person', current_date, 'load'
       FROM development_plans p, generate_series(1, 12) WHERE p.person_id <> ${elsa};
     INSERT INTO development_followups (id, club_id, plan_id, author_person_id, written_as, day,
         sealed)
       SELECT uuidv7(make_interval(days => -n)), ${club}, '${developmentPlan.id}', ${erik}, 'leader',
         current_date - n, 'load' FROM generate_series(1, 800) n;
     -- Conversations; Erik has led Elsa's team all the time. Hers are
     -- older than those that can be opened, but of today: each month is a partition,
     -- which every chat's count of new ones would then read.
     CREATE TEMP TABLE talks ON COMMIT DROP AS
       SELECT id AS plan_id, club_id, person_id, uuidv7() AS chat_id
       FROM development_plans WHERE chat_id IS NULL;
     INSERT INTO chats (id, club_id, kind, has_children)
       SELECT chat_id, club_id, 'development', true FROM talks;
     UPDATE development_plans p SET chat_id = x.chat_id FROM talks x WHERE x.plan_id = p.id;
     INSERT INTO chat_messages (club_id, chat_id, sender_person_id, body, sealed)
       SELECT club_id, chat_id, person_id, '', 'load' FROM talks, generate_series(1, 12);
     UPDATE development_plan_groups SET created_at = now() - interval '900 days'
       WHERE plan_id = '${developmentPlan.id}';
     UPDATE group_memberships SET valid_from = now() - interval '900 days'
       WHERE person_id = ${erik} AND group_id = '${key("svk-f2017")}';
     INSERT INTO chat_messages (id, club_id, chat_id, sender_person_id, body, sealed)
       SELECT uuidv7(interval '-1 hour'), ${club}, p.chat_id, ${elsa}, '', 'load'
       FROM development_plans p, generate_series(1, 800) n WHERE p.id = '${developmentPlan.id}';
     COMMIT`,
  );
}
/** One proposal at a time, the goal active, Maja not asked. */
async function resetDevelopmentPlan(): Promise<void> {
  await t.query(
    "admin",
    `BEGIN; SET LOCAL session_replication_role = replica;
     DELETE FROM development_goals WHERE plan_id = '${developmentPlan.id}' AND status = 'proposed';
     UPDATE development_goals SET status = 'active', closed_at = NULL
       WHERE id = '${developmentPlan.goal}' AND status <> 'active';
     DELETE FROM development_plan_offers WHERE person_id = '${key("maja")}';
     COMMIT`,
  );
}

const NOT_HERE: Record<string, string> = {
  // Pictures that are put in an announcement's text in the app (P3.28 part D): when it is
  // sent, at most ten.
  "POST /api/v1/clubs/{clubId}/announcement-pictures":
    "seldom: one picture by key or one row (announcement-pictures tests)",
  "POST /api/v1/clubs/{clubId}/groups/{groupId}/announcement-pictures":
    "seldom: one picture by key or one row (announcement-pictures tests)",
  "POST /api/v1/clubs/{clubId}/announcements/{announcementId}/pictures":
    "seldom: one picture by key or one row (announcement-pictures tests)",
  "POST /api/v1/clubs/{clubId}/announcement-pictures/{pictureId}/uploaded":
    "seldom: one picture by key or one row (announcement-pictures tests)",
  // Programmes that a leader gives (P3.38 part B): seldom, by key, or as one measured above.
  "PUT /api/v1/given-programmes/{givenProgrammeId}":
    "seldom: reading it and what giving one does (both measured above)",
  "DELETE /api/v1/given-programmes/{givenProgrammeId}":
    "seldom: one by key with its pictures (given-programmes tests)",
  "GET /api/v1/groups/{groupId}/person-programmes":
    "as the team's list (measured above), of what one leader has given at most ten each",
  "POST /api/v1/groups/{groupId}/person-programmes": "as giving a team one (measured above)",
  "POST /api/v1/given-programmes/{givenProgrammeId}/report":
    "seldom: reading it (measured above) and one row (given-programmes tests)",
  "POST /api/v1/me/training-programmes/{trainingProgrammeId}/report":
    "seldom: the copy by key and one row (given-programmes tests)",
  "GET /api/v1/me/training-media/given":
    "with the web's list of one's programmes: a page by the person's index (given-programmes tests)",
  "DELETE /api/v1/me/training-media/{trainingMediaId}":
    "seldom: one by key (given-programmes tests)",
  "GET /api/v1/clubs/{clubId}/safeguarding/given-programmes":
    "the officers' few cases, by the club's index (given-programmes tests)",
  "GET /api/v1/clubs/{clubId}/safeguarding/given-programmes/{reportId}":
    "seldom: one case by key (given-programmes tests)",
  "POST /api/v1/clubs/{clubId}/safeguarding/given-programmes/{reportId}/close":
    "seldom: one case by key (given-programmes tests)",
  // A plan for one person's development (P3.41): seldom, and by key.
  "POST /api/v1/me/development-plans":
    "once: the person's teams and plan, as the list measured above, and some rows",
  "POST /api/v1/me/development-plan-offers/{offerId}/decline":
    "once: one offer by key (development-plans tests)",
  "POST /api/v1/development-plans/{planId}/consent":
    "once: the plan by key, as reading it (measured above)",
  "POST /api/v1/development-plans/{planId}/end":
    "once: the plan by key, as reading it (measured above)",
  "GET /api/v1/development-plans/{planId}/download":
    "once or twice: the goals, the follow-ups and the messages of one plan, by their indexes",
  "DELETE /api/v1/development-plans/{planId}/conversation/messages/{messageId}":
    "seldom: one by key, as changing one (measured above)",
  "POST /api/v1/development-plans/{planId}/conversation/messages/{messageId}/report":
    "seldom: one by key and one row (development-conversation tests)",
  "PUT /api/v1/development-plans/{planId}/teams/{groupId}":
    "seldom: the person's teams, as the list measured above, and one row",
  "DELETE /api/v1/development-plans/{planId}/teams/{groupId}": "seldom: one row by key",
  "DELETE /api/v1/development-plans/{planId}/goals/{goalId}":
    "one goal by key, as changing it (measured above)",
  "GET /api/v1/development-plans/{planId}/goals/{goalId}/exercises/{versionId}":
    "the plan as reading it (measured above) and one version by key, as an activity's plan",
  "DELETE /api/v1/development-plans/{planId}/followups/{followupId}":
    "one follow-up by key, as changing it (measured above)",
  "DELETE /api/v1/development-plans/{planId}/draft": "one's own draft by key (measured above)",
  "GET /api/v1/clubs/{clubId}/development-followup-templates":
    "a settings page: at most twenty, as those of a plan (measured above)",
  "POST /api/v1/clubs/{clubId}/development-followup-templates":
    "a few times in a club's life: the list and one row",
  "PUT /api/v1/clubs/{clubId}/development-followup-templates/{templateId}":
    "seldom: one row by its key",
  "DELETE /api/v1/clubs/{clubId}/development-followup-templates/{templateId}":
    "seldom: one row by its key",
  "PUT /api/v1/groups/{groupId}/development-plan-settings":
    "once or twice in a team's life: one row by its key",
  "GET /api/v1/clubs/{clubId}/development-plan-settings":
    "a settings page: one row by the club's key",
  "PUT /api/v1/clubs/{clubId}/development-plan-settings":
    "once or twice in a club's life: one row by its key",
  // A team's matches from a calendar link (P3.43): a few times a season, and
  // the calendar is read from outside.
  "POST /api/v1/groups/{groupId}/match-calendars/preview":
    "once or twice a season; waits for another system. Reads the team's coming matches and the club's places in one statement each (match-calendars tests)",
  "POST /api/v1/groups/{groupId}/match-calendars":
    "once or twice a season: makes a season's matches, written together (match-calendars tests)",
  "POST /api/v1/groups/{groupId}/match-calendars/{calendarId}/check":
    "at most every five minutes; waits for another system (match-calendars tests)",
  "POST /api/v1/groups/{groupId}/match-calendars/{calendarId}/entries/{entryId}/decision":
    "seldom: one match by key, and the list measured above (match-calendars tests)",
  "DELETE /api/v1/groups/{groupId}/match-calendars/{calendarId}":
    "once or twice a season: the link's coming matches, by its index (match-calendars tests)",
  // Friends (P3.25 part E): seldom, and by key.
  "DELETE /api/v1/me/training/friends/sharing":
    "once, by the person's indexes; as long as they have friends (training-friends tests)",
  "DELETE /api/v1/me/training/friends/comments/{commentId}":
    "one comment by key (training-friends tests)",
  "DELETE /api/v1/friend-workouts/{workoutId}/cheer":
    "the workout read as when it is said (measured above), and one row by key",
  "POST /api/v1/friend-workouts/{workoutId}/comments/{commentId}/report":
    "seldom: the workout as when it is opened (measured above) and one row (training-friends tests)",
  "DELETE /api/v1/me/workouts/{workoutId}/friends/comments/{commentId}":
    "one comment by key (training-friends tests)",
  "POST /api/v1/me/workouts/{workoutId}/friends/comments/{commentId}/report":
    "seldom: the workout's friends (measured above) and one row (training-friends tests)",
  "GET /api/v1/clubs/{clubId}/safeguarding/friend-comments":
    "the officers' few cases, by the club's index (training-friends tests)",
  "POST /api/v1/clubs/{clubId}/safeguarding/friend-comments/{reportId}/close":
    "seldom: one case by key (training-friends tests)",
  "POST /api/v1/ops/training-friends/reports/{reportId}/close":
    "seldom: one case by key (training-friends tests)",
  // Programmes between friends (P3.38 part C): seldom, and by key.
  "DELETE /api/v1/friend-programmes/{friendProgrammeId}":
    "seldom: one by key with its pictures (friend-programmes tests)",
  "POST /api/v1/friend-programmes/{friendProgrammeId}/report":
    "seldom: reading it (measured above) and one row (friend-programmes tests)",
  "GET /api/v1/clubs/{clubId}/safeguarding/friend-programmes":
    "the officers' few cases, by the club's index (friend-programmes tests)",
  "GET /api/v1/clubs/{clubId}/safeguarding/friend-programmes/{reportId}":
    "seldom: one case by key (friend-programmes tests)",
  "POST /api/v1/clubs/{clubId}/safeguarding/friend-programmes/{reportId}/close":
    "seldom: one case by key (friend-programmes tests)",
  "GET /api/v1/ops/training-friends/programme-reports/{reportId}":
    "seldom: one case by key (friend-programmes tests)",
  "POST /api/v1/ops/training-friends/programme-reports/{reportId}/close":
    "seldom: one case by key (friend-programmes tests)",
  // Sharing workouts with leaders (P3.25 part D): seldom, and by key or by the club.
  "DELETE /api/v1/me/workouts/{workoutId}/comments/{commentId}":
    "one comment by key, of a workout read as when it is answered (measured above)",
  "POST /api/v1/me/workouts/{workoutId}/comments/{commentId}/report":
    "seldom: the workout's comments (measured above) and one row (workout-sharing tests)",
  "POST /api/v1/groups/{groupId}/shared-workouts/{workoutId}/comments/{commentId}/report":
    "seldom: the workout's comments (measured above) and one row (workout-sharing tests)",
  "DELETE /api/v1/groups/{groupId}/training-tips/{tipId}":
    "seldom: one tip by key (workout-sharing tests)",
  "GET /api/v1/clubs/{clubId}/training-settings":
    "a settings page: one row by the club's key (workout-sharing tests)",
  "PUT /api/v1/clubs/{clubId}/training-settings":
    "once or twice in a club's life: one row by its key (workout-sharing tests)",
  "GET /api/v1/clubs/{clubId}/safeguarding/workout-comments":
    "the officers' few cases, by the club's index (workout-sharing tests)",
  "POST /api/v1/clubs/{clubId}/safeguarding/workout-comments/{reportId}/close":
    "seldom: one case by key (workout-sharing tests)",
  "DELETE /api/v1/me/workouts/{workoutId}": "the workout by key, as changing it (measured above)",
  "PUT /api/v1/me/training/development":
    "once: what the page reads (measured above), the consent by key and one row (training-development tests)",
  "DELETE /api/v1/me/training/development":
    "once: one row by the person's index (training-development tests)",
  "DELETE /api/v1/me/training/consent":
    "once, by the person's index; as long as they have workouts (my-training tests)",
  "POST /api/v1/ops/server-updates":
    "an operator's press, a few times a month: the view (measured above) and one row (server-updates tests)",
  "POST /api/v1/ops/server-maintenance":
    "an operator's press, a few times a month: the view (measured above) and one row (server-maintenance tests)",
  // Film for the team's own learning (P4.1): seldom, and most ask the storage
  // between two transactions (films tests). What they decide from is
  // measured above: the activity's films.
  "POST /api/v1/activities/{activityId}/films":
    "the facts as the list reads them, one film with its audit, then the storage",
  "POST /api/v1/films/{filmId}/complete": "the film by key, the storage, its state and an event",
  "POST /api/v1/films/{filmId}/take-down": "the film by key, its state, audit and an event",
  "POST /api/v1/films/{filmId}/keep": "the facts as the list reads them, and the clearances",
  "POST /api/v1/films/{filmId}/report": "as opening the film, and one request with its audit",
  "PUT /api/v1/activities/{activityId}/film-agreement":
    "the facts as the list reads them, and one question with its audit",
  "GET /api/v1/activities/{activityId}/film-opponents":
    "as finding a club (measured above), when a leader asks the other team",
  "PUT /api/v1/groups/{groupId}/film-agreements/{agreementId}":
    "one answer by its key, with its audit (films tests)",
  "PUT /api/v1/clubs/{clubId}/groups/{groupId}/member-questions/{questionId}":
    "one answer by its key, with its audit (fee check tests)",
  "POST /api/v1/groups/{groupId}/files":
    "as an upload to a folder, after the group's folder by its index (documents tests)",
  // Public pages in the app (P3.11 part C): decisions about one post or
  // picture by its key, each with audit, history and outbox; what the app
  // does often (writing, sending, publishing) is measured above.
  "POST /api/v1/public-posts/{postId}/return": "the post by key, as an approval without publishing",
  // The blog in the app (P3.29 part D): seldom, and by keys.
  "PUT /api/v1/groups/{groupId}/posts/notices": "as marking its posts as seen (measured above)",
  "POST /api/v1/posts/{postId}/reports":
    "as reading the post (measured above), and one report with its audit (inside-posts tests)",
  "POST /api/v1/public-posts/{postId}/withdraw":
    "the post by key, its pictures and mentions by their index (public-pages tests)",
  "DELETE /api/v1/public-posts/{postId}/pictures/{pictureId}": "the picture by key",
  "DELETE /api/v1/me/public-appearances/{appearanceId}":
    "the mention, picture or post by key (public-pages tests)",
  "POST /api/v1/people/{personId}/consents/{purpose}/confirm":
    "as giving a consent (measured above): the open consent by its index, one update",
  // Questions about one's personal data (P3.31): rare writes.
  "POST /api/v1/clubs/{clubId}/privacy/my-cases":
    "the asker's few cases by their index, then a case and a message (privacy-cases tests)",
  "POST /api/v1/clubs/{clubId}/privacy/my-cases/{caseId}/messages":
    "the case by key, its messages counted (200 at most), one more written",
  // Shared training content (P3.13 part D).
  "GET /api/v1/public/training-items/{slug}/pictures/{pictureId}/{size}":
    "one query by the slug's and the picture's keys, then the object storage (training-sharing tests)",
  "POST /api/v1/shared-training-items/{sharedItemId}/reports": "as a visitor's (measured above)",
  "POST /api/v1/ops/shared-content-reports/{reportId}/decision":
    "a rare write by key: the item and its open reports by their index, audit and outbox",
  // Groups, money and duties in the app (P3.2 part C): writes the web makes
  // too, covered by the waitlists, expenses and duties tests; each reads or
  // locks its row by key, checks its policy and writes with audit and history.
  "POST /api/v1/groups/{groupId}/waitlist/{entryId}/offer":
    "the entry by key, the group's places and the queue before it (waitlists tests)",
  "POST /api/v1/groups/{groupId}/waitlist/{entryId}/admit": "as an offer, plus the membership",
  "POST /api/v1/groups/{groupId}/waitlist/{entryId}/withdraw-offer": "the entry by key",
  "POST /api/v1/groups/{groupId}/waitlist/{entryId}/remove": "the entry by key",
  "POST /api/v1/clubs/{clubId}/expense-claims/{claimId}/decision":
    "the claim by key, the attester's scope, one update (expenses tests)",
  "POST /api/v1/clubs/{clubId}/duty-shifts": "one shift (duties tests)",
  "PATCH /api/v1/clubs/{clubId}/duty-shifts/{shiftId}": "the shift by key",
  "DELETE /api/v1/clubs/{clubId}/duty-shifts/{shiftId}": "the shift by key and its assignments",
  "POST /api/v1/clubs/{clubId}/duty-shifts/{shiftId}/assignments":
    "the shift by key, the person's checks, one assignment",
  "DELETE /api/v1/clubs/{clubId}/duty-shifts/{shiftId}/assignments/{assignmentId}":
    "the assignment by key",
  "POST /api/v1/clubs/{clubId}/duty-shifts/{shiftId}/assignments/{assignmentId}/status":
    "the assignment by key",
  "POST /api/v1/clubs/{clubId}/groups/{groupId}/duty-shifts": "as the club's",
  "PATCH /api/v1/clubs/{clubId}/groups/{groupId}/duty-shifts/{shiftId}": "as the club's",
  "DELETE /api/v1/clubs/{clubId}/groups/{groupId}/duty-shifts/{shiftId}": "as the club's",
  "POST /api/v1/clubs/{clubId}/groups/{groupId}/duty-shifts/{shiftId}/assignments": "as the club's",
  "DELETE /api/v1/clubs/{clubId}/groups/{groupId}/duty-shifts/{shiftId}/assignments/{assignmentId}":
    "as the club's",
  "POST /api/v1/clubs/{clubId}/groups/{groupId}/duty-shifts/{shiftId}/assignments/{assignmentId}/status":
    "as the club's",
  // Members and joining in the app (P3.2 part B, #17): writes the web makes
  // too, covered by the joining, invitations, waitlists, onboarding and
  // memberships tests; each reads or locks its row by key, checks its
  // policy and writes with audit, history and outbox.
  "PATCH /api/v1/clubs/{clubId}/members/{personId}/membership":
    "one membership by key; ending it ends the person's groups and roles (memberships tests)",
  "POST /api/v1/clubs/{clubId}/invitations":
    "one invitation and its group rows (invitations tests)",
  "POST /api/v1/clubs/{clubId}/invitations/{invitationId}/revoke": "one invitation by key",
  "POST /api/v1/clubs/{clubId}/join-requests":
    "a request per applicant (at most ten), or a membership in an open club (joining tests)",
  "POST /api/v1/clubs/{clubId}/join-requests/{joinRequestId}/decision":
    "the request by key, a membership on approval, the linked queue entries (joining tests)",
  "POST /api/v1/groups/{groupId}/waitlist": "one queue entry (waitlists tests)",
  "POST /api/v1/invitations/accept":
    "the invitation by its hash, a membership and the preset groups and roles (invitations tests)",
  "POST /api/v1/manager-handovers/{handoverId}/accept":
    "the hand-over by key, the club's manager assignments swapped (onboarding tests)",
  "POST /api/v1/manager-handovers/{handoverId}/cancel": "the hand-over by key",
  "POST /api/v1/manager-handovers/{handoverId}/decline": "the hand-over by key",
  "POST /api/v1/me/join-requests/{joinRequestId}/withdraw": "the request by key (joining tests)",
  "POST /api/v1/me/waitlists/{entryId}/accept":
    "the entry by key, a membership or a join request (waitlists tests)",
  "POST /api/v1/me/waitlists/{entryId}/decline":
    "the entry by key, the next offer (waitlists tests)",
  "POST /api/v1/me/waitlists/{entryId}/withdraw": "the entry by key (waitlists tests)",
  // Administration in the app (P3.2): writes the web makes too, covered by
  // the roles, onboarding and memberships tests; each locks or reads its
  // resource by key, checks its policy (a second factor for roles) and
  // writes with audit, history and outbox.
  "POST /api/v1/clubs/{clubId}/roles": "a rare write: one role and its permissions (roles tests)",
  "PATCH /api/v1/clubs/{clubId}/roles/{roleId}":
    "the role locked by key, its permissions replaced, the holders' caches invalidated",
  "DELETE /api/v1/clubs/{clubId}/roles/{roleId}":
    "the role by key, its assignments moved or ended (roles tests)",
  "POST /api/v1/clubs/{clubId}/roles/from-template": "as creating a role, from the template",
  "POST /api/v1/clubs/{clubId}/role-assignments": "one assignment by key (roles tests)",
  "DELETE /api/v1/clubs/{clubId}/role-assignments/{assignmentId}": "one assignment by key",
  "POST /api/v1/clubs/{clubId}/managers":
    "the club locked by key, one assignment (onboarding tests)",
  "DELETE /api/v1/clubs/{clubId}/managers/{personId}":
    "the club locked by key, the managers counted, one assignment ended",
  "POST /api/v1/clubs/{clubId}/manager-handovers":
    "one hand-over and its notice (onboarding tests)",
  "POST /api/v1/groups/{groupId}/members":
    "the group's policy and places, one membership (memberships tests)",
  "DELETE /api/v1/groups/{groupId}/memberships/{membershipId}": "one membership by key",
  // Laying out a programme (P2.9) is a write that is not repeatable: a
  // constant number of statements per kind of item (one insert of all the
  // activities, their groups, the read model, audit, outbox; the same for the
  // shifts), about 40 whatever the size; timed with 300 items in
  // programmes.integration.test.ts. The web calls it, the app does not.
  "POST /api/v1/clubs/{clubId}/programme-templates/{templateId}/apply":
    "a rare write with bulk inserts (programmes tests, 300 items)",
  // The app's everyday actions (P2.7g): writes the web makes too, covered by
  // the activities, announcements, chat and car-pool tests; each reads its
  // resource by key, checks its policy and writes with audit and outbox.
  "PATCH /api/v1/activities/{activityId}": "a rare write by key (activities tests)",
  "POST /api/v1/bookings/{bookingId}/cancellation":
    "a rare write by key: its request, the place's lock, one booking (bookings tests)",
  "POST /api/v1/booking-requests/{bookingRequestId}/cancellation":
    "as cancelling one time: the coming ones of the request in one statement",
  "POST /api/v1/activities/{activityId}/cancel": "as changing it",
  "POST /api/v1/activities/{activityId}/restore": "as changing it",
  "PUT /api/v1/me/carpool-settings": "one account row by key",
  "POST /api/v1/activities/{activityId}/match/notes/{noteId}/uploaded":
    "the note by its key, one update and an outbox event (matches tests)",
  "GET /api/v1/activities/{activityId}/match/notes/{noteId}/audio":
    "the note by its key; the link is signed offline",
  "DELETE /api/v1/activities/{activityId}/match/notes/{noteId}":
    "the note by its key and one delete (matches tests)",
  "PUT /api/v1/groups/{groupId}/match-formats":
    "a rare write: one row by the group, audit, and the answer as reading it",
  "PUT /api/v1/clubs/{clubId}/match-formats/{format}/rules":
    "a rare write: one row by the club and the form, audit",
  "POST /api/v1/groups/{groupId}/match-formations":
    "a rare write: the club's formats and formations by their index, one insert, audit",
  "PATCH /api/v1/activities/{activityId}/carpool/offers/{offerId}":
    "the offer locked by key and its bookings (carpools tests)",
  "DELETE /api/v1/activities/{activityId}/carpool/offers/{offerId}":
    "as changing it, plus the bookers' notices through the outbox",
  "POST /api/v1/clubs/{clubId}/announcements":
    "a rare write: one insert, the audience's rows, audit and outbox (announcements tests)",
  "POST /api/v1/clubs/{clubId}/groups/{groupId}/announcements": "as the club's",
  "PATCH /api/v1/clubs/{clubId}/announcements/{announcementId}": "a rare write by key",
  "POST /api/v1/clubs/{clubId}/announcements/{announcementId}/withdraw": "as changing it",
  "POST /api/v1/clubs/{clubId}/groups/{groupId}/chats":
    "a rare write: the group's policy, one chat and its members (chat tests)",
  // Volunteer duties (P2.6): writes that cannot repeat; the duties tests
  // cover them. Each locks the shift and reads it, its assignments and the
  // family's guardianships by key.
  "POST /api/v1/clubs/{clubId}/duty-shifts/{shiftId}/signups":
    "the shift locked by key, its assignments, the family, one insert, audit and outbox",
  "DELETE /api/v1/clubs/{clubId}/duty-shifts/{shiftId}/signups/{assignmentId}":
    "as a sign-up: one delete by key, audit and outbox",
  "POST /api/v1/clubs/{clubId}/duty-assignments/{assignmentId}/swaps":
    "the assignment by key, the family, one insert, audit and outbox",
  "POST /api/v1/clubs/{clubId}/duty-swaps/{swapId}/take":
    "the swap and its assignment locked by key, one update each, audit and outbox",
  "POST /api/v1/clubs/{clubId}/duty-swaps/{swapId}/accept": "as taking an offer",
  "POST /api/v1/clubs/{clubId}/duty-swaps/{swapId}/decline": "the swap by key, one update, audit",
  "POST /api/v1/clubs/{clubId}/duty-swaps/{swapId}/withdraw": "as declining",
  // Car pools (P2.5): writes that cannot repeat (each changes what the next
  // finds); the carpools tests cover them. Each locks the activity, reads the
  // car's seats by the offer's index and the people's guardians by key.
  "POST /api/v1/activities/{activityId}/carpool/offers":
    "the activity and the driver by key, one or two inserts, audit and outbox",
  "POST /api/v1/activities/{activityId}/carpool/offers/{offerId}/bookings":
    "the car's seats by its offer, the rule of two, one insert, audit and outbox",
  "DELETE /api/v1/activities/{activityId}/carpool/offers/{offerId}/bookings/{bookingId}":
    "as a booking: one update by key, the car's seats, audit and outbox",
  "POST /api/v1/me/carpool-bookings/{bookingId}/confirm":
    "as a booking: the guardian check by key, one update, audit and outbox",
  // The file archive (P2.2, ADR 0049): the reads the pages make are measured
  // above (CASES); these writes and rarer reads are covered by the documents tests.
  "GET /api/v1/clubs/{clubId}/documents/{documentId}/versions/{versionId}/download":
    "as the current version's download (measured above)",
  "POST /api/v1/clubs/{clubId}/folders": "a rare write: the audience, one insert, audit",
  "POST /api/v1/clubs/{clubId}/groups/{groupId}/folders": "as the club's",
  "POST /api/v1/clubs/{clubId}/folders/{folderId}/folders": "as a top-level folder, plus the path",
  "PATCH /api/v1/clubs/{clubId}/folders/{folderId}": "a rare write by key (documents tests)",
  "DELETE /api/v1/clubs/{clubId}/folders/{folderId}":
    "a rare write: the tree by its parent index, audit and outbox (documents tests)",
  "POST /api/v1/clubs/{clubId}/folders/{folderId}/uploads":
    "the club's storage lock and usage (its index), two inserts, audit (documents tests)",
  "POST /api/v1/clubs/{clubId}/documents/{documentId}/versions": "as an upload",
  "POST /api/v1/clubs/{clubId}/documents/{documentId}/versions/{versionId}/uploaded":
    "one version by key, audit and outbox",
  "PATCH /api/v1/clubs/{clubId}/documents/{documentId}": "a rare write by key (documents tests)",
  "DELETE /api/v1/clubs/{clubId}/documents/{documentId}": "one update by key, audit and outbox",
  "GET /api/v1/events/{eventId}/attachments": "as the activity's (measured above)",
  "PUT /api/v1/activities/{activityId}/attachments":
    "a rare write: each new document's policy, one delete and one insert, audit",
  "PUT /api/v1/events/{eventId}/attachments": "as the activity's",
  "POST /api/v1/activities/{activityId}/attachments/uploads":
    "as an upload, plus the notices folder (found by its index or created once)",
  "POST /api/v1/events/{eventId}/attachments/uploads": "as the activity's",
  "GET /api/v1/clubs/{clubId}/storage": "a settings page: usage per group by the usage index",
  "PUT /api/v1/clubs/{clubId}/storage": "a rare write under the club's storage lock",
  "GET /api/v1/public/clubs/{slug}/documents":
    "the club's public pages (Phase 3): its folders' tree and public audiences",
  "GET /api/v1/public/clubs/{slug}/documents/{documentId}/download": "as the list",
  "PUT /api/v1/people/{personId}/protection":
    "a rare write: one lock, one update, audit and outbox (protection tests)",
  "POST /api/v1/me/calendar-feeds":
    "once per subscription; the people check and one insert (calendar tests)",
  "POST /api/v1/me/account/deletion":
    "needs a recent login; the preview's statements and one insert (privacy tests)",
  "DELETE /api/v1/me/account/deletion": "one update by key, plus an audit row",
  "GET /api/v1/clubs/{clubId}/fee-invoices/{invoiceId}/pdf":
    "a signed link to the stored PDF on a tap: the invoice's access check by key (fees tests)",
  "GET /api/v1/clubs/{clubId}/fee-invoices/{invoiceId}/reminders/{reminderId}/pdf":
    "as the invoice's",
  "PUT /api/v1/me/push-devices": "needs a push provider; one upsert by token hash",
  "DELETE /api/v1/me/push-devices/{deviceId}": "one delete by primary key",
  "PUT /api/v1/me/notification-settings": "one account row",
  "DELETE /api/v1/me/sessions/{sessionId}": "Valkey, plus an audit row and the revocation",
  "PUT /api/v1/activities/{activityId}/attendance": "leaders after a session; attendance tests",
  "POST /api/v1/activities/{activityId}/attendance/done":
    "a rare write: the sheet as GET, one mark for the absent, audit and outbox (attendance tests)",
  "DELETE /api/v1/activities/{activityId}/responses/{personId}": "as the PUT",
  "PUT /api/v1/events/{eventId}/registrations/{personId}": "sign-up under a lock; events tests",
  "DELETE /api/v1/events/{eventId}/registrations/{personId}": "as the sign-up",
  "POST /api/v1/events/{eventId}/registrations/{personId}/accept": "as the sign-up",
  "POST /api/v1/events/{eventId}/registrations/{personId}/decline": "as the sign-up",
  "DELETE /api/v1/people/{personId}/consents/{purpose}": "as giving one",
  "POST /api/v1/me/clubs/{clubId}/leave": "once per membership; privacy tests",
  "DELETE /api/v1/me/clubs/{clubId}/assignments/{assignmentId}": "once per assignment",
  "POST /api/v1/clubs/{clubId}/chats/{chatId}/join":
    "once per chat; the membership upsert and the guardian rule (chat tests)",
  "POST /api/v1/clubs/{clubId}/chats/{chatId}/leave": "as joining",
  "PUT /api/v1/clubs/{clubId}/chats/{chatId}/settings": "one member row by key",
  "POST /api/v1/clubs/{clubId}/chats/{chatId}/messages/{messageId}/reactions":
    "one row by key in the message's partition",
  "PATCH /api/v1/clubs/{clubId}/chats/{chatId}/messages/{messageId}":
    "the message by key and one version row (chat tests)",
  "DELETE /api/v1/clubs/{clubId}/chats/{chatId}/messages/{messageId}": "as editing",
  "POST /api/v1/clubs/{clubId}/chats/{chatId}/reports":
    "a rare write: the message by key, one insert, audit and outbox (safeguarding tests)",
  "POST /api/v1/clubs/{clubId}/chats/{chatId}/messages/{messageId}/moderate":
    "a rare write by a chat's managers: the message by key, audit and outbox",
  "POST /api/v1/clubs/{clubId}/direct-chats":
    "once per pair; the refusal check and the lookup by both people (chat tests)",
  // Profile pictures (P3.3): a leader's moderation cannot be repeated (the
  // second call has nothing to take away: 404).
  "POST /api/v1/clubs/{clubId}/people/{personId}/picture/remove":
    "a rare write: the club profile and picture by key, audit and outbox (person-pictures tests)",
  "POST /api/v1/groups/{groupId}/members/{personId}/picture/remove":
    "as in the club, plus the group membership by key",
};

async function measure(c: Case): Promise<StatementCost> {
  const headers = c.persona
    ? {
        authorization: `Bearer ${await devToken(c.who?.() ?? key(c.persona), {
          sid: `budget-${c.persona}`,
          ...(c.mfa ? { mfa: true } : {}),
        })}`,
      }
    : {};
  const request = async () => {
    const res = await app.app
      .getHttpAdapter()
      .getInstance()
      .inject({
        method: c.method,
        url: c.url(),
        headers: { ...headers, ...c.headers?.() },
        ...(c.body ? { payload: c.body() } : {}),
        ...(c.from ? { remoteAddress: c.from() } : {}),
      } satisfies InjectOptions);
    const refused = res.statusCode >= 300 && res.statusCode !== 304;
    expect(refused, `${c.route}: ${res.statusCode} ${res.body.slice(0, 200)}`).toBe(false);
  };
  // Warm: the connection's catalogue cache, the relationship set and the protected sets.
  // The public pages read through PL/pgSQL functions, whose statements PostgreSQL plans
  // anew on a connection's first five calls: the catalogue pages that reads are counted
  // with the function's own, and vary from run to run.
  for (let i = 0; i < (c.persona ? 2 : 6); i++) {
    await c.reset?.();
    await request();
  }
  // The steady state (packages/db/src/testing/statement-cost.ts).
  const cost = await cheapestCost(t, c.route, request, c.reset);
  if (process.env.BUDGET_DEBUG) {
    // eslint-disable-next-line no-console -- BUDGET_DEBUG only
    console.log(`### ${c.route}\n${await costDetails(t)}`);
  }
  // Which statement it was, for a budget that is exceeded now and then only.
  if (cost.pages > c.pages) dear.set(c, await costDetails(t));
  await c.reset?.();
  return cost;
}

function mobileRoutes(): string[] {
  const root = join(import.meta.dirname, "../../mobile/src");
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.tsx?$/.test(name) && !name.includes(".test.")) files.push(path);
    }
  };
  walk(root);
  const routes = new Set<string>();
  for (const file of files) {
    for (const m of readFileSync(file, "utf8").matchAll(
      /api\.(GET|POST|PUT|PATCH|DELETE)\("([^"]+)"/g,
    )) {
      routes.add(`${m[1]} ${m[2]}`);
    }
  }
  return [...routes].sort();
}

/** Watches (P3.19): the demo's (SVK follows RF and the volleyball feed with keywords), and more. */
const watch = { rf: "", feed: "", item: "" };

/**
 * Sources and items for the watches' cases, on the demo's: `perSource`
 * more items for each of SVK's two sources and `noise` sources of another
 * country with up to 300 items, followed (with read marks) by up to 20
 * other clubs. The item read, handled and forwarded is one of the demo's.
 */
async function addWatchData(stage: number, perSource: number, noise: number): Promise<void> {
  if (!watch.rf) {
    const { rows } = await t.query<{ rf: string; feed: string; item: string }>(
      "admin",
      `SELECT (SELECT id FROM watch_sources WHERE catalogue_key = 'se.rf') AS rf,
         (SELECT id FROM watch_sources WHERE added_by_club_id = $1 AND kind = 'feed'
          ORDER BY id LIMIT 1) AS feed,
         (SELECT id FROM watch_items WHERE guid = 'rf-2026-lok-stod-regler') AS item`,
      [key("svk")],
    );
    watch.rf = rows[0]!.rf;
    watch.feed = rows[0]!.feed;
    watch.item = rows[0]!.item;
    if (!watch.rf || !watch.feed || !watch.item) throw new Error("the demo's watches are missing");
  }
  const { rows: noiseSources } = await t.query<{ id: string }>(
    "admin",
    `INSERT INTO watch_sources (kind, url, catalogue, catalogue_key, country, name)
     SELECT 'feed', 'https://noise.example.org/' || $1 || '/' || n, true,
       'dk.noise' || $1 || '-' || n, 'DK', '{"sv":"Brus","en":"Noise","nb":"Støy"}'
     FROM generate_series(1, $2::int) n RETURNING id`,
    [stage, noise],
  );
  // Every other item mentions one of the feed's keywords: a page fills from the newest.
  const counts = [
    ...[watch.rf, watch.feed].map((id) => [id, perSource] as const),
    ...noiseSources.map((r) => [r.id, Math.min(perSource, 300)] as const),
  ];
  for (const [source, count] of counts) {
    await t.query(
      "admin",
      `INSERT INTO watch_items (source_id, guid, title, link, published_at, sort_at, summary,
         categories, fetched_at)
       SELECT $1, $2 || '-' || n,
         CASE WHEN n % 2 = 0 THEN 'Ungdomsläger ' || n ELSE 'Nyhet ' || n END,
         'https://www.rf.se/nyheter/' || $2 || '-' || n,
         now() - (n + $3::int) * interval '20 minutes', now() - (n + $3::int) * interval '20 minutes',
         'En kort sammanfattning av nyheten.', '{Idrott}', now()
       FROM generate_series(1, $4::int) n`,
      [source, `s${stage}`, (stage - 1) * 10_000, count],
    );
  }
  // Other clubs follow RF and the noise sources and read some items.
  await t.query(
    "admin",
    `INSERT INTO club_watch_subscriptions (club_id, source_id)
     SELECT c.id, s.id FROM (SELECT id FROM clubs WHERE id <> $1 ORDER BY id LIMIT 20) c
     CROSS JOIN (SELECT unnest($2::uuid[]) AS id) s
     ON CONFLICT DO NOTHING`,
    [key("svk"), [watch.rf, ...noiseSources.map((r) => r.id)]],
  );
  await t.query(
    "admin",
    `INSERT INTO club_watch_item_states (club_id, item_id, read_at)
     SELECT s.club_id, i.id, now() FROM club_watch_subscriptions s
     JOIN watch_items i ON i.source_id = s.source_id AND i.guid LIKE $2 || '-%'
     WHERE s.club_id <> $1 AND i.guid ~ '[05]$'
     ON CONFLICT DO NOTHING`,
    [key("svk"), `s${stage}`],
  );
}

// --- Team cash desks (P3.8) ---------------------------------------------------

/** IKN P2012's desk and what its cases need (made through the API in beforeAll). */
const cashDesk = {
  id: "",
  kiosk: "",
  cups: "",
  contribution: "",
  receipt: "",
  spareGroup: "",
  /** The entry or contribution a write case acts on, made again before each request. */
  fresh: "",
  upload: { documentId: "", versionId: "" },
};

/** IK Norrbacka's collection of its youth groups (P3.20), made in the setup. */
const sections = { collection: "" };

/** A club with one section of 40 teams and 1,000 people (P3.39 part B), made in the setup. */
const largeSection = {
  section: "",
  team: "",
  activity: "",
  leader: "",
  coach: "",
  player: "",
};

function sectionCases(): Case[] {
  const activity = (path = "") => `/api/v1/activities/${largeSection.activity}${path}`;
  const of = (
    who: "leader" | "coach" | "player",
    method: Case["method"],
    route: string,
    url: () => string,
    statements: number,
    pages: number,
    more: Partial<Case> = {},
  ): Case => ({
    route: `${method} /api/v1/${route} (section of 1,000, ${who})`,
    persona: `section-${who}`,
    who: () => largeSection[who],
    method,
    url,
    statements,
    pages,
    ...more,
  });
  return [
    of("player", "GET", "activities/{activityId}", () => activity(), 9, 175),
    of(
      "player",
      "GET",
      "activities/{activityId}/responses/summary",
      () => activity("/responses/summary"),
      7,
      1750,
    ),
    of("player", "GET", "me/schedule", () => `/api/v1/me/schedule?${range()}`, 6, 500),
    of(
      "player",
      "GET",
      "groups/{groupId}/activities",
      () => `/api/v1/groups/${largeSection.team}/activities?${range()}`,
      6,
      // The team is also in a cup (P3.39 C): its match, and what is above the three teams in it.
      210,
    ),
    of(
      "player",
      "PUT",
      "activities/{activityId}/responses/{personId}",
      () => activity(`/responses/${largeSection.player}`),
      10,
      2650,
      { body: () => ({ status: "attending" }) },
    ),
    of(
      "coach",
      "GET",
      "activities/{activityId}/responses",
      () => activity("/responses?limit=200"),
      6,
      430,
    ),
    of("coach", "GET", "activities/{activityId}/attendance", () => activity("/attendance"), 9, 320),
    of(
      "leader",
      "GET",
      "activities/{activityId}/responses",
      () => activity("/responses?limit=200"),
      6,
      2700,
    ),
    of(
      "leader",
      "GET",
      "activities/{activityId}/attendance",
      () => activity("/attendance"),
      9,
      4400,
    ),
    of(
      "leader",
      "GET",
      "activities/{activityId}/attendance",
      () => activity(`/attendance?groupId=${largeSection.team}`),
      9,
      300,
    ),
    of("leader", "GET", "activities/{activityId}/invitees", () => activity("/invitees"), 8, 1750),
    of(
      "leader",
      "POST",
      "groups/{groupId}/activities",
      () => `/api/v1/groups/${largeSection.section}/activities`,
      10,
      210,
      {
        body: () => ({
          kind: "other",
          title: "budget",
          startsAt: `${bookingWednesday()}T08:00:00Z`,
          endsAt: `${bookingWednesday()}T09:00:00Z`,
        }),
        reset: async () => {
          await t.query(
            "admin",
            "DELETE FROM activities WHERE title = 'budget' AND club_id = (SELECT club_id FROM groups WHERE id = $1)",
            [largeSection.section],
          );
        },
      },
    ),
    // The first one left out: from now on the call-up is a list of a thousand
    // rows, each with its history. Written once, by those who lead the section.
    of(
      "leader",
      "PUT",
      "activities/{activityId}/invitees/{personId}",
      () => activity(`/invitees/${largeSection.player}`),
      25,
      68000,
      {
        body: () => ({ calledUp: false }),
        reset: async () => {
          await t.query("admin", "DELETE FROM activity_invitees WHERE activity_id = $1", [
            largeSection.activity,
          ]);
          await t.query(
            "admin",
            // Sent just now: once the grace of a call-up is over, taking one
            // back needs a reason, and CI takes longer than that to get here.
            `UPDATE activities SET invitees_only = false, callup_follows_groups = true,
               created_at = now(),
               requested_at = CASE WHEN requested_at IS NOT NULL THEN now() END
             WHERE id = $1`,
            [largeSection.activity],
          );
          await t.query(
            "admin",
            "UPDATE schedule_entries SET invitees_only = false WHERE activity_id = $1",
            [largeSection.activity],
          );
          await t.query("admin", "DELETE FROM activity_invitee_overrides WHERE activity_id = $1", [
            largeSection.activity,
          ]);
        },
      },
    ),
  ];
}

/** Three of its teams at a cup together (P3.39 part C), made after it: ~75 players. */
const cup = { id: "", activity: "", asked: "", askedCoach: "", clubId: "" };

function occasionCases(): Case[] {
  const of = (
    who: "leader" | "player" | "asked",
    method: Case["method"],
    route: string,
    url: () => string,
    statements: number,
    pages: number,
    more: Partial<Case> = {},
  ): Case => ({
    route: `${method} /api/v1/${route} (occasion, ${who})`,
    persona: `occasion-${who}`,
    who: () =>
      who === "leader"
        ? largeSection.coach
        : who === "player"
          ? largeSection.player
          : cup.askedCoach,
    method,
    url,
    statements,
    pages,
    ...more,
  });
  const group = (path = "") => `/api/v1/groups/${cup.id}/occasion${path}`;
  const activity = (path = "") => `/api/v1/activities/${cup.activity}${path}`;
  const mine = (path = "") => `/api/v1/groups/${cup.asked}/occasions${path}`;
  const day = (n: number) => new Date(RUN_STARTED + n * 86_400_000).toISOString().slice(0, 10);
  // Also the questions the last case leaves behind.
  const link = async (status: string | null) => {
    await t.query("admin", "DELETE FROM group_occasion_groups WHERE group_id = $1", [cup.asked]);
    if (status) {
      await t.query(
        "admin",
        `INSERT INTO group_occasion_groups (club_id, occasion_id, group_id, status, asked_by_person_id, answered_at)
         VALUES ($1, $2, $3, $4, $5, CASE WHEN $4 = 'asked' THEN NULL ELSE now() END)`,
        [cup.clubId, cup.id, cup.asked, status, largeSection.coach],
      );
    }
  };
  // A team that joins or leaves is followed up for each of its players, in the
  // same transaction: 25 here, about 70 pages each, whatever else the club has.
  return [
    of("player", "GET", "groups/{groupId}/occasion", () => group(), 6, 230),
    of("leader", "GET", "groups/{groupId}/occasion", () => group(), 6, 230),
    of("player", "GET", "activities/{activityId}", () => activity(), 10, 380),
    of("player", "GET", "me/schedule", () => `/api/v1/me/schedule?${range()}`, 6, 190),
    of(
      "leader",
      "GET",
      "activities/{activityId}/responses",
      () => activity("/responses?limit=200"),
      7,
      880,
    ),
    of(
      "leader",
      "POST",
      "groups/{groupId}/activities",
      () => `/api/v1/groups/${cup.id}/activities`,
      12,
      600,
      {
        body: () => ({
          kind: "other",
          title: "budget",
          startsAt: `${day(9)}T08:00:00Z`,
          endsAt: `${day(9)}T09:00:00Z`,
        }),
        reset: async () => {
          await t.query("admin", "DELETE FROM activities WHERE title = 'budget' AND club_id = $1", [
            cup.clubId,
          ]);
        },
      },
    ),
    of("asked", "GET", "groups/{groupId}/occasions", () => mine(), 4, 130, {
      reset: () => link("asked"),
    }),
    of(
      "asked",
      "PUT",
      "groups/{groupId}/occasions/{occasionId}",
      () => mine(`/${cup.id}`),
      11,
      2200,
      {
        body: () => ({ answer: "yes" }),
        reset: () => link("asked"),
      },
    ),
    of(
      "asked",
      "DELETE",
      "groups/{groupId}/occasions/{occasionId}",
      () => mine(`/${cup.id}`),
      10,
      2700,
      {
        reset: () => link("in"),
      },
    ),
    of("leader", "PATCH", "groups/{groupId}/occasion", () => group(), 11, 320, {
      body: () => ({ lastDay: day(21) }),
      reset: async () => {
        await t.query("admin", "UPDATE groups SET last_day = $2 WHERE id = $1", [cup.id, day(20)]);
      },
    }),
    of("leader", "POST", "groups/{groupId}/occasion/groups", () => group("/groups"), 14, 430, {
      body: () => ({ groupIds: [cup.asked] }),
      reset: () => link(null),
    }),
    of(
      "leader",
      "DELETE",
      "groups/{groupId}/occasion/groups/{memberGroupId}",
      () => group(`/groups/${cup.asked}`),
      13,
      2700,
      { reset: () => link("in") },
    ),
    of(
      "leader",
      "POST",
      "clubs/{clubId}/occasions",
      () => `/api/v1/clubs/${cup.clubId}/occasions`,
      29,
      1150,
      {
        body: () => ({
          name: "budget",
          lastDay: day(20),
          groupIds: [largeSection.team, cup.asked],
        }),
      },
    ),
  ];
}

async function addOccasion(services: CoreServices): Promise<void> {
  const { rows } = await t.query<{ club_id: string; id: string }>(
    "admin",
    "SELECT club_id, id FROM groups WHERE parent_group_id = $1 AND id <> $2 ORDER BY id LIMIT 3",
    [largeSection.section, largeSection.team],
  );
  cup.clubId = rows[0]!.club_id;
  cup.asked = rows[2]!.id;
  const context = actor(largeSection.coach, cup.clubId);
  const manager = await buildPerson(services);
  await services.memberships.addMember(actor(largeSection.leader, cup.clubId), manager.id);
  await services.memberships.addToGroup(
    actor(largeSection.leader, cup.clubId),
    cup.asked,
    manager.id,
    "head_coach",
  );
  cup.askedCoach = manager.id;
  const day = new Date(RUN_STARTED + 20 * 86_400_000).toISOString().slice(0, 10);
  const teams = [largeSection.team, rows[0]!.id, rows[1]!.id];
  const made = await services.occasions.create(
    context,
    { name: "Cupen", lastDay: day, groupIds: teams },
    new Set(teams),
  );
  cup.id = made.groupId;
  const starts = RUN_STARTED + 8 * 86_400_000;
  cup.activity = (
    await services.activities.createActivity(context, cup.id, {
      kind: "match",
      title: "Cupen",
      startsAt: new Date(starts).toISOString(),
      endsAt: new Date(starts + 3_600_000).toISOString(),
      responseMode: "requested",
    })
  ).activity.id;
}

async function addLargeSection(services: CoreServices): Promise<void> {
  const club = await buildClub(services);
  const { groups, memberships } = services;
  const join = async (groupId: string, role: "head_coach" | "member") => {
    const person = await buildPerson(services);
    await memberships.addMember(club.ctx, person.id);
    await memberships.addToGroup(club.ctx, groupId, person.id, role);
    return person.id;
  };
  const section = await groups.createGroup(club.ctx, { name: "Fotboll", kind: "section" });
  largeSection.section = section.id;
  for (let i = 1; i <= 40; i++) {
    const team = await groups.createGroup(club.ctx, {
      name: `Lag ${i}`,
      kind: "team",
      parentGroupId: section.id,
    });
    if (i === 1) largeSection.team = team.id;
  }
  largeSection.leader = await join(section.id, "head_coach");
  largeSection.coach = await join(largeSection.team, "head_coach");
  largeSection.player = await join(largeSection.team, "member");
  // 25 in every team; two of three have answered.
  // The highest member number first: a number that the club gives out itself
  // rewrites the club's row, and a thousand at once would leave `clubs` full of
  // empty pages for every other case.
  await t.query(
    "admin",
    `WITH p AS (
       INSERT INTO people (id, given_name, family_name, birth_date)
       SELECT uuidv7(), 'Spelare', 'Nr ' || n, '2001-01-01' FROM generate_series(1, 1000) n
       RETURNING id, substr(family_name, 4)::int AS n),
     g AS (SELECT id, row_number() OVER (ORDER BY id) - 1 AS n FROM groups WHERE parent_group_id = $1),
     c AS (INSERT INTO club_memberships (club_id, person_id, membership_type, status)
       SELECT cm.club_id, p.id, cm.membership_type, cm.status FROM p, club_memberships cm
       WHERE cm.person_id = $2),
     cp AS (INSERT INTO club_profiles (club_id, person_id, member_number)
       SELECT cm.club_id, p.id, 2000 - p.n FROM p, club_memberships cm WHERE cm.person_id = $2
       ORDER BY p.n)
     INSERT INTO group_memberships (club_id, group_id, person_id, function, role_id, participates)
     SELECT gm.club_id, g.id, p.id, gm.function, gm.role_id, true
     FROM p JOIN g ON g.n = p.n % 40, group_memberships gm WHERE gm.person_id = $2`,
    [section.id, largeSection.player],
  );
  const made = await services.activities.createActivity(
    actor(largeSection.leader, club.id),
    section.id,
    {
      kind: "other",
      title: "Städdag",
      startsAt: new Date(RUN_STARTED + 50 * 60_000).toISOString(),
      endsAt: new Date(RUN_STARTED + 110 * 60_000).toISOString(),
      responseMode: "requested",
    },
  );
  largeSection.activity = made.activity.id;
  await t.query(
    "admin",
    `INSERT INTO activity_responses (club_id, activity_id, person_id, status, responded_by_person_id)
     SELECT gm.club_id, $1, gm.person_id, 'attending', gm.person_id
     FROM (SELECT gm.*, row_number() OVER (ORDER BY gm.id) AS n FROM group_memberships gm
       JOIN groups g ON g.id = gm.group_id WHERE g.parent_group_id = $2 AND gm.participates) gm
     WHERE gm.n % 3 > 0`,
    [largeSection.activity, section.id],
  );
}

/** The collection: Göran (club manager) makes it and picks P2012 and F2015. */
async function addCollection(): Promise<void> {
  const made = await asPersona<{ id: string }>(
    "goran",
    "POST",
    `/api/v1/clubs/${key("ikn")}/groups`,
    { name: "Ungdom", kind: "collection" },
  );
  sections.collection = made.id;
  await asPersona("goran", "PUT", `/api/v1/groups/${made.id}/collection`, {
    groupIds: [key("ikn-p2012"), key("ikn-f2015")],
  });
}

/** A date `offset` days from today (UTC, as the cases' dates). */
/** One "today" for the whole run: it takes many minutes and may pass midnight. */
const RUN_STARTED = Date.now();
const budgetDay = (offset: number) =>
  new Date(RUN_STARTED + offset * 86_400_000).toISOString().slice(0, 10);

/** A request as a persona, not measured. */
async function asPersona<T>(
  persona: string,
  method: "GET" | "POST" | "PATCH" | "PUT",
  url: string,
  body?: Record<string, unknown>,
  mfa = false,
): Promise<T> {
  const token = await devToken(key(persona), { sid: `setup-${persona}`, ...(mfa ? { mfa } : {}) });
  const res = await app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url,
      headers: { authorization: `Bearer ${token}` },
      ...(body ? { payload: body } : {}),
    } satisfies InjectOptions);
  if (res.statusCode >= 300) throw new Error(`${method} ${url}: ${res.body.slice(0, 300)}`);
  return (res.body ? res.json() : null) as T;
}

const deskUrl = () => `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}`;

async function freshCashDeskEntry(): Promise<void> {
  const entry = await asPersona<{ id: string }>("peter", "POST", `${deskUrl()}/entries`, {
    kind: "cost",
    date: budgetDay(0),
    amountMinor: 1_100,
    categoryId: cashDesk.cups,
    text: "Avslutning",
  });
  cashDesk.fresh = entry.id;
}

async function freshContribution(): Promise<void> {
  const made = await asPersona<{ contributionId: string }>(
    "peter",
    "POST",
    `${deskUrl()}/contributions`,
    { title: "Avslutning", amountMinor: 10_000, dueDate: budgetDay(20), confirm: true },
  );
  cashDesk.fresh = made.contributionId;
}

async function freshReceiptUpload(): Promise<void> {
  cashDesk.upload = await asPersona<{ documentId: string; versionId: string }>(
    "peter",
    "POST",
    `${deskUrl()}/receipt-uploads`,
    { fileName: "kvitto.jpg", size: 250_000 },
  );
}

/** Takes away the desk the "create" case made (and its receipt folder). */
async function resetSpareDesk(): Promise<void> {
  await t.query(
    "admin",
    `WITH d AS (DELETE FROM cash_desks WHERE group_id = $1 RETURNING receipt_folder_id)
     DELETE FROM document_folders WHERE id IN (SELECT receipt_folder_id FROM d)`,
    [cashDesk.spareGroup],
  );
}

/**
 * IKN P2012's desk from the demo (books kept from this year): kiosk takings, a
 * cup fee with a receipt (made readable here: no scanner in the test), a
 * contribution for the team, added through the API.
 */
async function addCashDesk(): Promise<void> {
  const ikn = `/api/v1/clubs/${key("ikn")}`;
  const year = new Date().getUTCFullYear();
  await asPersona(
    "peter",
    "POST",
    `${ikn}/accounting/enable`,
    {
      template: "se.sports_club",
      fiscalYear: {
        startsOn: `${year}-01-01`,
        endsOn: `${year}-12-31`,
        currency: "SEK",
        method: "cash",
      },
    },
    true,
  );
  // The demo's desk (Ahmed keeps it in the club's account; Peter reconciled
  // it through the end of last month). That reconciliation is taken away,
  // so the case's (through yesterday) is after it also on a month's first day.
  const { rows: desks } = await t.query<{ id: string }>(
    "admin",
    `WITH d AS (UPDATE cash_desks SET reconciled_through = NULL WHERE group_id = $1 RETURNING id),
     r AS (DELETE FROM cash_desk_reconciliations WHERE desk_id IN (SELECT id FROM d))
     SELECT id FROM d`,
    [key("ikn-p2012")],
  );
  cashDesk.id = desks[0]!.id;
  const { items } = await asPersona<{ items: { id: string; packKey: string | null }[] }>(
    "peter",
    "GET",
    `${ikn}/cash-desk-categories`,
  );
  cashDesk.kiosk = items.find((c) => c.packKey === "income.sales")!.id;
  cashDesk.cups = items.find((c) => c.packKey === "cost.cups")!.id;
  await freshReceiptUpload();
  await t.query(
    "admin",
    `WITH v AS (UPDATE document_versions SET status = 'clean' WHERE id = $1 RETURNING id, document_id)
     UPDATE documents d SET current_version_id = v.id FROM v WHERE d.id = v.document_id`,
    [cashDesk.upload.versionId],
  );
  cashDesk.receipt = cashDesk.upload.documentId;
  await asPersona("peter", "POST", `${deskUrl()}/entries`, {
    kind: "deposit",
    date: budgetDay(0),
    amountMinor: 185_000,
    categoryId: cashDesk.kiosk,
    text: "Kiosken",
  });
  await asPersona("peter", "POST", `${deskUrl()}/entries`, {
    kind: "cost",
    date: budgetDay(0),
    amountMinor: 240_000,
    categoryId: cashDesk.cups,
    text: "Vårcupen",
    receiptDocumentIds: [cashDesk.receipt],
  });
  const made = await asPersona<{ contributionId: string }>(
    "peter",
    "POST",
    `${deskUrl()}/contributions`,
    {
      title: "Cup i Göteborg",
      amountMinor: 30_000,
      dueDate: budgetDay(14),
      confirm: true,
    },
  );
  cashDesk.contribution = made.contributionId;
  // The export's period (the last month up to yesterday): 20 entries that
  // the cases' own entries (dated today) do not add to.
  await t.query(
    "admin",
    `WITH d AS (UPDATE cash_desks SET next_entry_number = next_entry_number + 20,
                  balance_minor = balance_minor + 2000
                WHERE id = $1 RETURNING id, club_id, next_entry_number - 20 AS first)
     INSERT INTO cash_desk_entries (club_id, desk_id, number, entry_date, kind, amount_minor,
       currency, text, receipt_status)
     SELECT d.club_id, d.id, d.first + n - 1, $2::date - n, 'deposit', 100, 'SEK', 'Kiosk',
       'not_needed'
     FROM d CROSS JOIN generate_series(1, 20) n`,
    [cashDesk.id, budgetDay(0)],
  );
  const { rows } = await t.query<{ id: string }>(
    "admin",
    `SELECT g.id FROM groups g WHERE g.club_id = $1 AND g.archived_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM cash_desks d WHERE d.group_id = g.id)
     ORDER BY g.id LIMIT 1`,
    [key("ikn")],
  );
  cashDesk.spareGroup = rows[0]!.id;
}

/**
 * More desks and entries: `desks` desks of other clubs' groups with
 * `perDesk` entries each over the last year, and `old` entries of IKN
 * P2012 from two years ago (outside the period).
 */
async function addCashDeskData(desks: number, perDesk: number, old: number): Promise<void> {
  await t.query(
    "admin",
    `WITH g AS (
       SELECT gr.id, gr.club_id FROM groups gr
       WHERE gr.club_id <> $1 AND gr.archived_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM cash_desks d WHERE d.group_id = gr.id)
       ORDER BY gr.id LIMIT $2),
     d AS (INSERT INTO cash_desks (club_id, group_id, name, holding, currency, balance_minor,
             next_entry_number)
           SELECT club_id, id, 'Lagkassa', 'club_account', 'SEK', $3::int * 100, $3::int + 1 FROM g
           RETURNING id, club_id)
     INSERT INTO cash_desk_entries (club_id, desk_id, number, entry_date, kind, amount_minor,
       currency, text, receipt_status)
     SELECT d.club_id, d.id, n, current_date - (n % 360), 'deposit', 100, 'SEK', 'Kiosk',
       'not_needed'
     FROM d CROSS JOIN generate_series(1, $3::int) n`,
    [key("ikn"), desks, perDesk],
  );
  await t.query(
    "admin",
    `WITH d AS (UPDATE cash_desks SET next_entry_number = next_entry_number + $2::int,
                  balance_minor = balance_minor + $2::int * 100
                WHERE id = $1 RETURNING id, club_id, next_entry_number - $2::int AS first)
     INSERT INTO cash_desk_entries (club_id, desk_id, number, entry_date, kind, amount_minor,
       currency, text, receipt_status)
     SELECT d.club_id, d.id, d.first + n - 1, current_date - 730 - (n % 300), 'deposit', 100,
       'SEK', 'Kiosk', 'not_needed'
     FROM d CROSS JOIN generate_series(1, $2::int) n`,
    [cashDesk.id, old],
  );
}

/** Versions of the budgets the cases read (P3.10): two adopted, one draft. */
const clubBudgets = { svk: "", ikn: "", iknDraft: "", category: "" };

async function addClubBudgets(): Promise<void> {
  const year = new Date().getUTCFullYear();
  const make = async (club: string, persona: string, startsOn: string, endsOn: string) => {
    const url = `/api/v1/clubs/${key(club)}`;
    const made = await asPersona<{ versions: { id: string }[] }>(
      persona,
      "POST",
      `${url}/budgets`,
      {
        startsOn,
        endsOn,
      },
    );
    return { url, id: made.versions[0]!.id };
  };
  const adopt = async (persona: string, url: string, id: string) => {
    await asPersona(persona, "POST", `${url}/budget-versions/${id}/proposal`, {});
    await asPersona(
      persona,
      "POST",
      `${url}/budget-versions/${id}/adoption`,
      { adoptedOn: `${year}-01-01` },
      true,
    );
  };
  const { rows: accounts } = await t.query<{ id: string }>(
    "admin",
    `SELECT id FROM accounting_accounts WHERE club_id = $1 AND kind IN ('income', 'expense')
       AND active AND number NOT LIKE '89%' ORDER BY number LIMIT 20`,
    [key("svk")],
  );
  // The seed's budget of this year, revised with twenty accounts for the club.
  const url = `/api/v1/clubs/${key("svk")}`;
  const { items: seeded } = await asPersona<{ items: { id: string; startsOn: string }[] }>(
    "sara",
    "GET",
    `${url}/budgets`,
  );
  // IKN has been here for years, so it has finished ones to show (D.2).
  await t.query("admin", "UPDATE clubs SET created_at = now() - interval '3 years' WHERE id = $1", [
    key("ikn"),
  ]);
  const thisYear = seeded.find((b) => b.startsOn === `${year}-01-01`)!;
  const revision = await asPersona<{ id: string }>(
    "sara",
    "POST",
    `${url}/budgets/${thisYear.id}/versions`,
    {},
  );
  const svk = { url, id: revision.id };
  await asPersona("sara", "PUT", `${svk.url}/budget-versions/${svk.id}/lines`, {
    lines: accounts.map((x) => ({ accountId: x.id, amountMinor: 1_000_000 })),
  });
  await adopt("sara", svk.url, svk.id);
  clubBudgets.svk = svk.id;
  const ikn = await make("ikn", "peter", `${year}-01-01`, `${year}-12-31`);
  const { items } = await asPersona<{ items: { id: string }[] }>(
    "peter",
    "GET",
    `${ikn.url}/budget-categories`,
  );
  clubBudgets.category = items[0]!.id;
  const lines = items.flatMap((c) =>
    [null, key("ikn-p2012")].map((groupId) => ({
      groupId,
      categoryId: c.id,
      amountMinor: 1_000_000,
    })),
  );
  await asPersona("peter", "PUT", `${ikn.url}/budget-versions/${ikn.id}/lines`, { lines });
  await adopt("peter", ikn.url, ikn.id);
  clubBudgets.ikn = ikn.id;
  // The seed has next year's, proposed.
  const next = await make("ikn", "peter", `${year + 2}-01-01`, `${year + 2}-12-31`);
  await asPersona("peter", "PUT", `${next.url}/budget-versions/${next.id}/lines`, { lines });
  clubBudgets.iknDraft = next.id;
}

/** Paying claims (P3.9): IKN's sent batch and P2012's season with a quota. */
const payouts = {
  svkClaim: "",
  hostcup: "",
  batch: "",
  season: "",
  player: "",
  svkSeason: "",
  majaBuyout: "",
  elsaRequest: "",
};

/** Elsa's new buy-out taken away, Maja's open again, the P2012 player's marking undone. */
async function resetBuyouts(): Promise<void> {
  await t.query(
    "admin",
    `WITH gone AS (DELETE FROM duty_buyouts WHERE counts_for_person_id = $1 AND status = 'open'
       RETURNING payment_request_id)
     DELETE FROM payment_requests WHERE id IN (SELECT payment_request_id FROM gone)`,
    [key("elsa")],
  );
  await t.query(
    "admin",
    `WITH b AS (UPDATE duty_buyouts SET status = 'open', cancelled_at = NULL WHERE id = $1
       RETURNING payment_request_id)
     UPDATE payment_requests SET status = 'open', cancelled_at = NULL
     WHERE id IN (SELECT payment_request_id FROM b)`,
    [payouts.majaBuyout],
  );
  await t.query("admin", "DELETE FROM duty_buyouts WHERE counts_for_person_id = $1", [
    payouts.player,
  ]);
  // SVK's own history and audit log are measured too: forget these writes.
  await t.query(
    "admin",
    `DELETE FROM history.record_changes
     WHERE table_name IN ('public.duty_buyouts', 'public.payment_requests') AND changed_at > $1`,
    [measuringSince],
  );
  await t.query(
    "admin",
    `DELETE FROM audit.events
     WHERE (action LIKE 'duty.buyout.%' OR action LIKE 'payment_request.%') AND created_at > $1`,
    [measuringSince],
  );
}

/** Takes away the claims the "create" case made (those of setup are decided). */
async function resetClaims(): Promise<void> {
  await t.query(
    "admin",
    `DELETE FROM expense_claims WHERE claimant_person_id = $1 AND kind = 'purchase'
       AND status = 'submitted'`,
    [key("anna")],
  );
}

/** Anna's purchases approved by Peter: one in a batch, two to pay; buy-outs and a credit. */
async function addPayouts(): Promise<void> {
  const ikn = `/api/v1/clubs/${key("ikn")}`;
  await asPersona(
    "peter",
    "PUT",
    `${ikn}/fee-settings`,
    {
      bankAccount: { kind: "bankgiro", number: "5050-1055" },
      reminderFeeMinor: null,
      terms: null,
    },
    true,
  );
  await asPersona(
    "anna",
    "PUT",
    `/api/v1/me/payout-accounts/${key("ikn")}`,
    { kind: "bankgiro", number: "5805-6201", holder: "Anna Testsson" },
    true,
  );
  // Erik's claim in SVK, which keeps its books here: what it is booked on.
  const { projects, categories } = await asPersona<{
    projects: { id: string; name: string }[];
    categories: { id: string }[];
  }>("erik", "GET", `/api/v1/me/expense-claims/claimable?clubId=${key("svk")}`);
  payouts.hostcup = projects[0]!.id;
  const svkClaim = await asPersona<{ id: string }>("erik", "POST", "/api/v1/me/expense-claims", {
    kind: "purchase",
    clubId: key("svk"),
    groupId: key("svk-f2017"),
    lines: [
      {
        spentOn: budgetDay(-1),
        description: "Koner",
        amountMinor: 12_000,
        categoryId: categories[0]!.id,
      },
    ],
    explanation: "Kvittot försvann",
  });
  payouts.svkClaim = svkClaim.id;
  const claims: string[] = [];
  for (let n = 1; n <= 3; n++) {
    const { id } = await asPersona<{ id: string }>("anna", "POST", "/api/v1/me/expense-claims", {
      kind: "purchase",
      clubId: key("ikn"),
      groupId: key("ikn-f2015"),
      lines: [
        {
          spentOn: budgetDay(-1),
          description: "Bollar",
          amountMinor: 10_000 * n,
          categoryId: cashDesk.cups,
        },
      ],
      explanation: "Kvittot försvann",
    });
    await asPersona("peter", "POST", `${ikn}/expense-claims/${id}/decision`, {
      decision: "approve",
    });
    claims.push(id);
  }
  const { batch } = await asPersona<{ batch: { id: string } }>(
    "peter",
    "POST",
    `${ikn}/payout-batches`,
    { method: "bank_file", claimIds: [claims[0]!], confirm: true },
    true,
  );
  payouts.batch = batch.id;
  const { rows } = await t.query<{ season_id: string }>(
    "admin",
    `WITH q AS (UPDATE duty_quotas SET buyout_price_minor = 30000 WHERE group_id = $1
       RETURNING club_id, group_id, season_id)
     INSERT INTO duty_buyouts (club_id, group_id, season_id, counts_for_person_id, shares,
       amount_minor, currency, status, source, paid_on)
     SELECT q.club_id, q.group_id, q.season_id, m.person_id, 1, 30000, 'SEK', 'paid', 'manual',
       current_date
     FROM q JOIN (SELECT DISTINCT group_id, person_id FROM group_memberships
       WHERE valid_to IS NULL AND group_id = $1 ORDER BY person_id LIMIT 5) m
       ON m.group_id = q.group_id
     RETURNING season_id`,
    [key("ikn-p2012")],
  );
  payouts.season = rows[0]!.season_id;
  // A P2012 player with the whole quota left.
  const { rows: free } = await t.query<{ person_id: string }>(
    "admin",
    `SELECT m.person_id FROM group_memberships m
     WHERE m.group_id = $1 AND m.function = 'member' AND m.valid_to IS NULL
       AND NOT EXISTS (SELECT 1 FROM duty_buyouts b WHERE b.counts_for_person_id = m.person_id)
       AND NOT EXISTS (SELECT 1 FROM task_assignments a
         WHERE a.counts_for_person_id = m.person_id)
     ORDER BY m.person_id LIMIT 1`,
    [key("ikn-p2012")],
  );
  payouts.player = free[0]!.person_id;
  // The seed's buy-outs in F2017: Elsa's is paid (its PDF is the worker's), Maja's open.
  const { rows: seeded } = await t.query<{
    person: string;
    id: string;
    season: string;
    request: string;
  }>(
    "admin",
    `SELECT counts_for_person_id AS person, id, season_id AS season, payment_request_id AS request
     FROM duty_buyouts WHERE group_id = $1`,
    [key("svk-f2017")],
  );
  const elsas = seeded.find((b) => b.person === key("elsa"))!;
  payouts.svkSeason = elsas.season;
  payouts.elsaRequest = elsas.request;
  payouts.majaBuyout = seeded.find((b) => b.person === key("maja"))!.id;
  await t.query(
    "admin",
    `INSERT INTO payment_receipt_documents (club_id, payment_id, object_key, sha256)
     SELECT club_id, id, 'budget/receipt.pdf', repeat('a', 64) FROM payments
     WHERE request_id = $1 AND status = 'paid'`,
    [payouts.elsaRequest],
  );
  await t.query(
    "admin",
    `INSERT INTO fee_payer_credits (club_id, payer_person_id, source, amount_minor,
       remaining_minor, currency, invoice_id)
     SELECT club_id, payer_person_id, 'overpayment', 5000, 5000, 'SEK', id
     FROM fee_invoices WHERE id = $1`,
    [ids.erikInvoice],
  );
}

/** Other clubs' paid claims in batches and buy-outs: `perClub` of each in every load club. */
async function addPayoutData(perClub: number): Promise<void> {
  const others = data.clubs.map((c) => c.id);
  await t.query(
    "admin",
    `WITH p AS (
       SELECT DISTINCT ON (club_id) club_id, person_id FROM club_memberships
       WHERE status = 'active' AND NOT club_id = ANY ($1::uuid[]) ORDER BY club_id, person_id),
     b AS (
       INSERT INTO expense_payout_batches (club_id, number, method, status, pay_on, currency,
         total_minor, payment_count, paid_on, sent_at)
       SELECT club_id, n, 'manual', 'paid', current_date, 'SEK', 100, 1, current_date, now()
       FROM p CROSS JOIN generate_series(1, $2::int) n RETURNING id, club_id),
     c AS (
       INSERT INTO expense_claims (club_id, kind, claimant_person_id, amount_minor, currency,
         status, decided_by_person_id, decided_at, paid_on, payout_batch_id, receipt_status,
         explanation)
       SELECT b.club_id, 'purchase', p.person_id, 100, 'SEK', 'paid', $3, now(), current_date,
         b.id, 'explained', 'Tappat'
       FROM b JOIN p USING (club_id) RETURNING id, club_id, claimant_person_id, payout_batch_id)
     INSERT INTO expense_payout_items (club_id, batch_id, claim_id, person_id, payout_id,
       amount_minor, status)
     SELECT club_id, payout_batch_id, id, claimant_person_id, uuidv7(), 100, 'paid' FROM c`,
    [others, perClub, key("peter")],
  );
}

const KEYS = { masterKeys: `test:${generateKeyBase64()}`, blindIndexKey: generateKeyBase64() };
/** All of them; with BUDGET_ONLY only the routes that contain its text (while working on one). */
const MEASURED = CASES.filter((c) => c.route.includes(process.env.BUDGET_ONLY ?? ""));
// By case: a route may have several (a list with and without a filter).
const before = new Map<(typeof CASES)[number], StatementCost>();
const after = new Map<(typeof CASES)[number], StatementCost>();
const dear = new Map<Case, string>();

/**
 * The audit events of the training cases. SVK's audit log is measured too: it
 * reads names only when an event on its page is about something with a name,
 * so these on the first page would change its number of statements (2 to 4).
 */
const forgetTrainingEvents = () =>
  t.query(
    "admin",
    "DELETE FROM audit.events WHERE resource_type = 'training_item' OR action LIKE '%.training_plans%'",
  );

/** The same of the plans' cases, and their history: the club's own is measured too. */
const forgetPlanChanges = async () => {
  await forgetTrainingEvents();
  await t.query(
    "admin",
    `DELETE FROM history.record_changes
     WHERE table_name IN ('public.activity_training_plans', 'public.series_training_plans')
       AND changed_at > $1`,
    [measuringSince],
  );
};

/** What the activities of the booking cases left. */
async function forgetBudgetActivities(): Promise<void> {
  await t.query(
    "admin",
    `WITH a AS (SELECT id FROM activities WHERE title = 'budget')
     DELETE FROM booking_requests WHERE id IN
       (SELECT request_id FROM bookings WHERE activity_id IN (SELECT id FROM a))`,
  );
  await t.query("admin", "DELETE FROM activities WHERE title = 'budget'");
  await t.query("admin", "DELETE FROM activity_series WHERE title = 'budget'");
  // Their dead rows stand among F2017's sessions, which other cases measure.
  await t.query("admin", "VACUUM activities, activity_series, schedule_entries");
  await forgetBookingHistory();
}

/** The history of the booking cases' writes: SVK's own history is measured too. */
const forgetBookingHistory = () =>
  t.query(
    "admin",
    `DELETE FROM history.record_changes
     WHERE table_name IN ('public.booking_requests', 'public.bookings') AND changed_at > $1`,
    [measuringSince],
  );

/**
 * Facility booking (P3.15): six hours of a court on each of the past days
 * `from`..`to`. Without triggers: the club's history is measured by itself.
 */
async function addBookings(from: number, to: number): Promise<void> {
  const [club, hall, court] = [key("svk"), DEMO_BOOKING_IDS.hall, DEMO_BOOKING_IDS.court2];
  await t.query(
    "admin",
    `BEGIN; SET LOCAL session_replication_role = replica;
     WITH times AS (
       SELECT uuidv7() AS request, uuidv7() AS booking,
         timestamptz '${budgetDay(0)}T00:00:00Z' - d * interval '1 day' + h * interval '1 hour' AS at
       FROM generate_series(${from}, ${to}) d, generate_series(8, 13) h),
     r AS (
       INSERT INTO booking_requests (id, club_id, place_id, space_id, renter_kind, group_id,
         purpose, status, first_starts_at, last_ends_at)
       SELECT request, '${club}', '${hall}', '${court}', 'group', '${key("svk-f2017")}',
         'training', 'approved', at, at + interval '1 hour' FROM times),
     o AS (
       INSERT INTO booking_occupancies (club_id, booking_id, place_id, unit, during)
       SELECT '${club}', booking, '${hall}', u, tstzrange(at, at + interval '1 hour')
       FROM times, unnest(ARRAY[3, 4]) u)
     INSERT INTO bookings (id, club_id, request_id, place_id, space_id, starts_at, ends_at, status)
     SELECT booking, '${club}', request, '${hall}', '${court}', at, at + interval '1 hour',
       'confirmed' FROM times;
     COMMIT`,
  );
}

beforeAll(async () => {
  t = await createTestDatabase();
  await t.query("admin", "CREATE EXTENSION IF NOT EXISTS pg_stat_statements");
  await t.query("admin", "INSERT INTO app_meta.seed_mode DEFAULT VALUES");
  const env = {
    db: t.db,
    // The app reads what the seed sealed (dietary needs, P3.4): one set of keys.
    services: createCoreServices(t.db, {
      encryption: new FieldEncryption(
        createKeyring({
          masterKeys: parseMasterKeys(KEYS.masterKeys),
          blindIndexKey: KEYS.blindIndexKey,
        }),
      ),
    }),
    clock: new SeedClock(),
    addPlatformOperator: async (personId: string, appointment?: OperatorAppointment) => {
      await addOperator(t, personId, appointment);
    },
    admin: async (sql: string) => {
      await t.query("admin", sql);
    },
    billingEnabled: BILLING,
  };
  await seed(env, { scenario: "demo", data });
  // An operator's open invitation (P3.26): what an operator and the club's
  // managers read about it.
  await t.query(
    "admin",
    `INSERT INTO invitations (club_id, kind, email, token_hash, role_preset, expires_at, max_uses,
       created_by_person_id, by_operator)
     VALUES ($1, 'email', 'budget@example.test', 'budget', 'club_manager',
       now() + interval '14 days', 1, $2, true)`,
    [key("svk"), key("anna")],
  );
  // With billing on, IK Norrbacka is on the free plan, which has no file
  // archive (402): the documents cases measure it on the standard plan.
  if (BILLING) {
    await t.db.withSystem("test:budgets", { clubId: key("ikn") }, (tx) =>
      tx.execute(sql`
        UPDATE billing.subscriptions
        SET plan_id = (SELECT id FROM billing.plans WHERE key = 'standard')
        WHERE club_id = ${key("ikn")}::uuid`),
    );
  }
  // What running the installation costs (D.1): three years of a cost that repeats.
  await t.query(
    "admin",
    `WITH first AS (
       INSERT INTO ops.cost_entries (id, month, flow, kind, amount_minor, currency, state, repeat_minor)
       VALUES ($1, date_trunc('month', now()) - interval '35 months', 'cost', 'servers', 10000, 'SEK',
           'confirmed', 10000),
         ($2, date_trunc('month', now()), 'cost', 'maps', 10000, 'SEK', 'expected', NULL)
       RETURNING id, month, repeat_minor)
     INSERT INTO ops.cost_entries (month, flow, kind, amount_minor, currency, state, repeats_from)
     SELECT f.month + n * interval '1 month', 'cost', 'servers', 10000, 'SEK', 'confirmed', f.id
     FROM first f CROSS JOIN generate_series(1, 34) n WHERE f.repeat_minor IS NOT NULL`,
    [COST_SERIES_ID, COST_ENTRY_ID],
  );
  // An announcement of Erik's with two pictures in its text (P3.28 part B), not sent.
  const [firstPicture, secondPicture] = [uuidv7(), uuidv7()];
  await t.query(
    "admin",
    `WITH a AS (
       INSERT INTO announcements (id, club_id, group_id, audience_id, title, body, channels,
         created_by_person_id)
       SELECT $1, club_id, group_id, audience_id, 'Med bilder', $4, '{board}', $5
       FROM announcements WHERE title = 'Planen är stängd den här veckan' RETURNING id, club_id)
     INSERT INTO announcement_pictures (id, club_id, announcement_id, content_type, size, status,
       width, height, unused_since)
     SELECT p, a.club_id, a.id, 'image/png', 1000, 'ready', 800, 600, NULL
     FROM a, unnest(ARRAY[$2, $3]::uuid[]) p`,
    [
      PICTURED_ANNOUNCEMENT_ID,
      firstPicture,
      secondPicture,
      [firstPicture, secondPicture].map((id) => `![Kartan](picture:${id})`).join("\n\n"),
      key("erik"),
    ],
  );
  await t.query("admin", "ANALYZE");
  const { rows } = await t.query<{
    activity: string;
    event: string;
    chat: string;
    message: string;
    folder: string;
    document: string;
    cup: string;
    announcement: string;
    minutes: string;
    assignment: string;
    role: string;
    programme: string;
    programmeDay: string;
    series: string;
    year: string;
    lastYear: string;
    voucher: string;
    majaRequest: string;
    alvaPayment: string;
    erikInvoice: string;
    welcomeAutomation: string;
    peterMessage: string;
    platformMessage: string;
    supportCase: string;
    freeSupportCase: string;
    teamAutomation: string;
  }>(
    "admin",
    `SELECT
       (SELECT s.id FROM activity_series s JOIN activity_series_groups sg ON sg.series_id = s.id
        WHERE sg.group_id = $1 AND (s.ends_on IS NULL OR s.ends_on > now()::date)
        ORDER BY s.id LIMIT 1) AS series,
       (SELECT a.id FROM activities a JOIN activity_groups ag ON ag.activity_id = a.id
        WHERE ag.group_id = $1 AND a.status = 'scheduled' AND a.starts_at > now()
          AND a.response_mode = 'requested' ORDER BY a.starts_at LIMIT 1) AS activity,
       (SELECT id FROM events WHERE title = 'Höstcupen i Strandviken' AND status = 'published') AS event,
       (SELECT id FROM chats WHERE default_for_group_id = $1) AS chat,
       (SELECT last_message_id FROM chats WHERE default_for_group_id = $1) AS message,
       (SELECT id FROM document_folders WHERE group_id = $2 AND name = 'Matchschema') AS folder,
       (SELECT id FROM documents WHERE name = 'Matchschema vår.pdf') AS document,
       (SELECT id FROM activities WHERE title = 'Vårcupen i Norrbacka') AS cup,
       (SELECT id FROM announcements WHERE title = 'Planen är stängd den här veckan') AS announcement,
       (SELECT d.id FROM documents d JOIN document_folders f ON f.id = d.folder_id
        WHERE f.name = 'Styrelseprotokoll' AND d.kind = 'governing' LIMIT 1) AS minutes,
       (SELECT a.id FROM task_assignments a JOIN tasks t ON t.id = a.task_id
        WHERE t.title = 'Skicka budgeten till revisorerna') AS assignment,
       (SELECT p.id FROM programmes p JOIN events e ON e.id = p.event_id
        WHERE e.title = 'Höstcupen i Strandviken' AND e.status = 'published') AS programme,
       (SELECT p.first_day::text FROM programmes p JOIN events e ON e.id = p.event_id
        WHERE e.title = 'Höstcupen i Strandviken' AND e.status = 'published') AS "programmeDay",
       (SELECT id FROM roles WHERE club_id = $3 AND scope = 'club'
          AND template_key = 'registrar') AS role,
       (SELECT id FROM accounting_fiscal_years WHERE club_id = $3 AND status = 'open'
        ORDER BY starts_on DESC LIMIT 1) AS year,
       (SELECT id FROM accounting_fiscal_years WHERE club_id = $3 AND status = 'adopted'
        ORDER BY starts_on DESC LIMIT 1) AS "lastYear",
       (SELECT v.id FROM accounting_vouchers v JOIN accounting_fiscal_years y ON y.id = v.fiscal_year_id
        WHERE v.club_id = $3 AND y.status = 'open' AND v.status = 'posted'
        ORDER BY v.number DESC LIMIT 1) AS voucher,
       (SELECT id FROM payment_requests WHERE person_id = $4 AND status = 'open'
          AND purpose NOT IN ('cash_desk_contribution', 'duty_buyout')) AS "majaRequest",
       (SELECT p.id FROM payments p JOIN payment_requests r ON r.id = p.request_id
        WHERE r.person_id = $5 AND p.status = 'paid'
          AND r.purpose <> 'cash_desk_contribution') AS "alvaPayment",
       (SELECT id FROM fee_invoices WHERE payer_person_id = $6 AND reminder_step = 1) AS "erikInvoice",
       (SELECT id FROM platform_messages LIMIT 1) AS "platformMessage",
       (SELECT id FROM support_cases WHERE status = 'open' AND handled_by_person_id IS NOT NULL) AS "supportCase",
       (SELECT id FROM support_cases WHERE handled_by_person_id IS NULL) AS "freeSupportCase",
       (SELECT i.id FROM automation_installations i
        JOIN applet_versions v ON v.id = i.applet_version_id JOIN applets a ON a.id = v.applet_id
        WHERE i.club_id = $3 AND a.key = 'laganda.welcome-club') AS "welcomeAutomation",
       (SELECT id FROM automation_messages WHERE about_person_id = $7 AND kind = 'subject'
        LIMIT 1) AS "peterMessage",
       (SELECT id FROM automation_installations WHERE group_id = $1 LIMIT 1) AS "teamAutomation"`,
    [
      key("svk-f2017"),
      key("ikn-f2015"),
      key("svk"),
      key("maja"),
      key("alva"),
      key("erik"),
      key("peter"),
    ],
  );
  // A fee run as its job leaves it, with 60 invoices to look through (P3.10).
  const run = await t.query<{ id: string }>(
    "admin",
    `WITH run AS (
       INSERT INTO fee_invoice_runs (club_id, name, plan_ids, on_date, issue_date, grouping, currency,
         invoice_count, total_minor, status, by_person_id)
       SELECT club_id, 'Budget', ARRAY[id], now()::date, now()::date, 'per_payer', 'SEK', 60, 600000,
              'previewed', $2
       FROM fee_plans WHERE club_id = $1 ORDER BY id LIMIT 1
       RETURNING id, club_id, plan_ids[1] AS plan_id),
     drafts AS (
       INSERT INTO fee_run_drafts (club_id, run_id, position, batch, payer_person_id, due_date,
         total_minor, lines)
       SELECT run.club_id, run.id, m.n, 0, m.person_id, now()::date + 30, 10000,
         jsonb_build_array(jsonb_build_object('personId', m.person_id, 'planId', run.plan_id,
           'groupId', NULL, 'description', 'Avgift', 'periodStart', now()::date,
           'periodEnd', now()::date, 'amountMinor', 10000, 'discountMinor', 0,
           'discounts', '[]'::jsonb, 'vatCode', 'se.exempt'))
       FROM run CROSS JOIN LATERAL (
         SELECT person_id, row_number() OVER (ORDER BY person_id)::int AS n
         FROM club_memberships WHERE club_id = run.club_id AND status = 'active' LIMIT 60) m
       RETURNING run_id)
     SELECT id FROM run WHERE (SELECT count(*) FROM drafts) > 0`,
    [key("svk"), key("sara")],
  );
  // Peter's notice of his welcome (the worker makes it; the seed runs no worker).
  await t.query(
    "admin",
    `INSERT INTO notifications (recipient_person_id, club_id, category, type, subject_type,
       subject_id, about_person_ids, params, dedupe_key)
     VALUES ($1, $2, 'club', 'automation.message', 'automation_message', $3, $4, '{}', $5)`,
    [
      key("peter"),
      key("ikn"),
      rows[0]!.peterMessage,
      [key("peter")],
      `automation.message:${rows[0]!.peterMessage}`,
    ],
  );
  // Elsa's picture, uploaded by Anna (P3.3): the "uploaded" call's case.
  const picture = await t.query<{ id: string }>(
    "admin",
    `INSERT INTO person_pictures (person_id, content_type, size, uploaded_by_person_id)
     VALUES ($1, 'image/jpeg', 250000, $2) RETURNING id`,
    [key("elsa"), key("anna")],
  );
  const sheets = await t.query<{ sheet: string; sheetVersion: string; work: string }>(
    "admin",
    `SELECT d.id AS sheet, d.current_version_id AS "sheetVersion", l.work_id AS work
     FROM documents d JOIN repertoire_work_documents l ON l.document_id = d.id
     WHERE d.club_id = $1 AND d.name = 'Aftonen.pdf'`,
    [key("smf")],
  );
  const badge = await t.query<{ id: string }>(
    "admin",
    "SELECT id FROM badges WHERE club_id = $1 AND name = 'Naturen'",
    [key("sjs")],
  );
  const training = await t.query<
    Pick<
      typeof ids,
      | "session"
      | "sessionVersion"
      | "sharedItem"
      | "sharedVersion"
      | "sharedSlug"
      | "sharedReport"
      | "exercise"
      | "exerciseVersion"
      | "trainingPicture"
      | "planned"
    >
  >(
    "admin",
    `WITH p AS (INSERT INTO training_pictures (club_id, content_type, size, uploaded_by_person_id)
       VALUES ($1, 'image/png', 2000, $2) RETURNING id)
     SELECT s.id AS session, s.current_version_id AS "sessionVersion",
       tp.shared_item_id AS "sharedItem", tp.shared_version_id AS "sharedVersion",
       (SELECT slug FROM shared_training_items WHERE id = tp.shared_item_id) AS "sharedSlug",
       (SELECT r.id FROM shared_content_reports r WHERE r.shared_item_id = tp.shared_item_id LIMIT 1) AS "sharedReport", e.id AS exercise, e.current_version_id AS "exerciseVersion",
       p.id AS "trainingPicture",
       (SELECT a.id FROM activities a WHERE a.series_id = $3 AND a.starts_at > now() + interval '1 day'
        ORDER BY a.starts_at LIMIT 1) AS planned
     FROM p, training_items s, training_items e, training_publications tp
     WHERE tp.version_id = s.current_version_id AND s.club_id = $1 AND s.kind = 'session' AND e.club_id = $1
       AND e.title = 'Fingerslag i trianglar'`,
    [key("svk"), key("erik"), DEMO_ACTIVITY_IDS.svkF2017Series],
  );
  // One IKN P2012 session that has just begun, for "Done" in attendance (P3.33).
  const begun = await t.query<{ id: string }>(
    "admin",
    `SELECT a.id FROM activities a JOIN activity_groups g ON g.activity_id = a.id
     WHERE g.group_id = $1 AND a.starts_at > now() - interval '1 hour' AND a.status <> 'cancelled'
     ORDER BY a.starts_at LIMIT 1`,
    [key("ikn-p2012")],
  );
  await t.query(
    "admin",
    "UPDATE activities SET starts_at = now() - interval '10 minutes', ends_at = now() + interval '3 hours', meet_at = NULL WHERE id = $1",
    [begun.rows[0]!.id],
  );
  const workout = await t.query<{ id: string }>(
    "admin",
    "SELECT id FROM workouts WHERE person_id = $1 AND form <> 'gym' ORDER BY started_at DESC LIMIT 1",
    [key("anna")],
  );
  const gymExercise = await t.query<{ id: string }>(
    "admin",
    "SELECT exercise_key AS id FROM workout_exercises WHERE person_id = $1 ORDER BY id LIMIT 1",
    [key("anna")],
  );
  // Anna's own programme (P3.38), one session of it done; its picture is added below.
  const planned = await t.query<{ id: string; session: string }>(
    "admin",
    `SELECT programme_id AS id, programme_session_id AS session FROM workouts
     WHERE person_id = $1 AND programme_id IS NOT NULL`,
    [key("anna")],
  );
  ids = {
    ...rows[0]!,
    iknSession: begun.rows[0]!.id,
    previewedRun: run.rows[0]!.id,
    ...sheets.rows[0]!,
    ...training.rows[0]!,
    badge: badge.rows[0]!.id,
    picture: picture.rows[0]!.id,
    workout: workout.rows[0]!.id,
    gymExercise: gymExercise.rows[0]!.id,
    trainingProgramme: planned.rows[0]!.id,
    trainingSession: planned.rows[0]!.session,
    programmePicture: uuidv7(),
  };
  // Adopted minutes with two pictures in their text (P3.28 part C).
  const [inMinutes, alsoInMinutes] = [uuidv7(), uuidv7()];
  await t.query(
    "admin",
    `WITH d AS (
       INSERT INTO documents (id, club_id, folder_id, group_id, kind, governing_status, name)
       SELECT $1, club_id, folder_id, group_id, kind, 'draft', 'Med bilder'
       FROM documents WHERE id = $2 RETURNING id, club_id),
     v AS (
       INSERT INTO document_versions (club_id, document_id, number, file_name, body, size, sha256,
         content_type, status, adopted_on, effective_from, adopted_at)
       SELECT club_id, id, 1, 'Med bilder.md', $5, 1, repeat('a', 64), 'text/markdown', 'clean',
         current_date, current_date, now()
       FROM d)
     INSERT INTO document_pictures (id, club_id, document_id, content_type, size, status, width,
       height, unused_since)
     SELECT p, d.club_id, d.id, 'image/png', 1000, 'ready', 800, 600, NULL
     FROM d, unnest(ARRAY[$3, $4]::uuid[]) p`,
    [
      PICTURED_DOCUMENT_ID,
      ids.minutes,
      inMinutes,
      alsoInMinutes,
      [inMinutes, alsoInMinutes].map((id) => `![Kartan](picture:${id})`).join("\n\n"),
    ],
  );
  await t.query(
    "admin",
    `UPDATE documents d SET governing_status = 'adopted', current_version_id = v.id
     FROM document_versions v WHERE v.document_id = d.id AND d.id = $1`,
    [PICTURED_DOCUMENT_ID],
  );
  await t.query(
    "admin",
    `INSERT INTO training_media (id, person_id, programme_id, kind, state, shows, content_type,
       size, width, height)
     VALUES ($1, $2, $3, 'picture', 'ready', 'nobody', 'image/webp', 1000, 1600, 900)`,
    [ids.programmePicture, key("anna"), ids.trainingProgramme],
  );
  const spare = await env.services.trainingProgrammes.add(
    { actorKind: "person", personId: key("anna"), requestId: "budget" },
    { clientId: uuidv7(), content: programmeContent() },
  );
  const { rows: sealed } = await t.query<typeof spareProgramme>(
    "admin",
    "SELECT id, sealed FROM training_programmes WHERE id = $1",
    [spare.id],
  );
  Object.assign(spareProgramme, sealed[0]);
  if (process.env.BUDGET_EXPLAIN) {
    // The plans of every statement into the PostgreSQL log (docker logs).
    for (const setting of [
      "session_preload_libraries = 'auto_explain'",
      "auto_explain.log_min_duration = 0",
      "auto_explain.log_analyze = on",
      "auto_explain.log_buffers = on",
      // Also the statements inside SQL functions (app.erasure_assignments, P1.8b).
      "auto_explain.log_nested_statements = on",
    ]) {
      await t.query("admin", `ALTER DATABASE ${t.name} SET ${setting}`);
    }
  }
  app = await createTestApp({
    ENCRYPTION_MASTER_KEYS: KEYS.masterKeys,
    NOTIFICATION_TOKEN_KEY: "notification-token-key-for-tests-0123456789",
    BLIND_INDEX_KEY: KEYS.blindIndexKey,
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    // As in production: relationship and protected sets come from Valkey.
    VALKEY_URL: process.env.VALKEY_URL ?? "redis://127.0.0.1:6379",
    // One connection, warm after the first requests: a new connection reads the
    // catalogue first (hundreds of pages once), which says nothing about a request.
    DATABASE_POOL_MAX: "1",
    // Calendar feeds (P1.11) are measured as rendered, not from the cache.
    CALENDAR_TOKEN_KEY: "calendar-token-key-for-tests-0123456789",
    CALENDAR_FEED_CACHE_SECONDS: "0",
    // Download links are signed offline (P2.2); nothing is fetched from storage.
    S3_ENDPOINT: "http://127.0.0.1:9",
    S3_PUBLIC_ENDPOINT: "https://s3.laganda.test",
    S3_REGION: "garage",
    S3_ACCESS_KEY_ID: "GKtest",
    S3_SECRET_ACCESS_KEY: "test-secret",
    FEATURE_FILM: "true",
    ...NO_RATE_LIMITS,
  });
  // Every 20 seconds it reads which functions are on: no request's cost (ADR 0107).
  await app.app.get<InstallationFeatures>(FEATURES).stop();
  // The console's secrets likewise (ADR 0108).
  await app.app.get<InstallationSecrets>(SECRETS).stop();
  const { rows: filmed } = await t.query<{ id: string }>(
    "admin",
    "SELECT activity_id AS id FROM films WHERE id = $1",
    [DEMO_FILM_IDS.f2017],
  );
  filmedActivityId = filmed[0]!.id;
  await addMatchMove();
  await addWatchData(1, 150, 60);
  await addForum();
  // Before IKN's books: its budget follows the modules.
  await addClubBudgets();
  await addCashDesk();
  await addCashDeskData(20, 20, 20);
  await addCollection();
  await addLargeSection(env.services);
  await addOccasion(env.services);
  await addBookings(1, 60);
  await addPayouts();
  await addPublicPosts(1, 20);
  await addSharedWorkouts(false);
  await addFriends(false);
  await addOverTime(0, 3);
  await addGivenProgrammes(false);
  await readDevelopmentPlan(env.services);
  await addTeamsPlans(`'${key("svk-f2017")}'`);
  const { rows: postRows } = await t.query<{ id: string; picture: string }>(
    "admin",
    `SELECT p.id, i.id AS picture FROM public_posts p JOIN public_pictures i ON i.post_id = p.id
     WHERE p.slug = $1`,
    [POST_SLUG],
  );
  Object.assign(publicPost, postRows[0]);
  const { rows: asked } = await t.query<{ id: string }>(
    "admin",
    "SELECT id FROM privacy_cases WHERE state = 'answered'",
  );
  privacyCaseId = asked[0]!.id;
  const { rows: breaches } = await t.query<{ id: string }>(
    "admin",
    "SELECT id FROM privacy_breaches",
  );
  privacyBreachId = breaches[0]!.id;
  measuringSince = new Date().toISOString();
  await t.query("admin", "VACUUM (ANALYZE)");
  for (const c of MEASURED) before.set(c, await measure(c));
  // About 30 times the people, activities, answers and notices.
  await seed(env, { scenario: "load", size: LOAD_CLUBS });
  await addWatchData(2, 3000, 60);
  await addForumData(6000, 1500, 600);
  await addSubjectData(3600, 1500);
  await addCashDeskData(600, 30, 600);
  await addBookings(61, 1800);
  await addPayoutData(100);
  await addPublicPosts(21, 600);
  // Years of own workouts (P3.25), and everybody else's. Without triggers, as
  // the programmes below: writing their history took half a minute.
  await t.query(
    "admin",
    `BEGIN; SET LOCAL session_replication_role = replica;
     INSERT INTO workouts (person_id, client_id, form, started_at, time_zone, duration_s,
       programme_id, programme_session_id)
     SELECT p.id, uuidv7(), 'run', now() - make_interval(days => 40 + n), 'Europe/Stockholm', 1800,
       NULL::uuid, NULL::uuid
     FROM people p, generate_series(1, 20) n
     UNION ALL
     SELECT '${key("anna")}', uuidv7(), 'run', now() - make_interval(days => 61 + n),
       'Europe/Stockholm', 1800, '${ids.trainingProgramme}', '${ids.trainingSession}'
     FROM generate_series(1, 600) n;
     COMMIT`,
  );
  await addMatchMoves();
  await addSharedWorkouts(true);
  await addFriends(true);
  await addOverTime(3, 600);
  await addGivenProgrammes(true);
  await addDevelopmentPlans();
  // Everybody has two programmes (P3.38) with four pictures each. Anna's list has
  // what she wrote: nobody has more than TRAINING_PROGRAMME_LIMITS.perPerson.
  // Without triggers: their history would only fill the disk.
  await t.query(
    "admin",
    `BEGIN; SET LOCAL session_replication_role = replica;
     WITH p AS (
       INSERT INTO training_programmes (person_id, client_id, sealed)
       SELECT id, uuidv7(), 'load' FROM people, generate_series(1, 2) WHERE id <> '${key("anna")}'
       RETURNING id, person_id)
     INSERT INTO training_media (id, person_id, programme_id, kind, state, shows, content_type,
       size, width, height)
     SELECT uuidv7(), person_id, id, 'picture', 'ready', 'nobody', 'image/webp', 1000, 1600, 900
     FROM p, generate_series(1, 4);
     COMMIT`,
  );
  // Each with the exercises that she does (older than those that are read by name).
  // Without triggers, as the programmes above.
  await t.query(
    "admin",
    `BEGIN; SET LOCAL session_replication_role = replica;
     INSERT INTO workout_exercises (workout_id, person_id, started_at, sort_order, exercise_key,
       from_library, sealed_name, sets)
     SELECT w.id, w.person_id, w.started_at, k.n, k.exercise_key, false, 'load',
       '[{"reps": 5, "weightG": 60000, "seconds": null}]'
     FROM workouts w, (
       SELECT exercise_key, row_number() OVER (ORDER BY exercise_key) AS n
       FROM workout_exercises WHERE person_id = '${key("anna")}' GROUP BY exercise_key) k
     WHERE w.source = 'manual' AND w.sealed IS NULL AND w.form = 'run'
       AND w.splits IS NULL AND w.started_at < now() - interval '41 days'
     -- As they are written down: one workout after the other.
     ORDER BY w.person_id, w.started_at, k.n;
     COMMIT`,
  );
  // Badges (P3.23 part C): the load clubs' members have twenty each. Not the demo
  // clubs', whose history they would fill.
  await t.query(
    "admin",
    `BEGIN; SET LOCAL session_replication_role = replica;
     WITH b AS (
       INSERT INTO badges (club_id, name)
       SELECT c.id, 'Budget ' || n FROM clubs c, generate_series(1, 20) n
       WHERE NOT c.id = ANY ('{${data.clubs.map((c) => c.id).join()}}'::uuid[]) RETURNING id, club_id)
     INSERT INTO badge_awards (club_id, badge_id, person_id, awarded_on)
     SELECT b.club_id, b.id, m.person_id, current_date
     FROM b JOIN club_memberships m ON m.club_id = b.club_id AND m.status = 'active'
     ON CONFLICT DO NOTHING;
     COMMIT`,
  );
  // Films (P4.1): one of every load club's activities, a no from every
  // seventh member and a team that films in every club.
  await t.query(
    "admin",
    `WITH s AS (INSERT INTO video_settings (club_id, learning_on)
       SELECT id, true FROM clubs WHERE NOT id = ANY ($1::uuid[])),
     o AS (INSERT INTO film_objections (club_id, person_id)
       SELECT club_id, person_id FROM (SELECT DISTINCT ON (club_id, person_id) club_id, person_id
         FROM club_memberships WHERE status = 'active' AND NOT club_id = ANY ($1::uuid[])) m
       WHERE hashtext(person_id::text) % 7 = 0),
     r AS (INSERT INTO film_removal_requests (club_id, kind)
       SELECT id, 'removal' FROM clubs, generate_series(1, 20) WHERE NOT id = ANY ($1::uuid[]))
     INSERT INTO films (id, club_id, activity_id, content_type, size, seconds, state, codec, keep_until)
     SELECT uuidv7(), club_id, id, 'video/mp4', 1000, 60, 'ready', 'h264', current_date + 90
     FROM activities WHERE NOT club_id = ANY ($1::uuid[])`,
    [data.clubs.map((c) => c.id)],
  );
  // The training library (P3.13): fifty exercises in every load club
  // (not the demo clubs, as above).
  await t.query(
    "admin",
    `WITH i AS (
       INSERT INTO training_items (club_id, kind, status, shown_at, current_version_id, title, language)
       SELECT c.id, 'exercise', 'club', now(), uuidv7(), 'Budget boll ' || n, 'sv'
       FROM clubs c, generate_series(1, 50) n WHERE NOT c.id = ANY ($1::uuid[])
       RETURNING id, club_id, current_version_id)
     INSERT INTO training_item_versions (id, club_id, item_id, number, content)
     SELECT current_version_id, club_id, id, 1, '{"title": "Budget"}' FROM i`,
    [data.clubs.map((c) => c.id)],
  );
  // Questions about personal data (P3.31): a hundred in every load club, a
  // third of them waiting, each with a conversation.
  await t.query(
    "admin",
    `WITH c AS (
       INSERT INTO privacy_cases (club_id, kind, asker_kind, address_sealed, locale, state, due_at)
       SELECT c.id, 'question', 'outsider', 'x', 'sv',
         CASE WHEN n % 3 = 0 THEN 'waiting' ELSE 'answered' END, now() + n * interval '1 hour'
       FROM clubs c, generate_series(1, 100) n WHERE NOT c.id = ANY ($1::uuid[])
       RETURNING id, club_id)
     INSERT INTO privacy_case_messages (club_id, case_id, from_club, body_sealed)
     SELECT club_id, id, n = 2, 'x' FROM c, generate_series(1, 2) n`,
    [data.clubs.map((c) => c.id)],
  );
  // Twenty breaches and thirty assessments in every load club (P3.31).
  await t.query(
    "admin",
    `WITH b AS (
       INSERT INTO privacy_breaches (club_id, source, known_at, due_at, details_sealed)
       SELECT c.id, 'club', now(), now() + n * interval '3 hours', 'x'
       FROM clubs c, generate_series(1, 20) n WHERE NOT c.id = ANY ($1::uuid[]))
     INSERT INTO privacy_assessments (club_id, function_key, version, state, decision,
       decision_reason, decided_at)
     SELECT c.id, f, n, 'decided', 'on', 'x', now()
     FROM clubs c, generate_series(1, 10) n,
       unnest(ARRAY['public_page', 'public_squads', 'public_squads_children']) f
     WHERE NOT c.id = ANY ($1::uuid[])
     ON CONFLICT DO NOTHING -- a club nearby (P3.42) has its own first one`,
    [data.clubs.map((c) => c.id)],
  );
  // What the load clubs have shared (part C), older and newer than SVK's.
  await t.query(
    "admin",
    `WITH n AS (
       SELECT c.id AS club, uuidv7(CASE WHEN n % 2 = 0 THEN interval '-1 year' ELSE interval '1 hour' END) AS id,
         uuidv7() AS version, n
       FROM clubs c, generate_series(1, 200) n WHERE NOT c.id = ANY ($1::uuid[])),
     v AS (INSERT INTO shared_training_versions (id, item_id, number, licence, content, checksum)
       SELECT version, id, 1, 'cc-by-4.0', '{"title": "Budget"}', repeat('a', 64) FROM n)
     INSERT INTO shared_training_items (id, publisher_club_id, publisher_name, kind, reach,
       current_version_id, licence, title, language)
     SELECT id, club, 'Budget', 'exercise', 'clubs', version, 'cc-by-4.0', 'Budget boll ' || n, 'sv' FROM n`,
    [data.clubs.map((c) => c.id)],
  );
  // Support cases (P3.26 part D): sixty that wait, and two thousand closed ones
  // (nothing here reads those: what they say is not sealed).
  const { rows: writers } = await t.query<{ clubId: string; personId: string }>(
    "admin",
    `SELECT DISTINCT ON (club_id) club_id AS "clubId", person_id AS "personId"
     FROM club_role_assignments WHERE role = 'club_manager' AND NOT club_id = ANY ($1::uuid[])
     ORDER BY club_id LIMIT 3`,
    [data.clubs.map((c) => c.id)],
  );
  for (const writer of writers) {
    for (let i = 0; i < 20; i += 1) {
      await env.services.support.create(
        { actorKind: "person", requestId: "budget", ...writer },
        { subject: "Budget", body: "Budget" },
      );
    }
  }
  await forgetSupportEvents();
  await t.query(
    "admin",
    `WITH c AS (
       INSERT INTO support_cases (club_id, app_version, status, status_since, closed_at)
       SELECT c.id, 'budget', 'closed', now(), now() FROM clubs c, generate_series(1, 50) n
       WHERE NOT c.id = ANY ($1::uuid[]) RETURNING id, club_id)
     INSERT INTO support_case_messages (club_id, case_id, from_support, body_sealed)
     SELECT club_id, id, false, 'budget' FROM c`,
    [data.clubs.map((c) => c.id)],
  );
  // VACUUM as well: a measurement must not depend on whether autovacuum has
  // set the visibility map yet (index-only scans read the heap until then).
  await t.query("admin", "VACUUM (ANALYZE)");
  for (const c of MEASURED) after.set(c, await measure(c));
  // Only against hanging, no budget: 6 to 14 minutes in CI, depending on the runner.
}, 1_800_000);
afterAll(async () => {
  valkey.disconnect();
  await app?.close();
  await t?.drop();
});

describe("request budgets", () => {
  it("covers every endpoint the mobile app calls", () => {
    // A case may say for whom, or of what, after the route: "(occasion, leader)".
    const listed = new Set([
      ...CASES.map((c) => c.route.replace(/ \(.*$/, "")),
      ...Object.keys(NOT_HERE),
    ]);
    expect(mobileRoutes().filter((r) => !listed.has(r))).toEqual([]);
  });

  it.each(MEASURED.map((c) => [c.route, c] as const))(
    "%s stays within its budget and does not grow with the data",
    (_route, c) => {
      const small = before.get(c)!;
      const large = after.get(c)!;
      const summary = `${c.route}: ${small.statements}→${large.statements} statements, ${small.pages}→${large.pages} pages${dear.has(c) ? `\n${dear.get(c)}\n` : ""}`;
      expect(large.statements, summary).toBeLessThanOrEqual(c.statements);
      expect(large.statements, summary).toBe(small.statements);
      expect(large.pages, summary).toBeLessThanOrEqual(c.pages);
      // About 30 times the data may add index levels and a few pages (up to
      // about twice as many for these small numbers), never pages in proportion to it.
      expect(large.pages, summary).toBeLessThanOrEqual(
        Math.ceil(small.pages * 2.5) + 20 + (c.settled ?? 0),
      );
    },
  );
});
