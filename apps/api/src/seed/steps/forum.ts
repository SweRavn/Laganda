// SPDX-License-Identifier: AGPL-3.0-only
// The forum about Laganda (P3.42 part B, ADR 0104; docs/seed-data.md): SVK and
// FIL try it. Adults of SVK ask, answer, wish and vote; nobody with a protected
// identity and no child is in it. One answer helped, one post is reported,
// and the operator has written news. Forums on other subjects are on (part C1):
// one that everybody reads, started in SVK, and one by approval, started in FIL,
// where somebody waits to be let in and which has a chat (part C2). Written
// through the services, then moved back in time.
import { type ActorContext, sql } from "@laganda/db";
import { productName } from "@laganda/i18n";
import { FORUM_RULES_VERSION, type StartForumInput, uuidv7 } from "@laganda/shared";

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

interface Subject {
  /** Who starts it, and who moderates it with them. */
  by: string;
  club: string;
  with: string;
  forum: Omit<StartForumInput, "moderatorPersonId">;
  /** Members besides the moderators, with their club; `waiting`: asked, and not let in yet. */
  members: readonly (readonly [string, string, "waiting"?])[];
  threads: readonly (Omit<Thread, "kind"> & { kind: "question" | "conversation" })[];
  /** The chat for its members (part C2): who has joined, and what they have written. */
  chat?: { joined: readonly string[]; messages: readonly Post[] };
}
const SUBJECTS: readonly Subject[] = [
  {
    ...{ by: "erik", club: "svk", with: "sara" },
    forum: {
      name: "Volleybolledare i trakten",
      description:
        "För dig som leder barn i volleyboll. Byt övningar, fråga om hallar och hitta motstånd till träningsmatcher.",
      activity: "volleyball",
      district: "Strandviken med omnejd",
      entry: "open",
    },
    members: [["johan", "svk"]],
    threads: [
      {
        ...{ kind: "conversation", by: "erik", ago: 18, title: "Vad gör ni när hallen är stängd?" },
        body: "Vi är utan hall i två veckor och vill ändå hitta på något med barnen. Tipsa gärna!",
        answers: [
          {
            by: "johan",
            ago: 17,
            body: "Vi gick en tipspromenad med bollövningar. Den blev omtyckt.",
          },
        ],
      },
      {
        ...{ kind: "question", by: "johan", ago: 6, title: "Någon som vill spela träningsmatch?" },
        body: "Vi är tolv spelare och kan komma till er en lördag.",
        answers: [],
      },
    ],
  },
  {
    ...{ by: "lars", club: "fil", with: "kari" },
    forum: {
      name: "Cuper för små föreningar",
      description: "Vi som ordnar cuper med få ledare. Skriv vem du är när vi har släppt in dig.",
      entry: "approval",
    },
    members: [
      ["sara", "svk"],
      ["mats", "svk", "waiting"],
    ],
    threads: [
      {
        ...{ kind: "question", by: "sara", ago: 4, title: "Hur många funktionärer behövs?" },
        body: "Vi planerar en cup för tio lag. Hur många brukar ni vara?",
        answers: [
          { by: "lars", ago: 3, body: "Två vid varje plan och tre i kiosken räcker långt." },
        ],
      },
    ],
    // Kari moderates and has not joined it.
    chat: {
      joined: ["lars", "sara"],
      messages: [
        { by: "lars", ago: 2, body: "Hej Sara! Säg till om du vill låna vårt spelschema." },
        { by: "sara", ago: 2, body: "Gärna! Hur lång paus har ni mellan matcherna?" },
        { by: "lars", ago: 1, body: "Tio minuter. Det brukar räcka för att byta domare." },
      ],
    },
  },
];

export const forumDemoStep: DemoStep = {
  name: "forum",
  async run(env, _data, core) {
    const { forum, forumChat, forumModeration, subjectForums } = env.services;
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
    const input = ({ by, body }: Post, club = "svk") => {
      const first = !accepted.has(by);
      accepted.add(by);
      return {
        ...{ clientId: uuidv7(), clubId: id(club), body, pictures: [] },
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

    await subjectForums.setSubjects(operator, true, "Föreningarna som provar vill ha egna forum");
    for (const subject of SUBJECTS) {
      const { by, club, with: other } = subject;
      const { id: about } = await subjectForums.start(as(by), id(club), {
        ...subject.forum,
        moderatorPersonId: id(other),
      });
      await subjectForums.answerQuestion(as(other), about, true);
      const from = new Map([by, other].map((person) => [person, club]));
      for (const [person, home, waiting] of subject.members) {
        await subjectForums.join(as(person), about, id(home));
        from.set(person, home);
        if (subject.forum.entry === "open" || waiting) continue;
        const { items: asked } = await subjectForums.requests(as(by), about, { limit: 50 });
        await subjectForums.answerRequest(as(by), about, asked.at(-1)!.id, true);
      }
      const here = (person: string) => ({ ...as(person), subjectForumId: about });
      for (const { kind, title, answers, ...first } of subject.threads) {
        const written = input(first, from.get(first.by));
        const thread = await forum.createThread(here(first.by), about, { ...written, kind, title });
        wrote.set(thread.id, first.ago);
        for (const answer of answers) {
          const post = await forum.answer(
            here(answer.by),
            thread.id,
            input(answer, from.get(answer.by)),
          );
          wrote.set(post.id, answer.ago);
        }
      }
      if (subject.chat) {
        await forumChat.turn(as(by), about, true);
        for (const person of subject.chat.joined) await forumChat.join(as(person), about);
        for (const { by: writer, body, ago } of subject.chat.messages) {
          const written = { clientId: uuidv7(), body, acceptRules: FORUM_RULES_VERSION };
          wrote.set((await forumChat.send(as(writer), about, written)).id, ago);
        }
      }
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
        WHERE t.kind <> 'chat' AND t.last_post_at > now() - interval '1 hour'`);
    });
  },
};
