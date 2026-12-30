// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { isDomainError } from "../../platform/domain/domain-error.ts";
import { actor, buildClub, buildPerson } from "../../testing/builders.ts";
import { useCoreDatabase } from "../../testing/core.ts";

const c = useCoreDatabase();

/**
 * Both parents added the same child: Anna created Elsa (in club A, group G),
 * Mikael created "Elsa" again (in club B). Each invited the other as guardian.
 */
async function duplicateChild() {
  const anna = await buildPerson(c.s);
  const mikael = await buildPerson(c.s);
  const clubA = await buildClub(c.s);
  const clubB = await buildClub(c.s);
  const child = { givenName: "Elsa", familyName: "Lindqvist", birthDate: "2017-02-02" };
  const { child: elsa } = await c.s.guardianships.addChild(actor(anna.id), child);
  const { child: duplicate } = await c.s.guardianships.addChild(actor(mikael.id), child);
  const invite1 = await c.s.guardianships.inviteCoGuardian(actor(anna.id), {
    wardPersonId: elsa.id,
    email: mikael.email!,
  });
  await c.s.guardianships.acceptInvitation(actor(mikael.id), invite1.token);
  const invite2 = await c.s.guardianships.inviteCoGuardian(actor(mikael.id), {
    wardPersonId: duplicate.id,
    email: anna.email!,
  });
  await c.s.guardianships.acceptInvitation(actor(anna.id), invite2.token);

  await c.s.memberships.addMember(clubA.ctx, elsa.id);
  const group = await c.s.groups.createGroup(clubB.ctx, { name: "F2017", kind: "team" });
  await c.s.memberships.addMember(clubB.ctx, duplicate.id);
  await c.s.memberships.addToGroup(clubB.ctx, group.id, duplicate.id);
  return { anna, mikael, clubA, clubB, elsa, duplicate, group };
}

describe("merging duplicate people", () => {
  it("a guardian of both moves every relationship to the kept person, in all clubs", async () => {
    const f = await duplicateChild();
    const merge = await c.s.merge.merge(actor(f.anna.id), f.elsa.id, f.duplicate.id);
    expect(merge.movedReferences.length).toBeGreaterThan(0);

    const mine = await c.s.memberships.myClubsAndGroups(actor(f.anna.id), f.elsa.id);
    expect(mine.clubs.map((m) => m.clubId).sort()).toEqual([f.clubA.id, f.clubB.id].sort());
    expect(mine.groups.map((g) => g.groupId)).toEqual([f.group.id]);
    const guardians = await c.s.guardianships.guardiansOf(actor(f.anna.id), f.elsa.id);
    expect(guardians.map((g) => g.guardianPersonId).sort()).toEqual(
      [f.anna.id, f.mikael.id].sort(),
    );
    expect(await c.s.guardianships.guardiansOf(actor(f.anna.id), f.duplicate.id)).toEqual([]);

    // The duplicate stays as a stub, no longer reachable through any relationship.
    const { rows } = await c.t.query<{ merged_into_person_id: string }>(
      "admin",
      "SELECT merged_into_person_id FROM people WHERE id = $1",
      [f.duplicate.id],
    );
    expect(rows[0]?.merged_into_person_id).toBe(f.elsa.id);
    await expect(c.s.people.getPerson(actor(f.anna.id), f.duplicate.id)).rejects.toSatisfy((e) =>
      isDomainError(e, "not_found"),
    );
    // The kept person got the duplicate's profile in club B (with its member number).
    expect((await c.s.profiles.getProfile(f.clubB.ctx, f.elsa.id)).memberNumber).toBe(2);
  });

  it("call-ups move to the kept person, once, and exceptions with them (ADR 0101)", async () => {
    const f = await duplicateChild();
    const at = (days: number, hour: number) => {
      const day = new Date(Date.now() + days * 86_400_000);
      day.setUTCHours(hour, 0, 0, 0);
      return day.toISOString();
    };
    const make = (days: number, more: object = {}) =>
      c.s.activities.createActivity(f.clubB.ctx, f.group.id, {
        kind: "training",
        title: "Training",
        startsAt: at(days, 17),
        endsAt: at(days, 18),
        ...more,
      });
    const whole = await make(10);
    const without = await make(11, { notCalledUp: [f.duplicate.id] });
    const picked = await make(12, { followsGroups: false });
    // Both are in the team, and both are called up to the last one.
    await c.s.memberships.addMember(f.clubB.ctx, f.elsa.id);
    await c.s.memberships.addToGroup(f.clubB.ctx, f.group.id, f.elsa.id);
    await c.s.attendance.setInvitee(f.clubB.ctx, picked.activity.id, f.elsa.id, {
      calledUp: true,
    });
    await c.s.merge.merge(actor(f.anna.id), f.elsa.id, f.duplicate.id);

    const calledUp = async (activityId: string) => {
      const view = await c.s.attendance.invitees(f.clubB.ctx, activityId, {});
      return view.candidates
        .filter((p) => (view.activity.inviteesOnly ? p.invited : !p.guest))
        .map((p) => p.personId);
    };
    expect(await calledUp(whole.activity.id)).toEqual([f.elsa.id]);
    expect(await calledUp(picked.activity.id)).toEqual([f.elsa.id]);
    // The kept one was called up there herself; nothing names the duplicate.
    const { rows } = await c.t.query<{ n: number }>(
      "admin",
      `SELECT ((SELECT count(*) FROM activity_invitees WHERE person_id = $1)
        + (SELECT count(*) FROM activity_invitees i WHERE i.activity_id = $2
             AND i.person_id = $3) - 1)::int AS n`,
      [f.duplicate.id, picked.activity.id, f.elsa.id],
    );
    expect(rows[0]!.n).toBe(0);
    const left = await c.t.query<{ person_id: string; what: string }>(
      "admin",
      `SELECT person_id, kind AS what FROM activity_invitee_overrides WHERE activity_id = $1
       UNION ALL SELECT person_id, 'listed' FROM activity_invitees WHERE activity_id = $1`,
      [without.activity.id],
    );
    expect(left.rows).toEqual([{ person_id: f.elsa.id, what: "listed" }]);
  });

  it("is one member of a chat both were in, and undone it is as before", async () => {
    const f = await duplicateChild();
    const { rows } = await c.t.query<{ id: string }>(
      "admin",
      `INSERT INTO chats (club_id, kind, name, visibility, has_children)
       VALUES ($1, 'channel', 'Båda', 'open', true), ($1, 'channel', 'Den ena', 'open', true)
       RETURNING id`,
      [f.clubB.id],
    );
    const [both, one] = rows.map((r) => r.id);
    await c.t.query(
      "admin",
      `INSERT INTO chat_members (club_id, chat_id, person_id, reason) VALUES
         ($1, $2, $4, 'group'), ($1, $2, $5, 'group'), ($1, $3, $5, 'group')`,
      [f.clubB.id, both, one, f.elsa.id, f.duplicate.id],
    );
    const said = await c.t.query<{ id: string }>(
      "admin",
      "INSERT INTO chat_messages (club_id, chat_id, sender_person_id, body) VALUES ($1, $2, $3, 'Hej') RETURNING id",
      [f.clubB.id, both, f.anna.id],
    );
    await c.t.query(
      "admin",
      `INSERT INTO chat_reactions (club_id, message_id, person_id, emoji)
       SELECT $1, $2, p, '👍' FROM unnest($3::uuid[]) AS p`,
      [f.clubB.id, said.rows[0]!.id, [f.elsa.id, f.duplicate.id]],
    );
    const members = async () =>
      (
        await c.t.query<{ chat_id: string; person_id: string; status: string }>(
          "admin",
          `SELECT chat_id, person_id, status FROM chat_members
           WHERE chat_id = ANY ($1) ORDER BY chat_id, person_id`,
          [[both, one]],
        )
      ).rows;
    const before = await members();
    const merge = await c.s.merge.merge(actor(f.anna.id), f.elsa.id, f.duplicate.id);
    const after = (await members()).filter((m) => m.status !== "left");
    expect(after.map((m) => [m.chat_id, m.person_id]).sort()).toEqual(
      [
        [both, f.elsa.id],
        [one, f.elsa.id],
      ].sort(),
    );
    await c.s.merge.undo(actor(f.anna.id), merge.id);
    expect(await members()).toEqual(before);
  });

  it("can be undone within 30 days, restoring every relationship", async () => {
    const f = await duplicateChild();
    const before = await c.s.memberships.myClubsAndGroups(actor(f.anna.id), f.duplicate.id);
    const merge = await c.s.merge.merge(actor(f.anna.id), f.elsa.id, f.duplicate.id);
    await c.s.merge.undo(actor(f.mikael.id), merge.id);

    expect(await c.s.memberships.myClubsAndGroups(actor(f.anna.id), f.duplicate.id)).toEqual(
      before,
    );
    const guardians = await c.s.guardianships.guardiansOf(actor(f.anna.id), f.duplicate.id);
    expect(guardians.map((g) => g.guardianPersonId).sort()).toEqual(
      [f.anna.id, f.mikael.id].sort(),
    );
    expect(
      (await c.s.people.getPerson(actor(f.anna.id), f.duplicate.id)).mergedIntoPersonId,
    ).toBeNull();
    await expect(c.s.merge.undo(actor(f.anna.id), merge.id)).rejects.toSatisfy((e) =>
      isDomainError(e, "not_found"),
    );
  });

  it("undo expires after 30 days", async () => {
    const f = await duplicateChild();
    const merge = await c.s.merge.merge(actor(f.anna.id), f.elsa.id, f.duplicate.id);
    await c.t.query(
      "admin",
      "UPDATE people_merges SET undo_until = now() - interval '1 day' WHERE id = $1",
      [merge.id],
    );
    await expect(c.s.merge.undo(actor(f.anna.id), merge.id)).rejects.toSatisfy((e) =>
      isDomainError(e, "merge_undo_expired"),
    );
  });

  it("is refused for people without the right, and for people with a login", async () => {
    const f = await duplicateChild();
    const stranger = await buildPerson(c.s);
    await expect(c.s.merge.merge(actor(stranger.id), f.elsa.id, f.duplicate.id)).rejects.toSatisfy(
      (e) => isDomainError(e, "not_found") || isDomainError(e, "merge_not_allowed"),
    );
    await expect(c.s.merge.merge(actor(f.anna.id), f.duplicate.id, f.anna.id)).rejects.toSatisfy(
      (e) => isDomainError(e, "merge_not_allowed"),
    );
  });

  it("a club manager merges two members of their club", async () => {
    const club = await buildClub(c.s);
    const a = await c.s.people.createPerson(club.ctx, {
      givenName: "Ola",
      familyName: "Dup",
      birthDate: "1990-01-01",
    });
    const b = await c.s.people.createPerson(club.ctx, {
      givenName: "Ola",
      familyName: "Dup",
      birthDate: "1990-01-01",
    });
    await c.s.memberships.addMember(club.ctx, a.id);
    await c.s.memberships.addMember(club.ctx, b.id);
    await c.s.merge.merge(club.ctx, a.id, b.id);
    const { rows } = await c.t.query<{ person_id: string; status: string }>(
      "admin",
      "SELECT person_id, status FROM club_memberships WHERE club_id = $1 AND person_id = ANY ($2) ORDER BY valid_to NULLS FIRST",
      [club.id, [a.id, b.id]],
    );
    // b's membership was ended (a already had one) and moved to a.
    expect(rows).toEqual([
      { person_id: a.id, status: "active" },
      { person_id: a.id, status: "left" },
    ]);
  });
});
