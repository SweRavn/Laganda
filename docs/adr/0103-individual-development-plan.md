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
