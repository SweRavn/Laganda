// SPDX-License-Identifier: AGPL-3.0-only
// Association work (P3.35, ADR 0093; docs/seed-data.md) in IK Norrbacka,
// written by Karin: who is chair, secretary and treasurer in Styrelsen (its
// meeting last week with the minutes is the governing step's) and in
// Cupkommittén, the committee's meeting ten days ago with what was decided,
// and the next meeting of each. Neither group has chosen what it does: it
// comes with the kind.

import { sql, type TenantContext } from "@laganda/db";

import type { DemoStep } from "../environment.ts";

export const associationDemoStep: DemoStep = {
  name: "association",
  async run(env, _data, core) {
    const id = (key: string) => {
      const found = core.ids.get(key);
      if (!found) throw new Error(`association seed: unknown key ${key}`);
      return found;
    };
    const s = env.services;
    const karin: TenantContext = {
      actorKind: "person",
      personId: id("karin"),
      clubId: id("ikn"),
      requestId: "seed:association",
    };
    const now = env.clock.now.getTime();
    const date = (offset: number) => new Date(now + offset * 86_400_000).toISOString().slice(0, 10);

    const assign = async (group: string, assignments: Record<string, string>) => {
      const { others } = await s.groupParts.parts(karin, id(group));
      for (const [person, assignment] of Object.entries(assignments)) {
        const member = others.find((m) => m.personId === id(person));
        if (!member) throw new Error(`association seed: ${person} is not in ${group}`);
        await s.memberships.setMemberFields(karin, id(group), member.membershipId, {
          fields: { assignment },
        });
      }
    };
    await assign("ikn-styrelsen", { goran: "chair", karin: "secretary", peter: "treasurer" });
    await assign("ikn-cupkommitten", {
      goran: "chair",
      karin: "secretary",
      tilde: "ordinary_member",
    });

    const meet = (group: string, title: string, day: number) =>
      s.activities.createActivity(karin, id(group), {
        kind: "meeting",
        title,
        startsAt: `${date(day)}T17:00:00Z`,
        endsAt: `${date(day)}T18:30:00Z`,
        locationText: "Klubbstugan",
      });
    const held = await meet("ikn-cupkommitten", "Möte om vårcupen", -10);
    await s.meetings.putAgenda(
      karin,
      { kind: "activity", id: held.activity.id },
      {
        items: [
          {
            title: "Datum och hall",
            minutes: "Hallen är ledig den andra helgen i maj.",
            decisions: ["Cupen spelas den andra helgen i maj."],
          },
          {
            title: "Kiosken",
            minutes: "Tilde frågar lagen vilka som kan stå i kiosken.",
            actions: [
              {
                title: "Fråga lagen om kiosken",
                dueDate: date(10),
                assignees: [{ personId: id("tilde") }],
              },
            ],
          },
        ],
      },
    );
    await meet("ikn-styrelsen", "Styrelsemöte", 21);
    await meet("ikn-cupkommitten", "Möte om vårcupen", 11);

    // The events are history, not news (as the governing step's).
    await env.db.withSystem("seed:association", {}, (tx) =>
      tx.execute(sql`
        INSERT INTO outbox.deliveries (event_id, handler)
        SELECT e.id, 'notifications' FROM outbox.events e WHERE e.status <> 'done'
        ON CONFLICT DO NOTHING`),
    );
  },
};
