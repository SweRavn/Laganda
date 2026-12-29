# 0100 — Training programmes: sessions somebody writes for themselves, a friend, a player or a team

**Status:** Accepted (2026-12-29: the maintainer asked for the four uses below
and accepted the proposals). Nothing is built from it before "My training"'s
DPIA covers it, and decision 6 is turned on only when a lawyer has answered.

**Context.** "My training" (ADR 0082) keeps what somebody has done. The
maintainer wants it to say what to do, too, shown with pictures or film and
written with the same formatting as the rest of the product:

- rehabilitation led by a coach or a physiotherapist in the club;
- friends who share sessions they do together;
- a coach who gives the whole team a programme for a holiday;
- for older users, following one's development in more detail in running, gym,
  cycling, swimming and skiing.

What exists: the training library has exercises with formatted text, pictures
and links to films, versions and rights, for a club's leaders (ADR 0078); a
gym session has exercises with sets (part C); a leader may suggest **one**
session (ADR 0082, decision 5); film from a phone is received, cleaned and
shown by our own server (ADR 0090, part A). "Programme" is taken in the code by
cups and camps (ADR 0054), so these are `training_programmes`, "träningsprogram".

**Decision.**

1. **One kind of thing, three ways to share it.** A programme is a title, a
   text and up to 60 sessions in order, each with exercises (how many sets,
   times, weight, seconds or distance), and optionally a week or a day. The
   person who writes it owns it. It is kept for oneself, or given to a friend,
   a person in a team one leads, or a whole team. A leader may also save it in
   the club's training library, where its exercises come from.
2. **Showing an exercise.** Text in the shared Markdown subset with the shared
   editor, up to 8 pictures, up to 3 films of at most 2 minutes, and links to
   films elsewhere as today. Pictures and films pass the existing processing:
   place, time and device are removed, and viruses looked for. Films have no
   sound unless it is chosen. They are backed up as pictures are (decided
   2026-12-29), unlike films of a team's training (ADR 0090), so they are kept
   in the files bucket: one that is taken away is gone from Laganda at once,
   and from the locked copy when its retention ends (at least 35 days).
3. **Who may be seen in them.** Oneself, or an adult who has said yes.
   Somebody under 18 may keep pictures and films of themselves, and does not
   share them (as ADR 0082, decision 18). A person who "must not be filmed" is
   not filmed here either.
4. **A programme is an offer.** It appears as "Program från Erik" with "Lägg
   till" and "Inte nu". No deadline, no reminder and no list of who did not do
   it. Whoever gave it sees how many of a team added it, never who, and results
   only from those who share theirs (ADR 0082, decision 4).
5. **For one person: only the two of them.** A programme for one person can
   say something about their health by existing. It is therefore seen by the
   one who wrote it and the one who got it, and for somebody under 18 by the
   guardians: not by other leaders, managers or the operator. Its text is
   sealed as the note is. Nobody is asked why it is needed, there is no field
   for a diagnosis, and the page asks the writer not to write one.
6. **Not a medical record.** A physiotherapist who treats somebody
   has a duty to keep records in a system made for that. Laganda holds the
   exercises, not the treatment, and says so where a programme is written for
   one person. The club decides which leaders may write one for a single
   person, off from the start.
7. **Adults and children.** An adult who writes to somebody under 18 needs the
   same background check as in the chat, and the guardians see the programme
   (ADR 0047). Friends as in part E: from 13, in one's own teams.
8. **Development in detail, from 16** (changes ADR 0082's decision 10). Whoever turns it on for themselves sees best times and distances, the
   heaviest sets, pace and climb over months, splits and intervals, per form of
   training. Cycling becomes a form. Still no calories, body weight, verdicts
   or comparison with others, and nobody else is told that it is on. Under 16
   everything stays as in part A and C.
9. **What is given is a copy.** Changing the programme gives those who have it
   "Det finns en nyare version"; what they have done stays as it was. Taking it
   back removes it from those who have not started, and its pictures and films
   for all.

**The manifesto's four questions.** _Easier for the club, and it decides?_ A
coach gives a holiday programme in one place; the club decides whether
programmes for single persons exist. _Open to everyone?_ Free, on the web and
in the app, films with a text beside them. _Safe?_ Decisions 3 to 7. _Cheap to
run?_ Films cost storage: at most 2 minutes and 50 MB each after processing,
counted in the club's space for a club's programme, and with a limit of its own
(1 GB) for a person's.

**Consequences.** Three people share responsibility for one text, so the DPIA
has to say who the controller is: whoever runs the server for a person's own
programme, the club for one that is written for its team or by its leader. A
lawyer answers decision 6 before it is turned on.

**Alternatives.** *Only links to films elsewhere:* sends children to video
sites. *Files in the group's folder:* no sets to tick off, no "last time".
*Letting leaders see who has done it:* makes an offer into a duty.
