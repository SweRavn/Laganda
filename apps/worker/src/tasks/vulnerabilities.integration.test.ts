// SPDX-License-Identifier: AGPL-3.0-only
// The nightly look for known vulnerabilities (S.8, ADR 0111): what a look
// that got through writes and takes away; that a list which is cut off, too
// large or wrong changes nothing that was known; and that those with
// `maintenance` are told once of each advisory that may matter, and of
// nothing else.
import { sql } from "@laganda/db";
import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { SafeFetchError } from "@laganda/server-kit/safe-fetch";
import { inPieces, testAdvisory, testZip, type TestZipFile } from "@laganda/server-kit/testing/zip";
import type { VulnerabilityListSource } from "@laganda/server-kit/vulnerabilities";
import { type LibraryList, uuidv7 } from "@laganda/shared";
import type { JobHelpers } from "graphile-worker";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { notificationsHandler } from "../notifications/handler.ts";
import { lookAtVulnerabilities, vulnerabilitiesTask } from "./vulnerabilities.ts";

let t: TestDatabase;
const [operator, other] = [uuidv7(), uuidv7()];
const admin = async <T extends Record<string, unknown>>(text: string, values: unknown[] = []) =>
  (await t.query("admin", text, values)).rows as T[];

const handler = notificationsHandler({
  channels: { email: true, push: false },
  mail: { webUrl: "https://laganda.test", invitationTokenKey: undefined },
});

beforeAll(async () => {
  t = await createTestDatabase();
  await admin(
    `INSERT INTO people (id, given_name, family_name) VALUES ($1, 'Olle', 'Test'), ($2, 'Stina', 'Test')`,
    [operator, other],
  );
  await admin(
    `INSERT INTO accounts (person_id, email, email_verified_at)
     VALUES ($1, 'olle@example.test', now()), ($2, 'stina@example.test', now())`,
    [operator, other],
  );
  await addOperator(t, operator, { label: "Drift", capabilities: ["maintenance"] });
  await addOperator(t, other, { label: "Annan", capabilities: ["billing"] });
});
afterAll(async () => {
  await t?.drop();
});
beforeEach(async () => {
  await admin("TRUNCATE ops.vulnerabilities, ops.vulnerability_look");
  await admin("DELETE FROM outbox.events WHERE type = 'ops.vulnerability.found'");
  await admin("DELETE FROM notifications WHERE type = 'ops.vulnerability.found'");
});

const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

const libraries = (more: LibraryList["libraries"] = []): LibraryList => ({
  format: 1,
  libraries: [
    { name: "web-server", version: "4.2.0", places: ["server"] },
    { name: "parser", version: "1.0.0", places: ["server"] },
    { name: "parser", version: "2.0.0", places: ["server", "app"] },
    { name: "image-tool", version: "1.8.0", places: ["server"] },
    { name: "app-widget", version: "0.9.1", places: ["app"] },
    { name: "test-runner", version: "9.1.0", places: ["tools"] },
    { name: "template", version: "2.0.3", places: ["server"] },
    { name: "old-judged", version: "1.0.0", places: ["server"] },
    { name: "no-word", version: "1.0.0", places: ["server"] },
    ...more,
  ],
  exceptions: [
    { id: "GHSA-judged", reason: "template 2.0.3: only our own templates.", until: day(30) },
    { id: "GHSA-lapsed", reason: "old-judged 1.0.0: looked at a year ago.", until: day(0) },
  ],
});

const open = [{ introduced: "0" }];
const LIST: TestZipFile[] = [
  // May matter: serious, on the server, not judged. Two versions of one library: one notice.
  testAdvisory("GHSA-matters", "parser", [{ introduced: "0" }, { fixed: "3.0.0" }], {
    aliases: ["CVE-2026-0001"],
  }),
  testAdvisory("GHSA-critical", "web-server", open, {
    database_specific: { severity: "CRITICAL" },
  }),
  // No word for how serious: counted as serious.
  testAdvisory("GHSA-no-word", "no-word", open, { database_specific: {} }),
  // A judgement whose day has come no longer holds.
  testAdvisory("GHSA-lapsed", "old-judged", open),
  // Do not: less serious; only in the app; only in tools; judged harmless.
  testAdvisory("GHSA-moderate", "image-tool", open, {
    database_specific: { severity: "MODERATE" },
  }),
  testAdvisory("GHSA-app", "app-widget", open, { database_specific: { severity: "CRITICAL" } }),
  testAdvisory("MAL-2026-1", "test-runner", open, { database_specific: {} }),
  testAdvisory("GHSA-judged", "template", open, { database_specific: { severity: "CRITICAL" } }),
  // Nothing of ours, and one taken back.
  testAdvisory("GHSA-else", "somebody-elses", open),
  testAdvisory("GHSA-withdrawn", "web-server", open, { withdrawn: "2026-12-01T00:00:00Z" }),
];

const from =
  (archive: Buffer): VulnerabilityListSource =>
  (consume) =>
    consume(inPieces(archive, 900));
const look = (files: TestZipFile[], list: LibraryList = libraries()) =>
  lookAtVulnerabilities(t.db, { on: true, libraries: () => list, source: from(testZip(files)) });

const kept = () =>
  admin<{ advisory: string; library: string; version: string }>(
    `SELECT advisory, library, version, severity, places, fixed_in, judgement IS NOT NULL AS judged,
       ops.vulnerability_matters(severity, places, judgement, judged_until) AS matters,
       notified_at IS NOT NULL AS told
     FROM ops.vulnerabilities ORDER BY sort, advisory, version`,
  );
const lookRow = async () =>
  (
    await admin(
      `SELECT looked_at > now() - interval '1 minute' AS looked,
         succeeded_at > now() - interval '1 minute' AS succeeded, failure, advisories, libraries
       FROM ops.vulnerability_look`,
    )
  )[0];

/** Delivers what was published, twice, and answers with the advisories told of. */
async function deliver(): Promise<string[]> {
  const events = await admin<{ payload: { advisory: string }; idempotency_key: string }>(
    "DELETE FROM outbox.events WHERE type = 'ops.vulnerability.found' RETURNING payload, idempotency_key",
  );
  for (const { payload, idempotency_key: idempotencyKey } of [...events, ...events]) {
    const event = { id: uuidv7(), type: "ops.vulnerability.found", payload, idempotencyKey };
    await t.db.withSystem("test", {}, (tx) => handler.handle(event as never, tx));
  }
  return events.map((e) => e.payload.advisory).sort();
}
const notices = () =>
  admin(
    `SELECT recipient_person_id, club_id, subject_type, params FROM notifications
     WHERE type = 'ops.vulnerability.found' ORDER BY params->>'library'`,
  );

const MATTER = ["GHSA-critical", "GHSA-lapsed", "GHSA-matters", "GHSA-no-word"];

describe("ops:vulnerabilities", () => {
  it("writes what the list says of our libraries, and when it looked", async () => {
    expect(await look(LIST)).toEqual({ result: "looked", advisories: 10, found: 9, told: MATTER });
    const row = (
      advisory: string,
      library: string,
      version: string,
      severity: string,
      places: string[],
      more: { fixed_in?: string; judged?: boolean; matters?: boolean } = {},
    ) => ({
      ...{ advisory, library, version, severity, places },
      fixed_in: more.fixed_in ?? null,
      judged: more.judged ?? false,
      matters: more.matters ?? false,
      told: more.matters ?? false,
    });
    expect(await kept()).toEqual([
      // On the server first, the most serious first; then the app; then tools.
      row("GHSA-critical", "web-server", "4.2.0", "critical", ["server"], { matters: true }),
      row("GHSA-judged", "template", "2.0.3", "critical", ["server"], { judged: true }),
      row("GHSA-lapsed", "old-judged", "1.0.0", "high", ["server"], {
        judged: true,
        matters: true,
      }),
      row("GHSA-matters", "parser", "1.0.0", "high", ["server"], {
        fixed_in: "3.0.0",
        matters: true,
      }),
      row("GHSA-matters", "parser", "2.0.0", "high", ["server", "app"], {
        fixed_in: "3.0.0",
        matters: true,
      }),
      row("GHSA-no-word", "no-word", "1.0.0", "unknown", ["server"], { matters: true }),
      row("GHSA-moderate", "image-tool", "1.8.0", "moderate", ["server"]),
      row("GHSA-app", "app-widget", "0.9.1", "critical", ["app"]),
      row("MAL-2026-1", "test-runner", "9.1.0", "critical", ["tools"]),
    ]);
    expect(await lookRow()).toEqual({
      looked: true,
      succeeded: true,
      failure: null,
      advisories: 10,
      libraries: 9,
    });
  });

  it("tells those with `maintenance` once of each that may matter, and of nothing else", async () => {
    await look(LIST);
    expect(await deliver()).toEqual(MATTER);
    const told = (library: string, level: string) => ({
      ...{ recipient_person_id: operator, club_id: null, subject_type: "ops_vulnerabilities" },
      params: { library, level },
    });
    const first = [
      told("no-word", "unknown"),
      told("old-judged", "high"),
      // One notice for the advisory, though two versions of the library have it.
      told("parser", "high"),
      told("web-server", "critical"),
    ];
    expect(await notices()).toEqual(first);

    // The next nights: the same list, nothing new to tell.
    expect(await look(LIST)).toMatchObject({ result: "looked", told: [] });
    expect(await look(LIST)).toMatchObject({ result: "looked", told: [] });
    expect(await deliver()).toEqual([]);
    expect(await notices()).toEqual(first);

    // A new version of the product has another version of the library, with the
    // same advisory: told of already. And a new advisory: told of.
    const next = libraries([{ name: "parser", version: "2.1.0", places: ["server"] }]);
    next.libraries = next.libraries.filter((l) => l.name !== "parser" || l.version === "2.1.0");
    const more = [...LIST, testAdvisory("GHSA-new", "image-tool", open)];
    expect(await look(more, next)).toMatchObject({ result: "looked", told: ["GHSA-new"] });
    expect(await deliver()).toEqual(["GHSA-new"]);
    expect(await notices()).toEqual([told("image-tool", "high"), ...first]);
    expect((await kept()).filter((r) => r.advisory === "GHSA-matters")).toMatchObject([
      { version: "2.1.0", told: true },
    ]);
  });

  it("tells when a judgement's day comes, and when what was harmless turns serious", async () => {
    const judged = libraries();
    judged.exceptions = [
      { id: "GHSA-judged", reason: "Only our own templates.", until: day(30) },
      { id: "GHSA-lapsed", reason: "Looked at.", until: day(1) },
    ];
    expect(await look(LIST, judged)).toMatchObject({
      told: MATTER.filter((a) => a !== "GHSA-lapsed"),
    });
    // The day after: the judgement no longer holds.
    await admin("UPDATE ops.vulnerabilities SET judged_until = judged_until - 1");
    expect(await look(LIST)).toMatchObject({ told: ["GHSA-lapsed"] });
    // The advisory is rewritten as serious.
    const worse = LIST.map((file) =>
      file.name === "GHSA-moderate.json" ? testAdvisory("GHSA-moderate", "image-tool", open) : file,
    );
    expect(await look(worse)).toMatchObject({ told: ["GHSA-moderate"] });
    expect(await look(worse)).toMatchObject({ told: [] });
  });

  it("takes away what the version that runs no longer has", async () => {
    await look(LIST);
    const fixed = libraries();
    fixed.libraries = fixed.libraries.map((l) =>
      l.name === "parser" ? { ...l, version: "3.0.0" } : l,
    );
    fixed.libraries = fixed.libraries.filter((l) => l.name !== "web-server");
    expect(await look(LIST, fixed)).toMatchObject({ result: "looked", found: 6, told: [] });
    expect((await kept()).map((r) => r.advisory)).toEqual([
      "GHSA-judged",
      "GHSA-lapsed",
      "GHSA-no-word",
      "GHSA-moderate",
      "GHSA-app",
      "MAL-2026-1",
    ]);
    // An advisory taken back is gone the same way.
    const withdrawn = LIST.map((file) =>
      file.name === "GHSA-app.json"
        ? testAdvisory("GHSA-app", "app-widget", open, { withdrawn: "2027-01-01T00:00:00Z" })
        : file,
    );
    await look(withdrawn, fixed);
    expect((await kept()).map((r) => r.advisory)).not.toContain("GHSA-app");
    // Nothing left: nothing kept.
    expect(await look([testAdvisory("GHSA-else", "somebody-elses", open)])).toMatchObject({
      found: 0,
    });
    expect(await kept()).toEqual([]);
  });

  it.each<[string, VulnerabilityListSource, string]>([
    ["cut off", (consume) => consume(inPieces(testZip(LIST).subarray(0, 2000))), "cut_off"],
    [
      "cut off in the table of contents, after every file",
      (consume) => {
        const archive = testZip(LIST);
        return consume(inPieces(archive.subarray(0, archive.length - 40)));
      },
      "cut_off",
    ],
    [
      "one file too large",
      (consume) =>
        consume(inPieces(testZip([...LIST, { name: "big.json", data: Buffer.alloc(20_000_000) }]))),
      "too_large",
    ],
    ["not an archive", (consume) => consume(inPieces(Buffer.from("<html>no</html>"))), "format"],
    ["empty", (consume) => consume(inPieces(testZip([]))), "format"],
    [
      "a file that is not an advisory",
      (consume) => consume(inPieces(testZip([...LIST, { name: "x.json", data: '{"name":"x"}' }]))),
      "format",
    ],
    ["too large", () => Promise.reject(new SafeFetchError("too_large", "x")), "too_large"],
    ["too slow", () => Promise.reject(new SafeFetchError("timeout", "x")), "timeout"],
    ["no answer", () => Promise.reject(new SafeFetchError("network", "x")), "fetch"],
    [
      "a refused address",
      () => Promise.reject(new SafeFetchError("private_address", "x")),
      "fetch",
    ],
  ])("a list that is %s changes nothing that was known", async (_, source, failure) => {
    await look(LIST);
    await deliver();
    await admin(
      "UPDATE ops.vulnerability_look SET looked_at = now() - interval '1 day', succeeded_at = now() - interval '1 day'",
    );
    const before = await kept();
    expect(before).toHaveLength(9);
    // The version that runs has nothing left; only a look that gets through may say so.
    const nothing = {
      ...libraries(),
      libraries: [{ name: "x", version: "1.0.0", places: ["server" as const] }],
    };
    expect(
      await lookAtVulnerabilities(t.db, { on: true, libraries: () => nothing, source }),
    ).toEqual({ result: "failed", failure });
    expect(await kept()).toEqual(before);
    expect(await deliver()).toEqual([]);
    expect(await lookRow()).toEqual({
      looked: true,
      // When it last worked stays, with what it read then.
      succeeded: false,
      failure,
      advisories: 10,
      libraries: 9,
    });
    // The next look that gets through clears it.
    await look(LIST);
    expect(await lookRow()).toMatchObject({ succeeded: true, failure: null });
  });

  it("a first look that fails says so and knows nothing", async () => {
    const source: VulnerabilityListSource = () => Promise.reject(new SafeFetchError("dns", "x"));
    expect(await lookAtVulnerabilities(t.db, { on: true, libraries, source })).toEqual({
      result: "failed",
      failure: "fetch",
    });
    expect(
      await admin("SELECT succeeded_at, failure, advisories FROM ops.vulnerability_look"),
    ).toEqual([{ succeeded_at: null, failure: "fetch", advisories: null }]);
    expect(await kept()).toEqual([]);
  });

  it("an error that is not the list's is the job's own failure", async () => {
    const source: VulnerabilityListSource = () => Promise.reject(new Error("something else"));
    await expect(lookAtVulnerabilities(t.db, { on: true, libraries, source })).rejects.toThrow(
      "something else",
    );
    expect(await lookRow()).toBeUndefined();
  });

  it("does nothing when turned off, or where no image says what runs", async () => {
    let asked = 0;
    const source: VulnerabilityListSource = () => {
      asked += 1;
      return Promise.reject(new Error("asked"));
    };
    expect(await lookAtVulnerabilities(t.db, { on: false, libraries, source })).toEqual({
      result: "off",
    });
    expect(await lookAtVulnerabilities(t.db, { on: () => false, libraries, source })).toEqual({
      result: "off",
    });
    expect(await lookAtVulnerabilities(t.db, { on: true, libraries: () => null, source })).toEqual({
      result: "no_list",
    });
    expect(asked).toBe(0);
    expect(await lookRow()).toBeUndefined();
    // The job itself: logs what it did, with no names of anybody.
    const logged: unknown[] = [];
    const helpers = {
      logger: { info: (...a: unknown[]) => logged.push(a) },
    } as unknown as JobHelpers;
    await vulnerabilitiesTask(t.db, { on: true, libraries, source: from(testZip(LIST)) })(
      {},
      helpers,
    );
    expect(logged).toEqual([
      [
        "looked for known vulnerabilities",
        { result: "looked", advisories: 10, found: 9, told: MATTER, seconds: 0 },
      ],
    ]);
  });

  it("only the worker writes, and only those with `maintenance` read", async () => {
    await look(LIST);
    const read = (personId: string) =>
      t.db.withActor({ personId, actorKind: "operator" }, async (tx) => {
        const { rows } = await tx.execute<{ n: number }>(
          sql`SELECT count(*)::int AS n FROM ops.vulnerabilities`,
        );
        return rows[0]!.n;
      });
    expect(await read(operator)).toBe(9);
    expect(await read(other)).toBe(0);
    // Row-level security: an operator's own transaction changes nothing.
    await t.db.withActor({ personId: operator, actorKind: "operator" }, (tx) =>
      tx.execute(sql`DELETE FROM ops.vulnerabilities`),
    );
    expect(await read(operator)).toBe(9);
  });
});
