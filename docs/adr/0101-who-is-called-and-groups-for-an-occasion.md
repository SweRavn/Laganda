# 0101 — Who is called up, activities of a section, and groups for one occasion

**Status:** Accepted (2026-12-29, the maintainer's decisions of that day). To
be built in P3.39, in the order A, B, C. Amends ADR 0056 (call-ups), ADR 0069
decision 1 (a section has no activities) and ADR 0019 (kinds of group).

**Context.** Three things a club does every week are harder than they should
be. A team has guests who train with it now and then, but they are ticked from
the start like its own players, and somebody who comes once can be found only
after the activity has been made. A session that repeats has a call-up of its
own and exceptions per session (ADR 0056), but only on the web, and only after
the series exists. A section cannot have an activity at all: its leader makes
it in one of the teams and ticks the others. And when some teams go to a cup
together, the sign-up is an event and the chat is a collection, and neither
knows of the other.

**Decision.**

*A. Who is called up*

1. **Guests can be chosen and are not chosen for one.** Whoever makes an
   activity sees the team's own players, ticked, and under a heading of their
   own the team's guests, not ticked. A guest takes part in, sees and is asked
   about only what they are called up to. A guest who should always come is
   ticked once, on the series.
2. **Somebody who comes once is found in the same place:** a search among the
   club's members, in the same form, when the activity is made and after.
3. **A series has a standing call-up, chosen when it is made.** Each session
   starts from it and can be changed until its own call-up has gone out,
   without anybody being told. After that ADR 0056 holds: whoever is added is
   told, and taking somebody away needs a reason. Changing the standing
   call-up changes the coming sessions, but never an exception made for one of
   them.
4. **The call-up follows the team.** A player who joins is called up to what is
   to come, also where the leader has left some players out; leaving somebody
   out is about that person. Only where the leader has said "only those I
   pick" is nobody added.
5. **The leader sees when it goes out:** "The call-up goes out Thursday 18.00"
   on the session, with the way to change it beside it. No reminder is sent.
6. **The app can do all of this,** the sessions of a series too: one session at
   a time with the people under it, as a grid does not fit a phone.

*B. Activities of a section*

7. **A section can have activities.** They are for everybody it reaches, for
   the groups below it that are chosen, or only for its own members (a
   section's board). "Everybody" is worked out when it is read, so a new team
   is in it. A collection reaches across the tree and leads nobody, so it still
   has none.
8. **The section's leaders lead it;** they lead the teams already. A team's
   leaders see it in the team's calendar and may mark the attendance of their
   own players, and change nothing else.
9. **Being reached still gives no insight** (ADR 0069 decision 4). A
   participant sees as much of who comes as in a joint activity today, and
   never the section's list of members.

*C. A group for one occasion*

10. **A new kind of group, `occasion`** ("Tillfällig grupp", "Temporary
    group"). It has a name, groups that are in it, single people, leaders and a
    last day. It has activities, call-ups, a chat, announcements and files, and
    an event with sign-up can belong to it. It is not called a section, as it
    leads no team and stands outside the tree.
11. **A team is in it when somebody who leads that team has said yes.** Whoever
    leads the team already (its own leader, its section's, a club
    administrator) adds it at once; for another team its leaders are asked. Who
    says yes is told what it means: the leaders of the temporary group see
    which players come. A single person is added as a guest is to a team.
12. **Its leaders see what a joint activity shows its leaders, and only while
    it lasts:** names, answers and attendance. Not the teams' member lists,
    notes or details. Food and allergies only through an event with food, as
    today. A team can leave at any time.
13. **It has no money of its own.** What a trip costs is kept as a project in
    the books, or in the cash desk of the section that runs it (ADR 0069
    decision 7).
14. **It ends by itself.** After the last day nothing new can be planned; 14
    days later it is archived: the chat can be read and not written in, and
    its leaders no longer have access to more than a member. Its last day can
    be moved until then. What is kept, and how long, is as for any archived
    group.

**Consequences.**
- `activity_invitees` stays the one table that rosters, schedules, counts and
  calendar feeds read. What changes is who is put in it.
- No club has the old behaviour in use, so guests in activities already
  planned are not converted: the seed and the test server's data are.
- A section can reach a thousand people. Its rosters are read in pages from the
  section's index, and the request budgets get a case with a large section.
- Leaders get to see children of other teams. That is new for a temporary
  group: `docs/gdpr.md`, the privacy notice and the record of processing say
  so, and the yes in decision 11 is recorded in the audit log.
- It costs nothing to run beyond rows in the database.

**Alternatives considered.**
- *A "temporary section".* A section leads the teams below it and its money
  rolls up; a team has one parent, so it would leave its own section for a
  weekend. Rejected.
- *Activities on collections.* A collection may follow a rule and has no end
  and nobody has said yes to be in it. Rejected for decision 11.
- *A switch per guest, "always called up".* The standing call-up says the same
  with nothing more to learn.
