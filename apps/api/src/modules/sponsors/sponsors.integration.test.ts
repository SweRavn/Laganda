// SPDX-License-Identifier: AGPL-3.0-only
// Sponsors (P3.12) through the API: the register and its agreements, who
// reads and changes them, what is to be invoiced, and above all what is
// shown, where, until when and to whom: never to a child, never advertising
// for alcohol, gambling, tobacco or loans on the public pages or where
// children are members, and nothing without the feature.

import {
  addDays,
  localDate,
  type PublicSite,
  type PublicSponsorList,
  type ShownSponsors,
  type Sponsor,
  type SponsorAgreement,
  type SponsorInstalmentPage,
  type SponsorPage,
  type StartSponsorLogoUploadInput,
  uuidv7,
} from "@laganda/shared";
import { beforeAll, describe, expect, it } from "vitest";

import { subscribeToFeatures } from "../../testing/billing.ts";
import {
  actor,
  buildClub,
  buildPerson,
  type BuiltClub,
  type BuiltPerson,
} from "../../testing/builders.ts";
import { detailOf, type Method, useConcurrencyTest } from "../../testing/concurrency.ts";
import { auditActionsOf } from "../../testing/core.ts";
import { devToken } from "../../testing/oidc.ts";

const h = useConcurrencyTest({
  // Links are signed without asking the storage.
  S3_ENDPOINT: "http://127.0.0.1:9",
  S3_REGION: "garage",
  S3_ACCESS_KEY_ID: "test",
  S3_SECRET_ACCESS_KEY: "test",
});

const today = localDate(new Date(), "Europe/Stockholm");
const day = (offset: number) => addDays(today, offset);

let club: BuiltClub;
let other: BuiltClub;
/** A team of children, a team of adults and the section above them both. */
let kids: string;
let adults: string;
let section: string;
let parent: BuiltPerson;
let child: { id: string };
let teenager: BuiltPerson;
let ageless: BuiltPerson;
let coach: BuiltPerson;
let treasurer: BuiltPerson;

const api = (personId: string, method: Method, url: string, body?: unknown) =>
  h.api(personId, method, url, { mfa: true, ...(body === undefined ? {} : { body }) });
const url = (path: string, of = club) => `/clubs/${of.id}/${path}`;
async function ok<T>(personId: string, method: Method, path: string, body?: unknown): Promise<T> {
  const res = await api(personId, method, path, body);
  expect(res.statusCode, res.body).toBeLessThan(300);
  return (res.body === "" ? null : res.json()) as T;
}
const addSponsor = (body: object) =>
  ok<Sponsor>(club.manager.id, "POST", url("sponsors"), { name: "Bolaget", ...body });
const running = { startsOn: day(-10), endsOn: day(10), status: "active", inKind: "Varor" };
const agree = (sponsorId: string, body: object) =>
  ok<SponsorAgreement>(club.manager.id, "POST", url("sponsor-agreements"), {
    sponsorId,
    level: "partner",
    ...running,
    ...body,
  });
const patchAgreement = (id: string, body: object) =>
  api(club.manager.id, "PATCH", url(`sponsor-agreements/${id}`), body);

async function shown(
  personId: string,
  groupId: string | null = null,
  onBehalfOf?: string,
): Promise<string[]> {
  const res = await h.app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method: "GET",
      url: `/api/v1${url("sponsors/shown")}${groupId ? `?groupId=${groupId}` : ""}`,
      headers: {
        authorization: `Bearer ${await devToken(personId)}`,
        ...(onBehalfOf ? { "x-on-behalf-of": onBehalfOf } : {}),
      },
    });
  expect(res.statusCode, res.body).toBe(200);
  return res.json<ShownSponsors>().items.map((i) => i.name);
}
const admin = (text: string, values: unknown[] = []) => h.t.query("admin", text, values);
/** The public pages keep an answer for a while; the test asks the database. */
async function publicNames(): Promise<string[]> {
  const res = await h.app.app
    .getHttpAdapter()
    .getInstance()
    .inject({ method: "GET", url: `/api/v1/public/clubs/${club.slug}/sponsors` });
  expect(res.statusCode, res.body).toBe(200);
  return res.json<PublicSponsorList>().items.map((i) => i.name);
}

beforeAll(async () => {
  const { s } = h;
  club = await buildClub(s);
  other = await buildClub(s);
  await subscribeToFeatures(h.t, [club.id, other.id], ["sponsors", "public_pages"]);
  section = (await s.groups.createGroup(club.ctx, { name: "Fotboll", kind: "section" })).id;
  const team = async (name: string) =>
    (await s.groups.createGroup(club.ctx, { name, kind: "team", parentGroupId: section })).id;
  kids = await team("F2017");
  adults = await team("Herr senior");
  parent = await buildPerson(s, { birthDate: "1985-01-01" });
  child = (
    await s.guardianships.addChild(actor(parent.id), {
      givenName: "Oskar",
      familyName: parent.familyName,
      birthDate: addDays(today, -14 * 365),
    })
  ).child;
  teenager = await buildPerson(s, { birthDate: addDays(today, -17 * 365) });
  ageless = await buildPerson(s);
  await admin("UPDATE people SET birth_date = NULL WHERE id = $1", [ageless.id]);
  coach = await buildPerson(s, { birthDate: "1990-01-01" });
  treasurer = await buildPerson(s);
  for (const p of [parent, child, teenager, ageless, coach, treasurer]) {
    await s.memberships.addMember(club.ctx, p.id);
  }
  await s.memberships.addToGroup(club.ctx, kids, child.id);
  await s.memberships.addToGroup(club.ctx, kids, coach.id, "head_coach");
  await s.memberships.addToGroup(club.ctx, adults, parent.id);
  await s.roles.assignRole(club.ctx, treasurer.id, "treasurer");
  await ok(club.manager.id, "POST", url("public-site/on"), {
    withoutAssessment: { reason: "Test" },
  });
});

describe("the register", () => {
  it("adds, changes and archives a sponsor, with an audit event each", async () => {
    const sponsor = await addSponsor({
      name: "Strandvikens Bygg",
      business: "building",
      website: "https://bygg.example.test/",
      note: "Ring på fredagar",
    });
    expect(sponsor).toMatchObject({ kind: "company", archived: false, agreements: [], logo: null });
    const changed = await ok<Sponsor>(club.manager.id, "PATCH", url(`sponsors/${sponsor.id}`), {
      note: null,
      archived: true,
    });
    expect(changed).toMatchObject({ note: null, archived: true });
    const names = async (query = "") =>
      (await ok<SponsorPage>(treasurer.id, "GET", url(`sponsors${query}`))).items.map(
        (i) => i.name,
      );
    expect(await names()).not.toContain("Strandvikens Bygg");
    expect(await names("?archived=true")).toContain("Strandvikens Bygg");
    await ok(club.manager.id, "PATCH", url(`sponsors/${sponsor.id}`), { archived: false });
    expect(await auditActionsOf(h.t, sponsor.id)).toEqual([
      "sponsor.created",
      "sponsor.changed",
      "sponsor.archived",
      "sponsor.restored",
    ]);
  });

  it("takes only https addresses", async () => {
    for (const website of [
      "http://bygg.example.test",
      "javascript:alert(1)",
      "bygg.example.test",
    ]) {
      const res = await api(club.manager.id, "POST", url("sponsors"), { name: "X", website });
      expect(res.statusCode, website).toBe(400);
    }
  });

  it("pages by name, each once", async () => {
    for (const name of ["Åkeriet", "bageriet", "Cykelhandeln"]) await addSponsor({ name });
    const all = (await ok<SponsorPage>(treasurer.id, "GET", url("sponsors?limit=100"))).items;
    const paged: string[] = [];
    let cursor: string | null = null;
    do {
      const page: SponsorPage = await ok(
        treasurer.id,
        "GET",
        url(`sponsors?limit=2${cursor ? `&cursor=${cursor}` : ""}`),
      );
      paged.push(...page.items.map((i) => i.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(paged).toEqual(all.map((i) => i.id));
  });

  it("is closed to a coach, a member and another club, and to those who only read for changes", async () => {
    const sponsor = await addSponsor({ name: "Hemliga AB" });
    for (const who of [coach, parent, teenager]) {
      for (const path of ["sponsors", `sponsors/${sponsor.id}`, "sponsor-instalments"]) {
        expect((await api(who.id, "GET", url(path))).statusCode, path).toBe(403);
      }
    }
    expect((await api(treasurer.id, "POST", url("sponsors"), { name: "X" })).statusCode).toBe(403);
    expect((await api(other.manager.id, "GET", url(`sponsors/${sponsor.id}`))).statusCode).toBe(
      404,
    );
    // Another club's sponsor through one's own club.
    const mine = await api(other.manager.id, "GET", url(`sponsors/${sponsor.id}`, other));
    expect(mine.statusCode).toBe(404);
    const theirs = await api(other.manager.id, "POST", url("sponsor-agreements", other), {
      sponsorId: sponsor.id,
      level: "main",
      ...running,
    });
    expect(theirs.statusCode).toBe(404);
  });

  it("lets the club name its levels", async () => {
    const names = { main: "Guldsponsor", partner: null, supporter: "Vän" };
    await ok(club.manager.id, "PUT", url("sponsor-levels"), names);
    const page = await ok<SponsorPage>(treasurer.id, "GET", url("sponsors"));
    expect(page.levelNames).toEqual(names);
  });
});

describe("agreements", () => {
  it("refuses what cannot be", async () => {
    const { id } = await addSponsor({ name: "Regel AB" });
    const refused = async (body: object, code: string) => {
      const res = await api(club.manager.id, "POST", url("sponsor-agreements"), {
        sponsorId: id,
        level: "main",
        ...running,
        ...body,
      });
      expect([res.statusCode >= 400, detailOf(res)], code).toEqual([true, code]);
    };
    await refused({ endsOn: day(-11) }, "sponsor_agreement_dates");
    await refused({ inKind: null }, "sponsor_agreement_empty");
    await refused({ placements: ["app_group"] }, "sponsor_placement_group");
    await refused({ groupId: uuidv7() }, "not_found");
    await refused(
      { amountMinor: 100_00, instalments: [{ dueOn: today, amountMinor: 50_00 }] },
      "sponsor_instalments_sum",
    );
  });

  it("lists what is to be invoiced; what is invoiced can no longer be changed", async () => {
    const { id } = await addSponsor({ name: "Betalarna AB" });
    const agreement = await agree(id, {
      groupId: kids,
      amountMinor: 20_000_00,
      inKind: null,
      instalments: [
        { dueOn: day(-5), amountMinor: 10_000_00 },
        { dueOn: day(5), amountMinor: 10_000_00 },
      ],
    });
    const list = async (query = "") =>
      (
        await ok<SponsorInstalmentPage>(treasurer.id, "GET", url(`sponsor-instalments${query}`))
      ).items.filter((i) => i.agreementId === agreement.id);
    const [due, coming] = await list();
    expect(due).toMatchObject({ state: "due", currency: "SEK", group: { name: "F2017" } });
    expect(coming).toMatchObject({ state: "coming" });
    // The register says what is due now, not what is coming.
    const inRegister = async () =>
      (await ok<SponsorPage>(treasurer.id, "GET", url("sponsors?limit=100"))).items.find(
        (s) => s.id === id,
      )?.toInvoice;
    expect(await inRegister()).toEqual({ amountMinor: 10_000_00, currency: "SEK" });

    // Whoever manages sponsors but not the fees does not decide what is invoiced.
    const instalment = url(`sponsor-instalments/${due!.id}`);
    expect((await api(club.manager.id, "PATCH", instalment, { handled: true })).statusCode).toBe(
      403,
    );
    await ok(treasurer.id, "PATCH", instalment, { handled: true });
    await ok(treasurer.id, "PATCH", instalment, { handled: true });
    expect((await list()).map((i) => i.id)).toEqual([coming!.id]);
    expect(await inRegister()).toBeNull();
    expect(await list("?handled=true")).toMatchObject([{ id: due!.id, state: "handled" }]);

    expect(detailOf(await patchAgreement(agreement.id, { amountMinor: 5_000_00 }))).toBe(
      "sponsor_agreement_invoiced",
    );
    expect(detailOf(await patchAgreement(agreement.id, { groupId: null }))).toBe(
      "sponsor_agreement_invoiced",
    );
    const changed = await patchAgreement(agreement.id, {
      amountMinor: 15_000_00,
      instalments: [{ dueOn: day(7), amountMinor: 5_000_00 }],
    });
    expect(changed.json<SponsorAgreement>().instalments).toMatchObject([
      { id: due!.id, amountMinor: 10_000_00 },
      { dueOn: day(7), amountMinor: 5_000_00, handledOn: null },
    ]);
    expect(await auditActionsOf(h.t, agreement.id)).toEqual([
      "sponsor_agreement.created",
      "sponsor_agreement.instalment_handled",
      "sponsor_agreement.changed",
    ]);
  });
});

describe("what is shown", () => {
  it("shows adults the club's sponsors, and no child, unknown age or whoever acts for a child", async () => {
    const { id } = await addSponsor({ name: "Visas AB", website: "https://visas.example.test" });
    await agree(id, { placements: ["app_club"] });
    expect(await shown(parent.id)).toContain("Visas AB");
    expect(await shown(coach.id)).toContain("Visas AB");
    expect(await shown(teenager.id)).toEqual([]);
    expect(await shown(ageless.id)).toEqual([]);
    expect(await shown(parent.id, null, child.id)).toEqual([]);
    expect(await shown(parent.id, kids, child.id)).toEqual([]);
    // The day they are of age, in the club's time.
    await admin(
      "UPDATE people SET birth_date = ($2::date - interval '18 years')::date WHERE id = $1",
      [teenager.id, today],
    );
    expect(await shown(teenager.id)).toContain("Visas AB");
    await admin("UPDATE people SET birth_date = $2 WHERE id = $1", [
      teenager.id,
      addDays(today, -17 * 365),
    ]);
  });

  it("follows the agreement's days, without a job", async () => {
    const { id } = await addSponsor({ name: "Dagarna AB" });
    const agreement = await agree(id, { placements: ["app_club", "public_page"] });
    const everywhere = async () => [
      (await shown(parent.id)).includes("Dagarna AB"),
      (await publicNames()).includes("Dagarna AB"),
    ];
    expect(await everywhere()).toEqual([true, true]);
    await admin("UPDATE sponsor_agreements SET ends_on = $2 WHERE id = $1", [agreement.id, today]);
    expect(await everywhere()).toEqual([true, true]);
    await admin("UPDATE sponsor_agreements SET ends_on = $2 WHERE id = $1", [
      agreement.id,
      day(-1),
    ]);
    expect(await everywhere()).toEqual([false, false]);
    await admin("UPDATE sponsor_agreements SET starts_on = $2, ends_on = $2 WHERE id = $1", [
      agreement.id,
      day(1),
    ]);
    expect(await everywhere()).toEqual([false, false]);
    await admin("UPDATE sponsor_agreements SET starts_on = $2, ends_on = $2 WHERE id = $1", [
      agreement.id,
      today,
    ]);
    expect(await everywhere()).toEqual([true, true]);
    for (const status of ["draft", "ended"]) {
      expect((await patchAgreement(agreement.id, { status })).statusCode).toBe(200);
      expect(await everywhere(), status).toEqual([false, false]);
    }
    await patchAgreement(agreement.id, { status: "active" });
    await ok(club.manager.id, "PATCH", url(`sponsors/${id}`), { archived: true });
    expect(await everywhere()).toEqual([false, false]);
  });

  it("shows a group's sponsors on the group's page and those below, once, by the highest level", async () => {
    const baker = (await addSponsor({ name: "Bageri Hamnen" })).id;
    await agree(baker, { groupId: kids, placements: ["app_group"] });
    const main = (await addSponsor({ name: "Zetas AB" })).id;
    await agree(main, { groupId: section, placements: ["app_group"], level: "supporter" });
    await agree(main, { groupId: section, placements: ["app_group"], level: "main" });
    expect(await shown(parent.id, kids)).toEqual(["Zetas AB", "Bageri Hamnen"]);
    expect(await shown(parent.id, adults)).toEqual(["Zetas AB"]);
    expect(await shown(parent.id)).not.toContain("Bageri Hamnen");
    const foreign = await h.s.groups.createGroup(other.ctx, { name: "Andra", kind: "team" });
    const res = await api(parent.id, "GET", url(`sponsors/shown?groupId=${foreign.id}`));
    expect(res.statusCode).toBe(404);
  });

  it("answers with name, logo, link and level only", async () => {
    const { id } = await addSponsor({ name: "Fälten AB", note: "Hemlig anteckning" });
    await agree(id, { placements: ["app_club"], amountMinor: 123_00 });
    const { items } = await ok<ShownSponsors>(parent.id, "GET", url("sponsors/shown"));
    expect(Object.keys(items.find((i) => i.name === "Fälten AB")!).sort()).toEqual([
      "darkLogo",
      "level",
      "logo",
      "name",
      "website",
    ]);
  });

  it("shows a private donor only when they agreed", async () => {
    const { id } = await addSponsor({ name: "Privat Givare", kind: "private" });
    await agree(id, { placements: ["app_club", "public_page"] });
    expect([await shown(parent.id), await publicNames()].flat()).not.toContain("Privat Givare");
    await ok(club.manager.id, "PATCH", url(`sponsors/${id}`), { donorAgreed: true });
    expect(await shown(parent.id)).toContain("Privat Givare");
    expect(await publicNames()).toContain("Privat Givare");
  });
});

describe("alcohol, gambling, tobacco and loans", () => {
  it.each(["alcohol", "gambling", "tobacco", "loans"])(
    "%s: never on the public pages or where children are members",
    async (business) => {
      const name = `Spel ${business}`;
      const { id } = await addSponsor({ name, business });
      const refused = async (body: object) =>
        detailOf(
          await api(club.manager.id, "POST", url("sponsor-agreements"), {
            sponsorId: id,
            level: "main",
            ...running,
            ...body,
          }),
        );
      expect(await refused({ placements: ["public_page"] })).toBe("sponsor_business_public");
      for (const groupId of [kids, section]) {
        expect(await refused({ groupId, placements: ["app_group"] })).toBe(
          "sponsor_business_children",
        );
      }
      await agree(id, { placements: ["app_club"] });
      expect(await shown(parent.id)).toContain(name);
      const team = await agree(id, { groupId: adults, placements: ["app_group"] });
      expect(await shown(parent.id, adults)).toContain(name);
      expect(await shown(teenager.id, adults)).toEqual([]);

      // What was written before the line of business, or the team, changed.
      await admin(
        "UPDATE sponsor_agreements SET placements = '{public_page,app_club,app_group}', group_id = $2 WHERE id = $1",
        [team.id, section],
      );
      expect(await publicNames()).not.toContain(name);
      for (const groupId of [kids, section]) {
        expect(await shown(parent.id, groupId)).not.toContain(name);
      }
      // Nor among the adults, for an agreement that is the children's too.
      expect(await shown(parent.id, adults)).not.toContain(name);
    },
  );
});

describe("the public pages", () => {
  const site = async (): Promise<PublicSite> => {
    const res = await h.app.app
      .getHttpAdapter()
      .getInstance()
      .inject({ method: "GET", url: `/api/v1/public/clubs/${club.slug}/site` });
    return res.json<PublicSite>();
  };
  const block = async () => (await site()).blocks.find((b) => b.key === "sponsors");

  it("has the sponsors last, until the club hides the block", async () => {
    const { id } = await addSponsor({ name: "Publika AB" });
    await agree(id, { placements: ["public_page"], groupId: kids });
    expect((await site()).blocks.at(-1)).toMatchObject({
      key: "sponsors",
      sponsors: expect.arrayContaining([
        expect.objectContaining({ name: "Publika AB", level: "partner" }),
      ]) as unknown,
    });
    expect(await shown(parent.id)).not.toContain("Publika AB");
    await ok(club.manager.id, "PATCH", url("public-site"), {
      blocks: [{ key: "sponsors", shown: false }],
    });
    expect(await block()).toBeUndefined();
    expect(await publicNames()).toEqual([]);
    await ok(club.manager.id, "PATCH", url("public-site"), {
      blocks: [{ key: "sponsors", shown: true }],
    });
    expect(await block()).toBeDefined();
  });

  it("gives a visitor the logo of a sponsor that is shown, and no other's", async () => {
    const version = async (pictureId: string) => {
      const { rows } = await h.t.db.withActor({ actorKind: "anonymous" }, (tx) =>
        tx.execute<{ v: number | null }>(
          `SELECT app.public_picture_version('${club.id}', '${pictureId}') AS v`,
        ),
      );
      return rows[0]!.v;
    };
    const logo = async (sponsorId: string) => {
      const id = uuidv7();
      await admin(
        `INSERT INTO public_pictures (id, club_id, purpose, sponsor_id, background, content_type,
           size, status, width, height)
         VALUES ($1, $2, 'sponsor', $3, 'light', 'image/png', 1, 'ready', 512, 200)`,
        [id, club.id, sponsorId],
      );
      return id;
    };
    const seen = (await addSponsor({ name: "Syns AB" })).id;
    await agree(seen, { placements: ["public_page"] });
    const hidden = (await addSponsor({ name: "Syns ej AB" })).id;
    await agree(hidden, { placements: ["app_club"] });
    const logos = [await logo(seen), await logo(hidden)];
    expect(await Promise.all(logos.map(version))).toEqual([1, null]);
    const { items } = await ok<ShownSponsors>(parent.id, "GET", url("sponsors/shown"));
    expect(items.find((i) => i.name === "Syns ej AB")?.logo).toMatchObject({
      id: logos[1],
      width: 512,
      height: 200,
      small: expect.stringContaining("/128.webp") as unknown,
    });
  });
});

describe("files", () => {
  it("starts a logo's upload; when it is uploaded the worker is asked", async () => {
    const { id } = await addSponsor({ name: "Logga AB" });
    const body: StartSponsorLogoUploadInput = {
      background: "dark",
      contentType: "image/png",
      size: 1000,
    };
    const started = await ok<{ pictureId: string }>(
      club.manager.id,
      "POST",
      url(`sponsors/${id}/logo`),
      body,
    );
    const uploads = async () =>
      (await ok<Sponsor>(club.manager.id, "GET", url(`sponsors/${id}`))).logoUploads;
    expect(await uploads()).toEqual({ light: null, dark: "uploading" });
    await ok(club.manager.id, "POST", url(`sponsors/${id}/logo/uploaded`), {
      pictureId: started.pictureId,
    });
    expect(await uploads()).toEqual({ light: null, dark: "processing" });
    const svg = { ...body, contentType: "image/svg+xml" };
    expect((await api(club.manager.id, "POST", url(`sponsors/${id}/logo`), svg)).statusCode).toBe(
      400,
    );
    await ok(club.manager.id, "DELETE", url(`sponsors/${id}/logo?background=dark`));
    expect(await uploads()).toEqual({ light: null, dark: null });
  });

  it("keeps the signed agreement in a folder nobody finds in the archive", async () => {
    const { id } = await addSponsor({ name: "Avtalet AB" });
    const agreement = await agree(id, {});
    const path = url(`sponsor-agreements/${agreement.id}/document`);
    const file = await ok<{ documentId: string; versionId: string }>(
      club.manager.id,
      "POST",
      path,
      { fileName: "avtal.pdf", size: 1000 },
    );
    const folders = await admin("SELECT id, purpose FROM document_folders WHERE club_id = $1", [
      club.id,
    ]);
    expect(folders.rows).toContainEqual(expect.objectContaining({ purpose: "receipts" }));
    expect(
      (await ok<Sponsor>(club.manager.id, "GET", url(`sponsors/${id}`))).agreements[0],
    ).toMatchObject({ document: null });
    // Nobody attaches a file somebody else uploaded, nor to another club's agreement.
    expect((await api(coach.id, "GET", path)).statusCode).toBe(403);
    expect((await api(treasurer.id, "GET", path)).statusCode).toBe(404);
    const versions = await admin("SELECT count(*)::int AS n FROM document_versions WHERE id = $1", [
      file.versionId,
    ]);
    expect(versions.rows).toEqual([{ n: 1 }]);
  });
});

describe("the feature", () => {
  it("shows nothing without it, closes the register, and deletes nothing", async () => {
    // Only a plan can lack it, so with BILLING_ENABLED=false every club has it.
    const billing = process.env.BILLING_ENABLED === "true";
    const plain = await buildClub(h.s);
    await subscribeToFeatures(h.t, [plain.id], ["public_pages"]);
    const id = uuidv7();
    await admin("INSERT INTO sponsors (id, club_id, name) VALUES ($1, $2, 'Kvar AB')", [
      id,
      plain.id,
    ]);
    await admin(
      `INSERT INTO sponsor_agreements (club_id, sponsor_id, level, starts_on, ends_on, currency,
         in_kind, placements, status)
       VALUES ($1, $2, 'main', $3, $4, 'SEK', 'Varor', '{app_club,public_page}', 'active')`,
      [plain.id, id, day(-1), day(1)],
    );
    await ok(plain.manager.id, "POST", url("public-site/on", plain), {
      withoutAssessment: { reason: "Test" },
    });
    const register = await api(plain.manager.id, "GET", url("sponsors", plain));
    expect(register.statusCode).toBe(billing ? 402 : 200);
    const { items } = await ok<ShownSponsors>(
      plain.manager.id,
      "GET",
      url("sponsors/shown", plain),
    );
    expect(items.map((i) => i.name)).toEqual(billing ? [] : ["Kvar AB"]);
    const visit = async (path: string) =>
      (await h.api(null, "GET", `/public/clubs/${plain.slug}/${path}`)).json<
        PublicSponsorList & PublicSite
      >();
    expect((await visit("sponsors")).items).toHaveLength(billing ? 0 : 1);
    expect((await visit("site")).blocks.some((b) => b.key === "sponsors")).toBe(!billing);
    const kept = await admin("SELECT count(*)::int AS n FROM sponsors WHERE id = $1", [id]);
    expect(kept.rows).toEqual([{ n: 1 }]);
  });
});
