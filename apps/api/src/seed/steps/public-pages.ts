// SPDX-License-Identifier: AGPL-3.0-only
// Public club pages (P3.11, ADR 0077; docs/seed-data.md):
// - Both clubs name players without a decided assessment (P3.31), with the
//   reason; SVK's page itself is assessed (the privacy-cases step).
// - SVK's page is on, in the bold theme and blue and yellow, and its teams may
//   show their squads. F2017 shows its squad: Elsa and Maja have a guardian's
//   yes, Alva has none and is not there. Herr senior shows leaders, squad and
//   coming matches; Johan is named among them. The club's contacts name Anna.
// - IKN's page is on with squads of adults only, so P2012 shows its results
//   and training times and never its players. Oskar said yes to his name; no
//   guardian has yet.
// - Posts (part B), written as the worker leaves them (the seed runs none):
//   Erik's match report of F2017 with a picture names Elsa and Maja, and calls
//   Alva "en spelare"; Anna's news; Johan's post in Herr senior waits for
//   somebody who may publish. In IKN Oskar's post waits for Ahmed, with a
//   picture he is in and has no guardian's yes for; a visitor has reported the
//   picture of Ahmed's report, which is hidden until somebody has looked. The
//   pictures are drawn (docs/demodata/pictures/), nobody is in them, and they
//   are only there when the seed has object storage.
// - The clubs' looks (P3.32, ADR 0092): SVK is blue and yellow with a drawn
//   logo (docs/demodata/pictures/, only with object storage) and waves behind a
//   bold header, IKN green and FIL wine red with a classic one. The choir, the scouts and the others have chosen nothing and
//   have the variant of what they do.
// - Inside the club (P3.29, ADR 0094): Erik's report from a trip with two
//   pictures is for everyone under SVK's "Ungdom", Johan's post in Herr senior
//   for the team only, and F2017 has a packing list on its files tab. The
//   match report above is the one that everybody reads.
// - FIL has chosen its look and not turned the page on: only the preview.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { sql, type TenantContext } from "@laganda/db";
import type { ObjectStorage } from "@laganda/server-kit/object-storage";
import {
  type ConsentPurpose,
  mentionToken,
  type PostReach,
  PUBLIC_LOGO_SIZES,
  PUBLIC_POST_PICTURE_SIZES,
  publicPictureKey,
  type PublicPostKind,
} from "@laganda/shared";

import { demoDataDir } from "../demodata.ts";
import type { DemoStep, SeedEnvironment } from "../environment.ts";
import { demoFile } from "./documents.ts";
import { DEMO_MATCH_IDS } from "./matches.ts";

const HOUR = 3_600_000;

/** Fixed IDs the request budgets, the load test and the e2e tests find. */
export const DEMO_POST_IDS = {
  report: "0199a000-0000-7000-8011-000000000001",
  news: "0199a000-0000-7000-8011-000000000002",
  waitingSenior: "0199a000-0000-7000-8011-000000000003",
  waitingTeen: "0199a000-0000-7000-8011-000000000004",
  reported: "0199a000-0000-7000-8011-000000000005",
  trip: "0199a000-0000-7000-8011-000000000006",
  teamOnly: "0199a000-0000-7000-8011-000000000007",
  goneOn: "0199a000-0000-7000-8011-000000000008",
} as const;
export const DEMO_POST_PICTURE_IDS = {
  report: "0199a000-0000-7000-8011-000000000011",
  held: "0199a000-0000-7000-8011-000000000012",
  reported: "0199a000-0000-7000-8011-000000000013",
  trip: "0199a000-0000-7000-8011-000000000014",
  tripToo: "0199a000-0000-7000-8011-000000000015",
} as const;

const DEMO_LOGO_ID = "0199a000-0000-7000-8011-000000000021";

interface DemoPicture {
  id: string;
  drawing: "volleyball" | "football";
  alt: string;
  /** Who is in it (the demo's drawings show nobody). */
  person?: string;
  state: "shown" | "consent_missing" | "reported";
}

interface DemoPost {
  id: string;
  club: "svk" | "ikn";
  /** Null: the club's news. */
  group: string | null;
  author: string;
  kind: PublicPostKind;
  /** Who reads it; left out: everyone. */
  reach?: PostReach;
  /** Published for `reach` first, and put on the public page later. */
  goneOn?: true;
  title: string;
  body: string;
  /** The club's news have their title in the address, a team's posts the team and the day. */
  slug?: string;
  activityId?: string;
  /** Hours since it was published, or why it waits (sent in three hours ago). */
  state: { publishedHoursAgo: number } | { waiting: "minor_author" | "needs_approval" };
  pictures?: DemoPicture[];
}

/** SVK's logo, as the worker leaves it. */
async function logo(env: SeedEnvironment, anna: TenantContext, storage: ObjectStorage) {
  await env.db.withTenant(anna, async (tx) => {
    await tx.execute(sql`
      INSERT INTO public.public_pictures (id, club_id, purpose, content_type, size, status,
        width, height, uploaded_by_person_id)
      VALUES (${DEMO_LOGO_ID}::uuid, ${anna.clubId}::uuid, 'logo', 'image/webp', 19126, 'ready',
        512, 512, ${anna.personId}::uuid)`);
    await tx.execute(sql`
      UPDATE public.club_looks SET logo_picture_id = ${DEMO_LOGO_ID}::uuid
      WHERE club_id = ${anna.clubId}::uuid`);
  });
  for (const px of PUBLIC_LOGO_SIZES) {
    const data = readFileSync(join(demoDataDir(), "pictures", `logo-strandviken-${px}.webp`));
    await storage.putObject(publicPictureKey(DEMO_LOGO_ID, px), data, "image/webp");
  }
}

export const publicPagesDemoStep: DemoStep = {
  name: "public-pages",
  async run(env, _data, core) {
    const id = (key: string) => {
      const found = core.ids.get(key);
      if (!found) throw new Error(`public pages seed: unknown key ${key}`);
      return found;
    };
    const as = (persona: string, club: string): TenantContext => ({
      actorKind: "person",
      personId: id(persona),
      clubId: id(club),
      requestId: "seed:public-pages",
    });
    const s = env.services;
    const give = (
      club: string,
      giver: string,
      person: string,
      purpose: ConsentPurpose,
      caller: "self" | "guardian",
    ) =>
      s.consents.give(as(giver, club), caller, id(person), purpose, { textVersion: "default:1" });

    await give("svk", "anna", "elsa", "name_publication", "guardian");
    await give("svk", "erik", "maja", "name_publication", "guardian");
    await give("svk", "johan", "johan", "name_publication", "self");
    await give("svk", "johan", "johan", "contact_publication", "self");
    await give("svk", "anna", "anna", "contact_publication", "self");
    await give("ikn", "oskar", "oskar", "name_publication", "self");
    await give("ikn", "ahmed", "ahmed", "contact_publication", "self");

    const role = async (context: TenantContext, key: string) =>
      (await s.clubRoles.rolesOfClub(context)).find((r) => r.templateKey === key)!.id;

    const anna = as("anna", "svk");
    await s.publicSite.update(anna, {
      theme: "bold",
      primaryColour: "#0b4f9c",
      accentColour: "#ffd200",
      about:
        "Vi är volleybollföreningen vid havet. Hos oss spelar barn från sju år, och vuxna som vill fortsätta eller börja om.\n\nKom och prova: de första tre gångerna är gratis.",
      blocks: [
        { key: "about", shown: true },
        { key: "news", shown: true },
        { key: "open_places", shown: true },
        { key: "groups", shown: true },
        { key: "events", shown: true },
        { key: "documents", shown: true },
        { key: "contacts", shown: true },
      ],
      groupItems: [
        "leaders",
        "squad",
        "results",
        "match_reports",
        "blog",
        "upcoming",
        "training_times",
      ],
      squads: "all",
      // The assessment waits for the contact's advice (the privacy-cases step).
      withoutAssessment: { reason: "Familjerna har frågat efter det sedan säsongen började." },
    });
    // Waves behind the header, on the members' pages and in the app too.
    await s.clubLooks.update(anna, { headerPattern: "waves" });
    if (env.storage) await logo(env, anna, env.storage);
    await s.publicSite.createContact(anna, {
      roleId: await role(anna, "chair"),
      email: "ordforande@strandviken.example",
      position: 1,
    });
    await s.publicSite.createContact(anna, {
      label: "Kansli",
      email: "kansli@strandviken.example",
      phone: "0123-456 78",
      position: 2,
    });
    const counts = { counts: false };
    await s.publicSite.updateGroupPage(
      as("erik", "svk"),
      id("svk-f2017"),
      {
        items: ["squad", "match_reports", "blog", "upcoming"],
        introduction: "Vi tränar två gånger i veckan och har roligt tillsammans.",
      },
      counts,
    );
    await s.publicSite.updateGroupPage(
      anna,
      id("svk-herr"),
      {
        items: [
          "leaders",
          "squad",
          "results",
          "match_reports",
          "blog",
          "upcoming",
          "training_times",
        ],
        memberPosts: true,
      },
      counts,
    );
    await s.publicSite.turn(anna, true);

    const karin = as("karin", "ikn");
    await s.publicSite.update(karin, {
      theme: "clear",
      primaryColour: "#1b7f3b",
      about: "Fotboll och innebandy i Norrbacka, för alla åldrar.",
      blocks: ["about", "news", "open_places", "groups", "events", "documents", "contacts"].map(
        (key) => ({ key: key as "news", shown: true }),
      ),
      groupItems: [
        "leaders",
        "squad",
        "results",
        "match_reports",
        "blog",
        "upcoming",
        "training_times",
      ],
      squads: "adults",
      withoutAssessment: { reason: "Styrelsen skriver bedömningen till nästa möte." },
    });
    await s.publicSite.createContact(karin, {
      roleId: await role(karin, "club_manager"),
      email: "info@norrbacka.example",
    });
    await s.publicSite.updateGroupPage(
      as("ahmed", "ikn"),
      id("ikn-p2012"),
      {
        shows: "times",
        items: ["leaders", "results", "match_reports", "blog", "upcoming", "training_times"],
        memberPosts: true,
      },
      counts,
    );
    await s.publicSite.turn(karin, true, {
      withoutAssessment: { reason: "Styrelsen skriver bedömningen till nästa möte." },
    });
    // That they went on without one is history, not news (P3.31).
    await env.db.withSystem("seed:public-pages", {}, (tx) =>
      tx.execute(sql`
        INSERT INTO outbox.deliveries (event_id, handler)
        SELECT e.id, 'notifications' FROM outbox.events e
        WHERE e.status <> 'done' AND e.type = 'privacy_assessment.decided'
        ON CONFLICT DO NOTHING`),
    );

    await s.publicSite.update(as("lars", "fil"), {
      theme: "classic",
      primaryColour: "#8c1d40",
      about: "Håndball for hele bygda.",
    });

    const now = env.clock.now.getTime();
    const at = (hoursAgo: number) => new Date(now - hoursAgo * HOUR).toISOString();
    const post = async (p: DemoPost) => {
      const context = as(p.author, p.club);
      const writer = { inClub: false, inGroup: false, inSection: () => false, keepsScore: false };
      const reach = p.reach ?? "public";
      const text = { title: p.title, body: p.body, reach };
      if (p.group === null) {
        await s.publicPosts.putClubPost(context, p.id, text, { ...writer, inClub: true });
      } else {
        await s.publicPosts.putGroupPost(
          context,
          id(p.group),
          p.id,
          {
            ...text,
            kind: p.kind === "blog" ? "blog" : "match_report",
            activityId: p.activityId ?? null,
          },
          { ...writer, inGroup: "publishedHoursAgo" in p.state },
        );
      }
      // From here on as the worker's check and its pictures leave it.
      const { state, pictures = [] } = p;
      await env.db.withTenant({ ...context, postDesk: true }, async (tx) => {
        if ("waiting" in state) {
          await tx.execute(sql`
            UPDATE public.public_posts SET status = 'waiting', waiting_reason = ${state.waiting},
              submitted_at = ${at(3)}::timestamptz WHERE id = ${p.id}::uuid`);
        } else {
          const when = at(state.publishedHoursAgo);
          await tx.execute(sql`
            UPDATE public.public_posts SET status = 'published', published_at = ${when}::timestamptz,
              submitted_at = ${when}::timestamptz, submitted_as = ${p.group ? "group" : "club"},
              slug = CASE WHEN reach = 'public' THEN coalesce(${p.slug ?? null}, (SELECT g.slug FROM public.group_public_settings g
                WHERE g.group_id = public_posts.group_id) || '-' || ${when.slice(0, 10)}::text) END
            WHERE id = ${p.id}::uuid`);
          if (p.goneOn) {
            await tx.execute(sql`
              UPDATE public.public_posts SET reach = 'public', slug = ${p.slug ?? null}, section_group_id = NULL
              WHERE id = ${p.id}::uuid`);
          }
        }
        if (!env.storage) return;
        for (const [position, picture] of pictures.entries()) {
          const shown = picture.state === "shown";
          await tx.execute(sql`
          INSERT INTO public.public_pictures (id, club_id, purpose, post_id, content_type, size,
            status, width, height, visibility, held_reason, held_at, recognisable, alt,
            uploaded_by_person_id, stored_bytes, position)
          VALUES (${picture.id}::uuid, ${id(p.club)}::uuid, 'post', ${p.id}::uuid, 'image/webp', 20000,
            'ready', 1600, 900, ${shown ? "shown" : picture.state === "reported" ? "hidden" : "held"},
            ${picture.state === "consent_missing" ? "consent_missing" : null},
            ${shown ? null : at(1)}::timestamptz, ${picture.person ? "picked" : "nobody"},
            ${picture.alt}, ${id(p.author)}::uuid, 30000, ${position})`);
          if (picture.person) {
            await tx.execute(sql`
            INSERT INTO public.public_picture_people (club_id, picture_id, person_id)
            VALUES (${id(p.club)}::uuid, ${picture.id}::uuid, ${id(picture.person)}::uuid)`);
          }
          if (picture.state === "reported") {
            await tx.execute(sql`
            INSERT INTO public.public_reports (club_id, post_id, picture_id, reason, message, hid)
            VALUES (${id(p.club)}::uuid, ${p.id}::uuid, ${picture.id}::uuid, 'other',
              'Är det här verkligen vår plan?', true)`);
          }
        }
      });
      if (!env.storage) return;
      for (const picture of pictures) {
        for (const px of PUBLIC_POST_PICTURE_SIZES) {
          await env.storage.putObject(
            publicPictureKey(picture.id, px),
            readFileSync(join(demoDataDir(), "pictures", `post-${picture.drawing}-${px}.webp`)),
            "image/webp",
          );
        }
      }
    };
    await post({
      id: DEMO_POST_IDS.report,
      club: "svk",
      group: "svk-f2017",
      author: "erik",
      kind: "match_report",
      title: "Tajt match mot Kustens VK",
      body: `Vi spelade två jämna set hemma i sporthallen. ${mentionToken(id("elsa"))} servade modigt, ${mentionToken(id("maja"))} räddade boll efter boll och ${mentionToken(id("alva"))} gjorde sin första smash.\n\n**Tack till alla** som hejade och till dem som stod i kiosken!`,
      activityId: DEMO_MATCH_IDS.volleyballPlayed,
      state: { publishedHoursAgo: 90 },
      pictures: [
        {
          id: DEMO_POST_PICTURE_IDS.report,
          drawing: "volleyball",
          alt: "En gul boll precis ovanför nätet i sporthallen",
          state: "shown",
        },
      ],
    });
    await post({
      id: DEMO_POST_IDS.news,
      club: "svk",
      group: null,
      author: "anna",
      kind: "news",
      title: "Prova på volleyboll i höst",
      slug: "prova-pa-volleyboll-i-host",
      body: "Alla mellan sju och tolv år är välkomna att prova. De första tre gångerna är gratis.\n\n- Ta med inneskor och vattenflaska\n- Bollar finns på plats",
      state: { publishedHoursAgo: 30 },
    });
    await post({
      id: DEMO_POST_IDS.waitingSenior,
      club: "svk",
      group: "svk-herr",
      author: "johan",
      kind: "blog",
      title: "Så laddar vi för säsongen",
      body: "Försäsongen är hårdast i benen och roligast i laget. Här är tre saker vi har lärt oss.",
      state: { waiting: "needs_approval" },
    });
    await post({
      id: DEMO_POST_IDS.reported,
      club: "ikn",
      group: "ikn-p2012",
      author: "ahmed",
      kind: "match_report",
      title: "Rättvist mot Åbro BK",
      body: "En match som levde till slutet. Killarna kämpade och hjälptes åt hela vägen.",
      activityId: DEMO_MATCH_IDS.lastWeek,
      state: { publishedHoursAgo: 8 * 24 },
      pictures: [
        {
          id: DEMO_POST_PICTURE_IDS.reported,
          drawing: "football",
          alt: "Ett mål på en grön plan i solsken",
          state: "reported",
        },
      ],
    });
    await post({
      id: DEMO_POST_IDS.waitingTeen,
      club: "ikn",
      group: "ikn-p2012",
      author: "oskar",
      kind: "blog",
      title: "Min första träning som målvakt",
      body: "Jag trodde att det skulle vara lugnt. Det var det inte!",
      state: { waiting: "minor_author" },
      pictures: [
        {
          id: DEMO_POST_PICTURE_IDS.held,
          drawing: "football",
          alt: "Målet sett från straffpunkten",
          person: "oskar",
          state: "consent_missing",
        },
      ],
    });

    // Inside the club (P3.29).
    await post({
      id: DEMO_POST_IDS.trip,
      club: "svk",
      group: "svk-f2017",
      author: "erik",
      kind: "blog",
      reach: "section",
      title: "Två dagar på läger",
      body: "Vi bodde i en skola, spelade på fyra planer och åt pannkakor till middag båda dagarna.\n\nNästa gång hoppas vi att fler lag från ungdom följer med. Det finns plats för **alla**.",
      state: { publishedHoursAgo: 50 },
      pictures: [
        {
          id: DEMO_POST_PICTURE_IDS.trip,
          drawing: "volleyball",
          alt: "Bollen över nätet på lägrets första dag",
          state: "shown",
        },
        {
          id: DEMO_POST_PICTURE_IDS.tripToo,
          drawing: "football",
          alt: "Planen utanför skolan där vi bodde",
          state: "shown",
        },
      ],
    });
    await post({
      id: DEMO_POST_IDS.teamOnly,
      club: "svk",
      group: "svk-herr",
      author: "johan",
      kind: "blog",
      reach: "group",
      title: "Vem har min blå tröja?",
      body: "Den låg i omklädningsrummet i tisdags. Den som har den kan ta med den på torsdag.",
      state: { publishedHoursAgo: 20 },
    });
    // Written for the section, and later for everyone.
    await post({
      id: DEMO_POST_IDS.goneOn,
      club: "svk",
      group: "svk-f2017",
      author: "erik",
      kind: "blog",
      reach: "section",
      goneOn: true,
      slug: "f2017-stadade-stranden",
      title: "Vi städade stranden",
      body: "Fjorton säckar skräp på två timmar, och korv till alla efteråt. Pengarna går till lägret.\n\nVill din grupp hjälpa till nästa gång? Hör av dig till oss.",
      state: { publishedHoursAgo: 140 },
    });
    const erik = as("erik", "svk");
    const files = await s.documents.createFolder(
      erik,
      { groupId: id("svk-f2017") },
      { name: "Filer" },
    );
    await demoFile(env, erik, files, id("svk-f2017"), "Packlista till lägret.pdf", [
      "Packlista - sovsack, inneskor, vattenflaska",
    ]);
  },
};
