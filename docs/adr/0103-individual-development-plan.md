# 0103 — A plan for one person's development

**Status:** Accepted (2026-12-29: the maintainer asked for it and accepted the
proposals). To be built in P3.41. Its
[DPIA](../dpia-development-plan.md) was approved the same day and decides where
the two differ. Builds on ADR 0022 (person visibility), ADR 0047 (children and adults
in the chat), ADR 0073 (activity profiles), ADR 0082 (My training) and ADR 0100
(training programmes).

**Context.** A player who wants to get better talks about it with the coach, now
and then, and a child's parents hear of it by chance. What was agreed is in
somebody's head. The maintainer wants a plan for each person, as a part of
their profile: with their own training beside it, and a conversation between the
person, the parents and the coaches that is about them alone. It must suit a
musician or a scout as well as a player.

"My training" belongs to the person and no club reads it. A plan is different:
the coach writes in it, for the club. A place where adults write about how a
child is doing is also among the most sensitive things we could store.

**Decision.**

1. **The person's tool, with the coach beside them.** The page is "Min
   utveckling" in the person's profile, with three parts: the plan, the
   training and the conversation. The person, a guardian or a leader may propose
   a goal; it becomes one when the person has said yes (a guardian under 13). The
   plan itself starts with the person's yes, from 13 to 15 also a guardian's.
   The person can close a goal, and end the plan.
2. **The plan** has at most three goals at a time, in the person's own words.
   Under a goal: what one practises, as text, exercises from the training
   library (ADR 0078) or a training programme (ADR 0100). At a **follow-up** the
   person and a leader each write how it goes; earlier follow-ups stay as they
   were. No grades, no levels, no ranking, no comparison and no list of who
   lacks a plan.
3. **The club owns the plan, the person their training.** The plan and the
   conversation have `club_id`. Workouts and one's own programmes stay the
   person's: the page shows the person all of theirs, and a leader only what is
   shared under ADR 0082, decision 4. The answer says nothing about what is held
   back. Attendance is shown to those who may read it already.
4. **One plan for a person in a club**, connected to the team it began in. That
   team's leaders read and write it. The person (a guardian under 13) may add
   another team they are in, or take the plan along to a new one: changing
   team does not hand it over by itself (_chosen here_). The page always names
   who can read it. Club managers and operators cannot.
5. **A new leader** of the team reads the plan with its follow-ups, and the
   conversation from the day they came. A leader who leaves loses both at the
   next request. The person and the guardians are told of a new reader.
6. **No hidden notes.** Everything a leader writes about the person here can be
   read by the person and, under 18, by the guardians, at once. The page
   says so to the leader before they write. There is no field "for leaders
   only".
7. **The conversation** is a chat of its own kind, bound to the plan. In it are
   the person, the team's leaders and, for somebody under 18, the guardians,
   always and with the whole history (ADR 0047, decision 1). Who is in it
   follows from the plan; nobody is added by hand and nobody else can join. A
   message can point at a goal. Background checks and "Anmäl" as in the chat. At
   18 the guardians leave it and the person is told; from then on it is the
   person and the leaders. "Skriv till ledarna" stays what it is: a parent's
   question about anything.
   A child without a login has the conversation through the guardians.
8. **Not a medical record.** The page asks everybody not to write diagnoses.
   What is written, the conversation included, is sealed, never in search, notices, logs or the record history. A
   notice says "Det finns något nytt i din utvecklingsplan", no more.
9. **Nobody has to.** The club turns the function on, with an assessment
   (`ASSESSED_FUNCTIONS`); a team chooses whether it uses it (a tool of its
   profile, `development_plan`); the person chooses whether to have one. A
   leader may offer a plan. An offer that is not answered goes after 30 days
   without a reminder (_chosen here_). Selection must not depend on having one,
   and the page says so.
10. **Words by profile.** "Spelare" and "tränare" come from the profile (ADR
    0073). For music the plan can point at works of the repertoire, for scouts
    at badges, each only where the group has the tool.
11. **How long.** As long as the person is a member, and 12 months after;
    nothing that is written longer than three years. The
    person can download it before that, also when they have left, and it is in
    "Download my data". The conversation is **closed when the person leaves and
    deleted with the plan** (_chosen here_: ADR 0047, decision 5, keeps other
    chats without a limit). A conversation that has been reported stays until
    the report is settled.

**The manifesto's four questions.** _Easier for the club, and it decides?_ What
was agreed is written down once, and the club and the team decide whether it is
used. _Open to everyone?_ Free, on the web and in the app, and a child without a
phone is not left out. _Safe?_ Decisions 4 to 9; a parent is always there. _Cheap
to run?_ Text and chat only: no running cost of its own.

**Consequences.**
- The club is the controller of plan and conversation. The DPIA says the
  legal basis and a lawyer confirms it, as health may be written about.
- The chat gets a kind whose members follow from something else than a group,
  and members who read from a day.
- The leaders' view of the training needs P3.25 part D.
- The first page where a leader's words about a child gather. Reports, access and
  retention are tested as strictly as for My training.

**Alternatives.**
- *A plan owned by the person across clubs.* The coach's words would then belong
  to nobody responsible for them, and clubs would read each other's.
- *A coach's file about the player.* Easier for frankness, and exactly what the
  law gives the person a right to read anyway.
- *Using "Skriv till ledarna".* It is the parent's and about anything; the player
  is not in it.
- *Scores per skill, with curves.* Compares children with numbers that look more
  exact than they are.

## As built: part A, the server (2026-12-29, migration 0210)

The approved DPIA decides where it differs from the decisions above (from 13 to
15 both say yes, from 16 the person alone). What was left open, all _chosen here_:

- **The switches have a table of their own**, `development_plan_switches`, and the
  team's is not a tool of the activity profile (decision 9 said it was). It has to
  know since when it is off, for the 90 days, and to be off until somebody
  turns it on. The whole function is behind `FEATURE_DEVELOPMENT_PLANS`, off
  until section 10 of the DPIA is done; off, every address answers 404.
- **"Leads the team" is a role in that very group** with
  `group.development_plans.lead`: coaches and team managers from the start. Not a
  role of the club, not owning the group, not leading the section above. The rule
  stands once in SQL (`app.development_plans_readable()`, which the policies of the
  tables ask on top of the club's isolation) and once in TypeScript
  (`developmentRights()`), and a test compares them.
- **Only `team`, `training_group`, `age_group` and `other`** groups, not archived.
- **From the 13th birthday until the person has said yes** the leaders read
  nothing and nobody writes. The person is asked once, by a notice. The same
  holds for a plan that waits for somebody else's yes.
- **A missing birth date is not an adult's.** Nothing can be started or agreed to
  before it is filled in (`development_plan_birth_date`), and a plan whose person loses
  it counts as not agreed: no leader reads it and nobody writes. The person and the
  parents or legal guardians read, download and can end it
  (`app.development_people()`, which unlike `app.training_people()` counts a ward
  without a birth date). An offer answers the leader as always; the notice goes to
  the guardians, or to the person when there are none.
- **An offer always gives the same answer**, also when the person has said no, ended
  a plan, or has one with another team. Nothing is sent to somebody who said no
  or ended a plan within 30 days. The leader sees their own offers for 30 days,
  without a status. Only a leader who can read the plan anyway hears that there is one.
- **Leaving the team ends that team's reading for good**, by a trigger. The person
  adds the new team themselves.
- **Ending** hides the plan at once and takes back the consent and the teams.
  Starting again within 30 days brings back what was written, with a new yes and
  a new choice of team.
- **Goals:** whoever decides (the person from 13, a guardian below) writes one that
  is active at once; everybody else proposes. Three active, ten proposed.
  Changing the words of an active goal is for those who decide. When somebody else
  than the proposer has changed the words, the goal says so from then on (`reworded`).
- **A follow-up can be changed or removed by its writer for 24 hours**, which a
  trigger holds as well. "By a guardian" is only for a child under 13: from 13
  guardians read, and write in the conversation (part B).
- **A programme under a goal** is one of the person's own. It is the person's,
  also in the plan: a leader's answer leaves it out without saying so, and a
  guardian of somebody from 13 sees only that there is one.
- **The workouts beside the plan are not in the plan's answer.** A leader's page asks
  `GET /groups/{groupId}/shared-workouts?personId=`, which gives what
  `app.shared_workouts()` gives and nothing else.
- **What a leader writes to a child follows the chat's rules**
  (`requireMayWriteToInTx`): a background check where the club asks for one, and
  nobody who is muted there.
- **The club's log says only that a switch was changed.** Audit events about a
  plan or an offer are recorded, and left out of the log the club's
  administrators read: they would tell who has one.
- **Notices** have fixed words and no names, and "something new" comes at most once a
  day for each plan and reader.
- **`chat_id`** came with part B, as did "Anmäl"; follow-ups on time, templates, works and
  badges with part C.
- **Merging duplicates:** where both have a plan in the same club, the kept person's
  stays and the other is deleted 12 months later. What a merged leader wrote keeps
  the name of the person it was written by.

## As built: part A, the web (2026-12-29)

Pages: `/me/development` and its `/new`, `/development-plans/{id}` with its goals and
exercises, `/groups/{id}/development-plans` and `/clubs/{id}/development-plans`. No
address of the API was missing or changed. _Chosen here_:

- **"Min utveckling" is a row in "Min profil"** (with the person's children as a choice at
  the top), only when there is something to show, and the page answers 404 otherwise. The
  user menu leaves it out: asking whether there is something would cost every page a
  request. The search of functions lists the club's switch only.
- **One line says who reads, before the first word**, and follows from the readers: with
  guardians among them, with none, or "if under 18" when a reader's name is
  hidden. The leader's own way to the names is the same button as the person's.
- **"Så här skriver du"** has two good and two bad examples about what one does, and
  for the person **"Behöver du prata med någon annan?"**: what is not for all readers has
  another place. The numbers follow the club's country (Sweden, Norway,
  else the European 116 111) and are texts, not settings.
- **The leader chooses whom to offer among all who take part**, also those who have a plan:
  leaving them out would make a list of the rest.
- **The training beside it** has no heading at all when there is nothing to show.
- **A child's missing birth date** is filled in by the club: the page says whom to ask.
  The registrar does it on the person's page (ADR 0057).
- **Help:** a page for the person and the parents, one for leaders ("Så här skriver
  du") and one for the club's switch.

## As built: part A, the app (2026-12-29)

The same as the web for the person, a guardian and a leader, in the same words
(`developmentPlans`), except the club's and the team's switches, which are on the web.
No address of the API was missing or changed. _Chosen here_:

- **"Min utveckling" stands under "Min familj"**, only when somebody has something to show;
  "Utvecklingsplaner" stands under "Hantera laget" for whoever leads that very team, only
  where the club and the team use plans. Both are asked for in the background.
- **The phone keeps the plan read last** and its follow-ups, encrypted as the rest of the
  account's cache: reading another plan removes the one before it. A 404 is an answer, so
  it empties what was kept. Without coverage the page says how old it is. All of it goes
  at logout.
- **A follow-up written without coverage waits in the outbox** with a `clientId`, so it is
  there once however often it is sent. One that is refused is back in the field with its
  words, unless the plan is not there for the writer any more: then nothing is kept.
  It is always the writer's own, never sent on behalf of a child.
- **Everything else needs the network and says so**: a yes, a no, a goal, a team, an end
  is never sent hours later.
- **A leader's draft is never on the phone**, nor in memory after the page, and the page
  does not show one whose 14 days are over.
- **The copy to take along** is a file that the phone's own sheet saves or sends, called
  `plan.txt`. It is deleted before the next copy, at the next start and at logout.
- **Screenshots are blocked** when somebody shown is protected, as elsewhere in the app.

## As built: part B, the conversation (2026-12-30, migration 0221)

`GET /development-plans/{id}/conversation` with its messages: write, change, take back,
report, and how far one has read. On the web a page of its own under the plan, in the app a
tab beside it. _Chosen here_:

- **Nobody is a member of it.** Decision 7 has members that follow the plan. Instead of
  rows that have to be kept right, who reads is worked out at every request, like the plan
  itself: `app.development_conversation_readers()` for one plan, which the notices and
  real-time events use, `app.development_conversations()` in the policies of the tables,
  and `developmentRights()` in the API. A test compares them for every person. So nobody can be
  forgotten in it, or left behind.
- **The day a leader reads from** is the later of when the person chose the team and when the
  leader's role in it began. It is worked out, not stored. Of the caller it is in the cached relationship set; a set
  cached before an upgrade has no day, and its leader reads nothing until it expires (ten
  minutes). A leader whose role is taken
  away and given back starts from the new day. The person and the guardians read all of it.
- **It is a chat in the database only** (`chats.kind` `development`), so that the safeguarding
  officers' cases, the two-person rule and mutes are the same. Lists of chats, search, the
  overview, joining, a manager's tools and the ordinary chat's endpoints do not have it. It is
  made with the first message.
- **Sealed**: the words, the goal it points at and as what it was written are one sealed
  text, earlier versions too. A chat's other messages are as before, and reading them asks
  nothing more of the database.
- **Closed for writing** when the plan is closed or waits for an answer, when somebody
  under 18 has no guardian in it, when no team is left, and when the club does not
  have the chat. The reason is said. Reading, taking back and reporting still work.
- **Taking back** hides the words from everybody in it; they are kept until the plan is
  deleted, for a report. A change keeps what stood before, for all to see, as in the chat.
- **"Anmäl"** is the chat's, with its reasons. An officer reads the conversation only when a
  second has agreed, as in the chat. An officer whom a report is about is not told, and neither sees nor
  confirms the case. Cases can be handled also when the club no longer has
  the chat (this holds for every chat).
- **At 18** the guardians stop reading by the rule itself. The daily job tells the person,
  once.
- **Notices** have the plan's fixed words, "something new", and come once until the reader has
  read further. No push settings of its own.
- **Deletion:** with the plan, and a message after three years; not while something in the
  conversation is reported and the case is open. A settled case stays, without the words.
- **Left out:** replies, reactions, names with @, "typing", files and film. What cannot
  be named with @ cannot leak a name either.
- **The app** asks for the conversation with the plan, so that it is there without coverage
  with the plan read last. A message written then waits in the outbox with a `clientId`; one
  that is refused is back in the field. Changing, taking back and reporting need the network.
- **The web** says how far one has read with JavaScript only: without it the count of new
  messages stays until one writes.

## As built: part C, follow-ups on time (2026-12-30, migration 0224)

A day for the next follow-up, templates that the club writes, and works and badges under a
goal: `PUT /development-plans/{id}/next-followup`, `GET …/followup-templates`,
`GET …/goal-choices` and `/clubs/{id}/development-followup-templates`. _Chosen here_:

- **One day at most, on the plan** (`next_on`), chosen, moved or taken away by whoever may
  write a follow-up: the person from 13, a guardian under 13, the leaders. From tomorrow to a
  year ahead, by the club's time. Choosing it tells nobody; all who read the plan see it.
- **One notice on the day**, with the plan's fixed words and its club: to the person, the guardians
  until 18 and the leaders of its teams. The daily job `development_plans:followup_days`
  (06:21 UTC) publishes `development_plan.followup_day` with IDs and the day, and the notice is
  made only if that is still the plan's day, the plan is open and agreed, and for those who read
  it at that moment. The day is in the notice's key, so it comes once.
- **Writing a follow-up takes the day away**, whoever writes it: it is done, and no notice comes. One
  about a day before the day was chosen (written without coverage and sent late) does not.
- **Nothing is late.** A day that has passed is not in any answer, and the job forgets it. No
  list, count or text says who has a day, had one or lacks one.
- **Templates belong to the club** and are written by whoever has its switch
  (`club.development_plans.configure`; no new permission): at most twenty, with a name and one to ten
  headings or questions. The page says not to ask for diagnoses, grades or comparisons;
  the server cannot tell. They are no personal data: not sealed, but kept out of the history.
- **A template is copied into the text field**, after what is written there. Nothing says
  afterwards that one was used, so changing or deleting it changes nothing. It is offered,
  never chosen beforehand.
- **Works and badges** (at most five of each) are those that the person sees now: works that
  the person's groups use, badges of the club when one of those groups uses badges. That is asked each time the
  plan is read, so one that is deleted, archived or out of sight is left out, and nothing
  says so. One that is only out of sight stays under the goal and comes back.
- **A leader chooses only among what the person has in the groups that leader leads**: the
  others would tell them what else the person does. What the person puts there is
  read by all who read the plan, as the goal's text is. Somebody else's badge is not shown:
  a badge under a goal says nothing about having it.
- **The app** has the templates with the plan read last, so a follow-up can begin with one without
  coverage. The day needs the network, as other choices do. The templates are written on the web.
- **Left out:** a day that comes back by itself, a reminder before the day, templates for
  goals, and the works' sheet music from the plan (the group's own page has it).
- **Known gap:** the nightly clean-up asks every plan whether its time is over ([issue 67](https://github.com/SweRavn/Laganda/issues/67)).
