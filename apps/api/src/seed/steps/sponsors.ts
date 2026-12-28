// SPDX-License-Identifier: AGPL-3.0-only
// Sponsors (P3.12; docs/seed-data.md). SVK: Strandvikens Bygg is the main
// sponsor with two instalments, one invoiced and one that Sara has to
// invoice; Bageri Hamnen supports F2017 and is on the public page; Lyckosjuan
// Spel is shown to adults on the club's page in the app only; the agreement
// with Kustens Cykel has ended. IKN: Ängssport gives goods. The logos are
// drawn for the demo (docs/demodata/pictures/) and only there when the seed
// has object storage; without one the names are shown.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { sql, type TenantContext } from "@laganda/db";
import {
  addDays,
  type CreateSponsorAgreementInput,
  type CreateSponsorInput,
  PUBLIC_LOGO_SIZES,
  publicPictureKey,
  type SponsorLogoBackground,
} from "@laganda/shared";

import { demoDataDir } from "../demodata.ts";
import type { DemoStep, SeedEnvironment } from "../environment.ts";

interface DemoLogo {
  id: string;
  file: string;
  background: SponsorLogoBackground;
  width: number;
  height: number;
}
const LOGOS = {
  bygg: [
    {
      id: "0199a000-0000-7000-8112-000000000001",
      file: "sponsor-strandvikens-bygg",
      background: "light",
      width: 512,
      height: 163,
    },
    {
      id: "0199a000-0000-7000-8112-000000000002",
      file: "sponsor-strandvikens-bygg-dark",
      background: "dark",
      width: 512,
      height: 163,
    },
  ],
  bageri: [
    {
      id: "0199a000-0000-7000-8112-000000000003",
      file: "sponsor-bageri-hamnen",
      background: "light",
      width: 512,
      height: 350,
    },
  ],
  spel: [
    {
      id: "0199a000-0000-7000-8112-000000000004",
      file: "sponsor-lyckosjuan",
      background: "light",
      width: 512,
      height: 210,
    },
  ],
  sport: [
    {
      id: "0199a000-0000-7000-8112-000000000005",
      file: "sponsor-angssport",
      background: "light",
      width: 512,
      height: 512,
    },
  ],
} as const satisfies Record<string, readonly DemoLogo[]>;

/** As the worker leaves them. */
async function putLogos(
  env: SeedEnvironment,
  context: TenantContext,
  sponsorId: string,
  logos: readonly DemoLogo[],
): Promise<void> {
  const { storage } = env;
  if (!storage) return;
  for (const logo of logos) {
    await env.db.withTenant(context, (tx) =>
      tx.execute(sql`
        INSERT INTO public.public_pictures (id, club_id, purpose, sponsor_id, background,
          content_type, size, status, width, height, uploaded_by_person_id)
        VALUES (${logo.id}::uuid, ${context.clubId}::uuid, 'sponsor', ${sponsorId}::uuid,
          ${logo.background}, 'image/webp', 8000, 'ready', ${logo.width}, ${logo.height},
          ${context.personId}::uuid)`),
    );
    for (const px of PUBLIC_LOGO_SIZES) {
      const data = readFileSync(join(demoDataDir(), "pictures", `${logo.file}-${px}.webp`));
      await storage.putObject(publicPictureKey(logo.id, px), data, "image/webp");
    }
  }
}

export const sponsorsDemoStep: DemoStep = {
  name: "sponsors",
  async run(env, _data, core) {
    const id = (key: string) => {
      const found = core.ids.get(key);
      if (!found) throw new Error(`sponsors seed: unknown key ${key}`);
      return found;
    };
    const as = (person: string, club: string): TenantContext => ({
      actorKind: "person",
      personId: id(person),
      clubId: id(club),
      requestId: "seed:sponsors",
    });
    const { sponsors } = env.services;
    const today = env.clock.day("now");
    const day = (offset: number) => addDays(today, offset);
    const add = async (
      context: TenantContext,
      sponsor: CreateSponsorInput,
      agreement: Omit<CreateSponsorAgreementInput, "sponsorId">,
      logos: readonly DemoLogo[],
    ) => {
      const { id: sponsorId } = await sponsors.create(context, sponsor);
      await putLogos(env, context, sponsorId, logos);
      return sponsors.createAgreement(context, { ...agreement, sponsorId });
    };

    const anna = as("anna", "svk");
    const main = await add(
      anna,
      {
        name: "Strandvikens Bygg",
        business: "building",
        website: "https://strandvikensbygg.example",
        note: "Vill ha en bild från Höstcupen till sin egen sida.",
      },
      {
        level: "main",
        status: "active",
        startsOn: day(-150),
        endsOn: day(214),
        amountMinor: 20_000_00,
        promised: "Logga på matchtröjan, på hemsidan och i appen.",
        placements: ["public_page", "app_club", "app_group"],
        groupId: id("svk-section"),
        instalments: [
          { dueOn: day(-140), amountMinor: 10_000_00 },
          { dueOn: day(-3), amountMinor: 10_000_00 },
        ],
      },
      LOGOS.bygg,
    );
    await sponsors.handleInstalment(as("sara", "svk"), main.instalments[0]!.id, true);
    await add(
      anna,
      {
        name: "Bageri Hamnen",
        business: "food",
        website: "https://bagerihamnen.example",
      },
      {
        level: "supporter",
        status: "active",
        startsOn: day(-320),
        endsOn: day(45),
        amountMinor: 3_000_00,
        inKind: "Bullar till hemmamatcherna.",
        promised: "Syns på lagets sida.",
        placements: ["public_page", "app_group"],
        groupId: id("svk-f2017"),
      },
      LOGOS.bageri,
    );
    await add(
      anna,
      { name: "Lyckosjuan Spel", business: "gambling", website: "https://lyckosjuan.example" },
      {
        level: "partner",
        status: "active",
        startsOn: day(-60),
        endsOn: day(305),
        amountMinor: 8_000_00,
        placements: ["app_club"],
        instalments: [{ dueOn: day(20), amountMinor: 8_000_00 }],
      },
      LOGOS.spel,
    );
    await add(
      anna,
      { name: "Kustens Cykel", business: "shop" },
      {
        level: "partner",
        status: "active",
        startsOn: day(-400),
        endsOn: day(-36),
        inKind: "Service av klubbens cyklar.",
        placements: ["public_page", "app_club"],
      },
      [],
    );
    await add(
      as("ahmed", "ikn"),
      { name: "Ängssport", business: "sport", website: "https://angssport.example" },
      {
        level: "main",
        status: "active",
        startsOn: day(-90),
        endsOn: day(640),
        inKind: "40 bollar och två uppsättningar västar om året.",
        promised: "Syns på hemsidan och i appen.",
        placements: ["public_page", "app_club"],
      },
      LOGOS.sport,
    );
  },
};
