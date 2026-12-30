// SPDX-License-Identifier: AGPL-3.0-only
// The forum about Laganda (P3.42 part B, ADR 0104; docs/seed-data.md): SVK and
// FIL try it. Adults of SVK ask, answer, wish and vote; nobody with a protected
// identity and no child is in it. One answer helped, one post is reported,
// and the operator has written news. Written through the services, then moved
// back in time.
import { type ActorContext, sql } from "@laganda/db";
import { productName } from "@laganda/i18n";
import { FORUM_RULES_VERSION, uuidv7 } from "@laganda/shared";

import type { DemoStep } from "../environment.ts";

interface Post {
  by: string;
  body: string;
  /** Days ago. */
  ago: number;
}
interface Thread extends Post {
  kind: "question" | "wish";
  title: string;
  answers: readonly (Post & { helped?: true; reported?: true })[];
  votes?: readonly string[];
}

const THREADS: readonly Thread[] = [
  {
    kind: "question",
    by: "erik",
    ago: 40,
    title: "Hur flyttar man en hel träningsserie till en annan tid?",
    body: "Vi byter hall från och med nästa månad. Måste jag ändra varje träning för sig?",
    answers: [
      {
        by: "sara",
        ago: 39,
        helped: true,
        body: "Öppna en av träningarna, välj Ändra och sedan ”den här och alla senare”. Då frågar den bara en gång.",
      },
      { by: "erik", ago: 39, body: "Tack, det gick på en minut!" },
    ],
  },
  {
    kind: "question",
    by: "johan",
    ago: 12,
    title: "Vad händer med svaren när en träning ställs in?",
    body: "Jag undrar om de som redan har svarat ja får veta det, eller om jag ska skriva i chatten också.",
    answers: [
      {
        by: "anna",
        ago: 11,
        body: "De får en notis. Vi brukar ändå skriva i chatten om det är samma dag.",
      },
      {
        by: "mats",
        ago: 10,
        reported: true,
        body: "Läs hjälpen innan du frågar, det här har väl alla förstått.",
      },
    ],
  },
  {
    kind: "question",
    by: "mats",
    ago: 3,
    title: "Kan två personer ha hand om samma kassa?",
    body: "Vi är två som turas om att sälja fika och vill båda kunna skriva in vad vi har sålt.",
    answers: [],
  },
  {
    kind: "wish",
    by: "sara",
    ago: 25,
    title: "Påminnelse om att köpa fika",
    body: "Det vore bra om den som har fikat fick en påminnelse två dagar innan i stället för samma dag.",
    answers: [
      { by: "erik", ago: 24, body: "Ja tack. Gärna att man kan välja själv hur långt innan." },
    ],
    votes: ["erik", "johan", "anna", "mats"],
  },
  {
    kind: "wish",
    by: "erik",
    ago: 8,
    title: "Kopiera ett träningspass från förra veckan",
    body: "Jag kör ofta samma upplägg två veckor i rad och skulle vilja slippa skriva in det igen.",
    answers: [],
    votes: ["sara"],
  },
];
const NEWS = {
  title: "Välkommen till forumet",
  body: "Här kan ni som använder {product} hjälpa varandra, önska er saker och läsa om vad som är nytt. Skriv inte om medlemmar här. Gäller det en person i er förening är det supporten som hjälper er.",
};

export const forumDemoStep: DemoStep = {
  name: "forum",
  async run(env, _data, core) {
    const { forum, forumModeration } = env.services;
    const id = (key: string) => {
      const value = core.ids.get(key);
      if (!value) throw new Error(`no id for ${key}`);
      return value;
    };
    const as = (person: string): ActorContext => ({
      actorKind: "person",
      personId: id(person),
      requestId: "seed:demo",
    });
    const operator: ActorContext = { ...as("operator"), actorKind: "operator" };
    const accepted = new Set<string>();
    const input = ({ by, body }: Post) => {
      const first = !accepted.has(by);
      accepted.add(by);
      return {
        ...{ clientId: uuidv7(), clubId: id("svk"), body, pictures: [] },
        ...(first ? { acceptRules: FORUM_RULES_VERSION } : {}),
      };
    };
    const wrote = new Map<string, number>();

    for (const club of ["svk", "fil"]) {
      await forumModeration.changeClub(
        { ...operator, clubId: id(club) },
        {
          tries: true,
          reason: "Föreningen har tackat ja till att prova",
          explanation: "Ni provar forumet, som ni sa ja till.",
        },
      );
    }
    await forumModeration.update(operator, {
      reach: "clubs",
      reason: "Några föreningar provar först",
    });
    const { id: news } = await forumModeration.write(operator, {
      ...NEWS,
      body: NEWS.body.replace("{product}", productName()),
      clientId: uuidv7(),
      pictures: [],
    });
    wrote.set(news, 45);
    const { items } = await forum.forums(as("erik"));
    const forumId = items[0]!.id;
    for (const { kind, title, answers, votes = [], ...first } of THREADS) {
      const thread = await forum.createThread(as(first.by), forumId, {
        ...input(first),
        kind,
        title,
      });
      wrote.set(thread.id, first.ago);
      for (const answer of answers) {
        const post = await forum.answer(as(answer.by), thread.id, input(answer));
        wrote.set(post.id, answer.ago);
        if (answer.helped) await forum.markHelped(as(first.by), thread.id, post.id);
        if (answer.reported) {
          await forum.report(as(first.by), post.id, {
            ground: "other",
            body: "Tonen är inte så trevlig.",
          });
        }
      }
      for (const voter of votes) await forum.vote(as(voter), thread.id, true);
    }

    await env.db.withSystem("seed:forum", {}, async (tx) => {
      for (const [postId, days] of wrote) {
        await tx.execute(sql`
          UPDATE public.forum_posts SET created_at = created_at - make_interval(days => ${days})
          WHERE id = ${postId}::uuid`);
      }
      await tx.execute(sql`
        UPDATE public.forum_threads t SET
          created_at = (SELECT p.created_at FROM public.forum_posts p WHERE p.id = t.id),
          last_post_at = (SELECT max(p.created_at) FROM public.forum_posts p WHERE p.thread_id = t.id),
          helped_at = (SELECT p.created_at FROM public.forum_posts p WHERE p.id = t.helped_post_id)
        WHERE t.last_post_at > now() - interval '1 hour'`);
    });
  },
};
