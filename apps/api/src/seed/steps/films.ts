// SPDX-License-Identifier: AGPL-3.0-only
// Film for the team's own learning (P4.1, docs/seed-data.md): Strandvikens VK
// has it on. F2017 films with a written reason, since the players are under
// the age, and Erik has sent one from the last training with attendance taken
// (the protected child was not there); in Herr senior everyone may film, and
// Johan has sent one. Both are the same drawn ball on a court, without
// anybody in it (docs/demodata/films). Seen only with FEATURE_FILM=true; the
// files are there when the seed has object storage.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { sql } from "@laganda/db";
import { ObjectStorage } from "@laganda/server-kit/object-storage";
import { filmObjectKey, filmStillKey } from "@laganda/shared";

import { demoDataDir } from "../demodata.ts";
import type { DemoStep } from "../environment.ts";

/** Fixed IDs the request budgets and the e2e tests find. */
export const DEMO_FILM_IDS = {
  f2017: "0199a000-0000-7000-8041-000000000001",
  herr: "0199a000-0000-7000-8041-000000000002",
} as const;

export const filmsDemoStep: DemoStep = {
  name: "films",
  async run(env, _data, core) {
    const id = (key: string) => {
      const found = core.ids.get(key);
      if (!found) throw new Error(`films seed: unknown key ${key}`);
      return found;
    };
    const clubId = id("svk");
    const [film, still] = ["ball.mp4", "ball.jpg"].map((name) =>
      readFileSync(join(demoDataDir(), "films", name)),
    ) as [Buffer, Buffer];
    const films = [
      { filmId: DEMO_FILM_IDS.f2017, groupId: id("svk-f2017"), by: id("erik"), marked: true },
      { filmId: DEMO_FILM_IDS.herr, groupId: id("svk-herr"), by: id("johan"), marked: false },
    ];
    await env.db.withTenant(
      { actorKind: "person", personId: id("anna"), clubId, requestId: "seed:films" },
      async (tx) => {
        await tx.execute(sql`
          INSERT INTO public.video_settings (club_id, group_id, learning_on, who_may_film,
            under_age_reason)
          VALUES (${clubId}, NULL, true, NULL, NULL),
            (${clubId}, ${id("svk-f2017")}, true, 'leaders',
             'Vi filmar korta övningar så att spelarna själva ser hur de rör sig. Vi har pratat med föräldrarna om det.'),
            (${clubId}, ${id("svk-herr")}, true, 'everyone', NULL)`);
        for (const { filmId, groupId, by, marked } of films) {
          await tx.execute(sql`
            INSERT INTO public.films (id, club_id, activity_id, made_by_person_id, state, codec,
              content_type, size, seconds, keep_until)
            SELECT ${filmId}, a.club_id, a.id, ${by}, 'ready', 'h264', 'video/mp4', ${film.length}, 7,
              current_date + 80
            FROM public.activities a
            JOIN public.activity_groups g ON g.club_id = a.club_id AND g.activity_id = a.id
              AND g.group_id = ${groupId}
            WHERE a.club_id = ${clubId} AND a.kind = 'training' AND a.status = 'scheduled'
              AND a.ends_at < now() AND (NOT ${marked}::boolean OR EXISTS (
                SELECT 1 FROM public.attendance_records r
                WHERE r.club_id = a.club_id AND r.activity_id = a.id AND r.status = 'present'))
            ORDER BY a.starts_at DESC LIMIT 1`);
        }
      },
    );
    if (!env.storage) return;
    const storage = new ObjectStorage({
      ...env.storage.config,
      bucket: process.env.S3_BUCKET_FILMS ?? "laganda-films",
    });
    for (const { filmId } of films) {
      await storage.putObject(filmObjectKey(filmId), film, "video/mp4");
      await storage.putObject(filmStillKey(filmId), still, "image/jpeg");
    }
  },
};
