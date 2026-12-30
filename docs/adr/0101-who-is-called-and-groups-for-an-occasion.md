# 0101 — Who is called up, activities of a section, and groups for one occasion

**Status:** Accepted (2026-12-29, the maintainer's decisions of that day). Built
in P3.39, in the order A, B, C (of C the server so far). Amends ADR 0056 (call-ups), ADR 0069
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

## As implemented, part A (P3.39)

- **Three ways a call-up is made**, all read from `activity_invitees` as
  before (migration 0206):
  - no call-up (`invitees_only` false): the groups' players; their guests take
    no part in the roster, the counts, schedules, feeds or notices;
  - a call-up that follows the groups (`callup_follows_groups`): the players,
    minus those left out, plus the guests and others called up;
  - "only those I pick": the list and nobody else.
- **Exceptions are about people** (`activity_invitee_overrides`): in a series'
  session to the standing call-up, elsewhere to the groups' players. The
  series keeps who is left out (`activity_series_invitees.left_out`). A
  session made the other way than its series ("only those I pick" in a series
  that follows the team, or the reverse) is an exception as a whole and stays.
- **Following the team happens in the same transaction** as the change of the
  membership, in the database: constraint triggers on `group_memberships` that
  run at the end of the transaction. Every way in and out writes there
  (joining, an offered place, an invitation, an import, a merge, a new role),
  so none can be forgotten, a role that is ended and begun again is seen as
  one change, and the roster and the schedule never disagree. Telling the
  person goes through the outbox (`activity.invitees.changed`), and only where
  the call-up has gone out. These rows are in the record history; there is no
  audit event of their own, as the membership has one.
- **Merged people**: what was said about the duplicate moves to the kept
  person. Where one was called up and the other left out, the call-up stays.
- **`notCalledUp`** means what it did. One that names a guest is accepted and
  changes nothing, so an app of before neither calls a guest up by mistake nor
  leaves out somebody its leader did not see. `alsoCalledUp` and
  `followsGroups` are new.
- **A session changed on its own** (another time or place, `detached`) keeps
  its own call-up and does not follow the series' (ADR 0056); it still follows
  the team. A cancelled session keeps the call-up it had: check it when the
  session is restored.
- **Events** made from a group send to its players and the guests who are
  ticked. Somebody from outside the group signs up as before.
- **In the app** the standing call-up and the sessions, one at a time, are
  reached from the activity. The app makes no series, so a new series' standing
  call-up is chosen on the web; it is changed in both. The activity form has
  got the time the call-up goes out.

## As implemented, part B (P3.39)

- **One word per group says whom an activity is for** (`reach` on
  `activity_groups`, `activity_series_groups` and `schedule_entries`,
  migration 0208): `own`, the group's own members, as every activity until
  now; `all`, the section and every group below it; `chosen`, a group picked
  by the section above it, with what is below; `lead`, the section's own row
  of an activity for picked groups. Who that is, is worked out when it is
  read, by two views over the closure of the tree (`app.activity_members`,
  `app.series_members`), so a new team is in it and a moved one is not.
- **The groups that lead are all but the `chosen` ones.** The permissions to
  change, cancel, call up and plan look at those only. A group that is only
  reached gives its members the activity, their own answer and who comes, and
  its leaders the answers and the attendance of the people in their own groups
  (`ownGroupsOnly` in the answers). They add no guest, answer for nobody but
  themselves and their children, and see no call-up. They may say that their
  own list is done, which tells the parents of their own players only.
- **The call-up follows the tree too.** The triggers of part A look at the
  groups above as well, and moving a group (`groups_moved_callups`) takes its
  people into and out of the call-ups of the sections it enters and leaves,
  in the move's transaction.
- **The API**: `reach` (`all`, `chosen`, `own`) when an activity or a series
  is made for a section; with `chosen`, `groupIds` are groups below it (a group
  below another picked one comes with it and is not stored). A section cannot
  be planned jointly with groups outside it (`group_not_in_section`). The
  answer has `section` with its reach. Whom it is for is not changed
  afterwards: cancel it and make a new one.
- **Pages.** The lists of a thousand are read 200 at a time: the answers, the
  call-up (`cursor`; `offeredIds` in the `PUT` says who was on the page, and
  the others stay as they are) and a series' call-up (`personCursor`). The
  attendance is read by group (`groupId`). At most 200 names are given of those
  who come, with the number of the rest.
- **The form does not list the section's people.** It asks whom the activity
  is for; everybody is called up, and who is left out is chosen on the
  activity's page.
- **Not changed.** Events with sign-up and programmes are for the members of
  the group itself. A section has no attendance summary, waiting list,
  duties or places of its own, and a team's attendance summary counts its
  own sessions, not the section's. An activity that reaches below a section
  is not filmed: who may see the film is decided per team.

## As implemented, part C (P3.39), the server

- **The words of part B carry it.** An activity of a group for one occasion
  has the group's own row with `reach` `all` and a row `chosen` for each group
  that is in it (migration 0213). So the roster, the schedule, the call-ups,
  the notices and what a team's own leaders may do are those of a section's
  activity, and no policy was added to the large tables. The rows are written
  by a trigger on `group_occasion_groups`, so a yes, leaving, archiving and an
  import all do the same thing in the same transaction.
- **Nobody comes in by the tree.** `group_occasion_groups` says which groups
  are in it; `group_ancestors` knows nothing of it. Its leaders have no
  permission in the groups, and those who lead a group in it have none in the
  occasion but for their own players.
- **A list of what it has, not of what it lacks.** `OCCASION_PERMISSIONS` names
  the permissions that work on it; every other answers `not_for_group_kind`. A
  function that is added later is not there until somebody has thought of it.
- **After a team has left**, its players are no longer named to the occasion's
  leaders, in the past activities either: the attendance stays with the team
  and its own leaders. Those who are in it another way are still named.
  Registrations to its coming events by those it no longer reaches are
  cancelled.
- **Protected identity** is as in a joint activity: leading the occasion shows
  nobody protected, whoever leads the person's own team sees them, and the
  rest see that somebody is not named.
- **Leading one counts nowhere else.** Much in a club is for whoever leads or
  owns some group in it (places, the training library, match formats,
  invitations). A group for one occasion is not such a group: its leaders make
  its activities and events, and nothing more. The relationship set names the
  club's open ones (`app.open_occasions`).
- **Whoever makes it owns it** and is its first leader, so it takes an adult
  with a login, as every owner. More leaders and owners are added as in any
  group. If the last one goes, `withoutLeader` says so and the club's
  administrators can add one.
- **An event** is for the occasion alone, takes no fee, and ends by the last
  day. A series has to have an end.
- **Archived, it is not restored.** Its last day would have passed, and the
  yes was for that time. It can be archived earlier, when nothing is planned.
- **Known limits.** A group that is made or moved below a team in it later sees
  the coming activities, but not events that were already made. Whom it is for
  is not chosen per activity: leave somebody out of the call-up instead.

### Its pages, on the web and in the app

- **"Temporary group"** is what the pages say. It is made from the club's groups
  or from a team one leads; that team is then already chosen. The web and the
  app use the same words (namespace `occasions`).
- **One page for its teams and last day** (`/groups/[id]/occasion`). Whoever
  manages it moves the day, asks more teams, takes a question back with one tap
  and takes a team out after a question. The leaders of a team in it let their
  own team leave there. Others see the day and the teams, nothing else.
- **One page for a team's questions** (`/groups/[id]/occasions`), which the
  notice opens. What a yes means stands before the buttons. The answer is one
  tap and is shown in place.
- **The group's page leaves out what the server refuses**: money, places,
  the blog, seasons, parts, automations, film, programmes, the match tools, the
  public page and moving it in the tree. The list of a group's pages
  (`group-header.tsx`) decides it in one place, from the kind of the group.
- **Lists of groups to choose from** for money, places, programmes and
  invitations leave temporary groups out. Announcements, documents and
  the calendar keep them.
- **After the last day** the pages say when it closes and offer to move the
  day, and no longer offer to plan. Archived, it is read only.
