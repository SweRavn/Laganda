# DPIA: my training (P3.25)

**Status: approved by the maintainer on 2026-12-28 for the hosted service**
(section 9). The function stays off (`/ops/features`,
`FEATURE_MY_TRAINING`) until the conditions in
section 10 are met. Whoever runs a server of their own approves their own
version.

Data protection impact assessment (GDPR Art. 35) for "Min träning" (ADR
0082). It covers **part A** as built (part C, exercises and sets: section 11): workouts written by hand, beside the
sessions of one's clubs. Tracking and maps (part B), sharing with leaders
(D), friends (E) and routes (F) each need this document extended first
(section 8).

**Who it is for.** Unlike the rest of the product, no club decides about this
data: it belongs to the person. **Whoever runs the server is the controller**
(`gdpr.md`), for the hosted service its operator, for a self-hosted server
the organisation that runs it. It is not legal advice; a lawyer reviews the
hosted service's version before it is turned on.

## 1. Why a DPIA

Three criteria of the EDPB guidelines are met: **special categories** (how a
workout felt, pulse and a note can say something about health), **vulnerable
data subjects** (many users are children), and **large scale** when every
member of every club can use it.

## 2. The processing

| | |
|---|---|
| Purpose | One overview of the person's own training. Nothing else: no statistics, no selection, no advertising, no comparison with others. |
| Data subjects | Everyone with an account who says yes; children whose guardian says yes. |
| Data | Form of training, start and time zone, duration, distance, climb, pool length, lengths and stroke; and only if the person writes it: a name, a note, how it felt, average pulse. Which club session it is a result of. The consent: which text, when, by whom. |
| Not collected | Position, routes, weight, calories, a form score, data from other services. |
| Read, not copied | The trainings and matches the person took part in (attendance, or an answer of yes where nobody marked it), from the clubs' own tables, only for the person's own page. |
| Recipients | The person; for somebody under 18 their parents and legal guardians. No leader, club, other member or operator of the console. No other company. |
| Storage | The server's database (encrypted disks and backups); the app's encrypted store on the phone. |
| Kept | Until the consent is taken back, the workout is deleted or the person is erased. Backups up to 12 months, as all data (ADR 0014), with the deletion applied again after a restore. |

## 3. Legal basis

Explicit consent (Art. 6(1)(a) and 9(2)(a)), asked for on the first visit,
before anything is stored. The text is versioned (`consentTexts.my_training`)
and the row says which version was agreed to.

| Age | Who consents | What a guardian does |
|---|---|---|
| Under 13 | A parent or legal guardian (Art. 8; Swedish act 2018:218, chapter 2, section 4) | Reads, adds, changes, takes the consent back. The child may also write, once a guardian has said yes |
| 13–17 | The person | Reads the workouts **without how they felt, the pulse and the note**; changes nothing |
| 18 and over | The person | Nothing: access ends on the birthday |

Without a birth date nobody knows who decides, so no yes is taken (to the tool,
to sharing, to a programme for one person) until it is filled in.

Taking the consent back is as easy as giving it: on the same page, with a
link to the export first. It deletes every workout at once.

## 4. Necessity and proportionality

| Question | Answer |
|---|---|
| Why store pulse and feeling at all? | Part of what a training diary is. Voluntary, folded away in the form, never needed, sealed. |
| Why may guardians read a teenager's workouts? | Parents are responsible until 18, and seeing how much a child trains protects against overtraining. Against it: a teenager's private life (CRC Art. 16). How it felt, the pulse and the note are therefore the teenager's own: what says something about health stays with them. The page says before anything is written that guardians can see the rest. |
| Why no reading by the coach? | Not needed for the purpose. Sharing by the person's own choice is part D, with its own assessment. |
| Minimisation | Only day and time are required. No figures that judge (ADR 0082, decision 10). |
| Transparency | The first page says in plain words what is kept and who sees it; every workout says who can see it; a help page in each language. |
| Rights | Access and portability: in "Download my data". Rectification and erasure: the person changes and deletes, at once. |

## 5. Risks

Likelihood and severity before the measures (L: low, M: medium, H: high).

| # | Risk to the data subjects | L | S |
|---|---|---|---|
| R1 | A coach or club reads what somebody does or feels and uses it when picking a team | M | H |
| R2 | A breach exposes health data, also children's | L | H |
| R3 | A guardian's reading makes a teenager hide or stop training | M | M |
| R4 | The times of regular workouts reveal habits and when a home is empty | L | M |
| R5 | Somebody feels they must use it, or must share | M | M |
| R6 | Figures feed an unhealthy focus on performance, above all among the young | M | H |
| R7 | Whoever runs the server looks at the data | L | H |
| R8 | Merging duplicate people gives somebody another person's workouts | L | H |

## 6. Measures

| Risk | Measures |
|---|---|
| R1 | No permission, role or console capability opens a workout; row-level security lets only the person and a child's guardians in; a test walks every address as leader, club manager, relative, other member and operator. A workout never changes attendance or statistics, and the club is not told that the tool is used. |
| R2 | Name, note, feeling and pulse are encrypted at field level; nothing of a workout is in logs, notices or the record history (which says only that a row changed); encrypted disks and backups. |
| R3 | Feeling, pulse and note are hidden from guardians from 13; the page says who sees what before the first workout. |
| R4 | The same as R1 and R2; no position in part A. |
| R5 | Off until the person says yes; no reminder and no sign to anyone that somebody has not; sharing does not exist in part A. |
| R6 | No calories, weight, goals set by others, rankings or comparisons. |
| R7 | The console has no page for it, and support access to a club does not reach it. Somebody with the database and the encryption key can still read everything: this remains, and is handled by the rules for operators (`security.md`). |
| R8 | A merge is audited and can be undone, which moves the workouts back; the seal does not depend on the person, so nothing is lost. |

## 7. Residual risk

R2 and R7 stay high in severity but low in likelihood; the others are low to
medium. The draft's view is that the residual risk is not high and that prior
consultation (Art. 36) is not needed for part A. That is the approver's to
decide.

## 8. Before other parts are turned on

- **B, tracking and maps:** position data, homes, the phone's store, the map.
- **D, leaders:** what is shared per team and kind, power between coach and
  player (section 13); children's maps with part B.
- **E, friends:** contact between children, comments and reports (section 14).
- **F, routes:** the line others see, pictures of people.

## 9. Decision

| Question | Decided |
|---|---|
| May guardians read the workouts of a child aged 13–17? | Yes: what, when, how far and how long. How it felt, the pulse and the note are the teenager's own. |
| May a guardian stop the tool for a child aged 13–17? | No. From 13 the person decides, as for the consent itself. |
| How long are the clubs' sessions shown? | As long as the attendance exists, as the club has set: 12 months after the session unless it has chosen longer. No copy is kept for this page; one's own workouts stay. |

| | |
|---|---|
| Controller | Whoever runs the server |
| Decision and date | Approved with the measures above, 2026-12-28, by the maintainer |
| Reviewed by | A lawyer: remains (section 10) |
| Next review | Before part B, D, E or F, or at the latest 2027-12-28 |

## 10. Before it is turned on

1. The terms and the privacy notice say that whoever runs the server is the
   controller of this data, in a new version.
2. A lawyer has read this document, the consent text and that version, and
   said whether a data protection officer is needed.

## 11. Part C, exercises and sets

**Status: approved by the maintainer on 2026-12-29 for the hosted service**,
with the measures below. The approval in section 9 covers part A. Part C is
built and stays off with the rest (`FEATURE_MY_TRAINING`).

**What is new.** For a workout at the gym: which exercises, and for each set how
many times, with what weight on the bar and for how long. "Weight" in section
2's "not collected" is the person's body weight, which is still not asked for.
Purpose, legal basis, recipients and how long it is kept are those of part A.

**What sets mean for the person.** Weights and times over months show strength,
and also injury, illness and pregnancy, when they fall or stop. A name that the
person writes can say it outright ("rehab after the operation"). They are
therefore treated as data that can concern health, on the same explicit consent.

| Risk | Measures |
|---|---|
| R1 | As in part A: no club, leader or operator reads them. That an exercise comes from a club's library is not told to the club, and gives it no access. |
| R2 | Names are sealed. The numbers are not, as distance and time are not. The key that finds the same exercise again is a hash that cannot be made without the server's secret; it is made of the person too, so that the same name of two people looks different. Somebody who reads the database without the secret can see that one person did the same exercise twice, but not which. |
| R3 | From 13 a guardian sees the sets, but of the names only those from a training library. |
| R6 | No records, no estimated maximum, no goals, no comparison with others. The page of an exercise shows what was done each time. |
| R8 | A merge moves the exercises with their workout, and undoing it moves them back. The same exercise of the two is then listed twice. |

New on the phone: a session that goes on is kept in the account's encrypted
store until it is saved, thrown away, the consent is taken back or the person
logs out.

**The consent text. Decided 2026-12-28: version 2**, before anybody had agreed to
version 1. It names exercises, sets and weights beside time and distance, says
that they too can say something about health, and that guardians do not see the
names of exercises that the child wrote from the age of 13. Version 1 stays in
the catalogue as history. Version 3 has replaced it (section 12).

**Before it is turned on, beside section 10:** the lawyer (section 10, point 2) reads the consent text, now version 4 (part D).

## 12. Training programmes (P3.38, parts A to C)

**Status: approved by the maintainer on 2026-12-29 for the hosted service**,
with T1 to T4 below. It covers programmes somebody writes for themselves (part A)
and programmes that are given: by a leader to a team or to one person (B), and
between friends (C). It does **not** cover showing one's results to a leader
or a friend, which are parts D and E of "My training", nor development in
detail (part D of P3.38). Each of those extends this document first.

**What is new.** Sessions planned ahead, with exercises described in text,
pictures and short films (ADR 0100). Three things change compared with parts A
and C of "My training":

- there can be **recognisable people** in what is stored, also children;
- one person's text reaches another, also from an **adult to a child**;
- a programme for one person can say something about **health** by existing.

### Who is responsible

| Programme | Controller | Basis |
|---|---|---|
| One's own, or to a friend | Whoever runs the server | The consent of "My training", in a new version that names pictures, films and programmes |
| From a leader to a team | The club | Legitimate interest: the same task as a training plan. What the person then does with it is their own, on their own consent |
| From a leader to one person | The club | The person's explicit consent (Art. 9(2)(a)), given when they add it; a guardian's under 13. Before that the leader has written something that nobody has asked for, so an offer that is not answered is deleted after 30 days |

A lawyer confirms the last row, and that the club is not taken to provide health
care (ADR 0100, decision 6).

### Who sees what

| | The writer | The one it is for | Guardians, child under 13 | Guardians, 13–17 | Others |
|---|---|---|---|---|---|
| One's own | Everything | – | Everything | That there is one, as "Eget program": not its name, text, pictures or films | Nobody |
| To a team | Everything, and how many added it | Everything | Everything | Everything | The team's leaders; managers as for the club's training library |
| To one person | Everything, and whether it was added | Everything | Everything | Everything | Nobody: no other leader, manager or operator |
| To a friend | Everything | Everything | No friends under 13 | Everything, as in part E | Nobody |

### Risks and measures

Numbers continue from section 5.

| # | Risk | L | S | Measures |
|---|---|---|---|---|
| R9 | A programme for one person reveals an injury or illness | M | H | Only the two of them, and guardians. Title and text sealed. No field for a diagnosis, and the page asks not to write one. The notice says "Du har fått ett träningsprogram", never which or why. The club decides who may write one; off from the start |
| R10 | An adult uses programmes to reach a child in private | L | H | The same background check as in the chat. Guardians see all of it, and are told when it comes. No answers or comments in a programme: talking happens in the chat, with its rules |
| R11 | Pictures or films of a child spread | L | H | Somebody under 18 cannot share a programme that has a picture or film of their own. Under 13 a guardian adds them. Nobody can download a film; links last minutes. A telephone can always film a screen: this remains |
| R12 | Somebody is filmed who has not agreed | M | M | Before each upload: "Bara jag, eller en vuxen som har sagt ja". Whoever is in it, or a guardian, can have it taken away through the club or the operator. Hidden at once, before anybody has judged it. A person who "must not be filmed" is named in the reminder as a rule, never by name |
| R13 | A film says where and when somebody was | M | M | Place, time and device are removed. No sound unless it is chosen |
| R14 | Unsuitable or illegal content is given to others | L | H | Everything given has "Anmäl": hidden at once for everyone but whoever judges it. Reports about a leader do not go to that leader. Viruses are looked for |
| R15 | An offer is felt as an order, or rehab as a duty | M | M | No deadline, reminder or list of who did not. The leader sees a number for a team, and no number under five |
| R16 | Wrong exercises make an injury worse | L | H | Who wrote it and when is always shown. The page says that it is not health care and to stop when it hurts. The club chooses who may write for one person |
| R17 | What was taken away lives on in backups | M | L | Hidden and deleted at once in Laganda; the locked copies end with their retention: at least 35 days, and at least 66 in the write-only copy. After a restore, erased people are erased again before anybody can log in. A single picture or film that was taken away stays away too: the list of the IDs taken away (`privacy.training_media_ledger`) is kept beside the deletion ledger for 13 months and applied again (built) |

### How long

| What | Kept |
|---|---|
| One's own | Until it is deleted, the consent is taken back or the person is erased |
| Given and added | The person keeps their copy, also when the leader has left. The one who gave it takes back pictures and films for all |
| Given to one person, for the writer | Until the writer stops leading a group the person is in, at most 12 months after the last session: then only the person has it |
| Not answered | 30 days for one person, 12 months for a team |
| Pictures and films nobody uses | 7 days |

### Residual risk

R9, R10 and R11 stay high in severity but low in likelihood with the measures.
The draft's view is that the residual risk is not high and that prior
consultation (Art. 36) is not needed. That is the approver's to decide.

### Decided

| # | Question | Decided |
|---|---|---|
| T1 | What do guardians of 13–17 see of a programme the child wrote? | Only that there is one, as for the names of own exercises. What others give the child they see in full |
| T2 | May somebody under 13 add pictures and films of themselves? | No, a guardian does it |
| T3 | May the leader who wrote for one person go on reading it? | While they lead a group the person is in, at most 12 months after the last session |
| T4 | Does a team's leader see how many added a programme? | Yes, from five people; never who |

### Built (part A)

One's own programmes are built, switched off with the rest. **The consent text
is version 3**, written before anybody had agreed to version 1 or 2, which stay
in the catalogue as history: it names programmes with texts, pictures and short
films that the person may be in, that a guardian of somebody from 13 sees only
that there are programmes, and that they go when the consent is taken back. The
API took a consent to version 3 only, until version 4 (section 13) replaced it.

The operators set how much is kept: 25 MB for a film of two minutes, 250 MB for
a person and 50 GB in all from the start. They see how much everybody's files
take together, never whose they are. A lower limit deletes nothing.

"Download my data" has the programmes with their pictures and films. In a
guardian's file of a child from 13 it says only that there are some.

**Before it is turned on, beside section 10:** the consent text (now
version 4), which the lawyer reads with this section; the function in the
clubs' list of those that need an assessment, for programmes to one person.

### Built (part B: the server)

- **Off from the start, twice**: the club turns on programmes for one person
  (with an assessment, `person_programmes`), and gives the permission to the
  roles it chooses. No role has it before that.
- "Leads the team" is a role in that very group, as in section 13. The writer of
  one for one person reads it through the same group as they wrote it in.
- **Who may find one for one person** is asked again at every request, in the
  database and in the API. Another leader, a manager, an operator and a
  relative get the same answer as for one that never was. The events in the
  audit log about it are not in the club's log.
- **T3 is counted from what is planned**, 12 months after the last planned
  week. What was done would tell the leader when the person trained.
- **The person's copy never changes by itself.** They are told that there is a
  newer one, and choose. They cannot change it, since the leader's name is on it.
- **Deleting the copy takes the consent back**: the leader's is deleted too.
- A guardian's consent at 12 goes on after the 13th birthday, when the child
  reads, and may delete, what was added. The guardians go on reading it, as in
  the table.
- **A report hides** the leader's, every copy and the pictures, for the leader
  too, until it is judged. Nothing of it can be deleted meanwhile. Somebody
  reported who is the club's only officer never finds that there is a report;
  it stays hidden until the club names another (as in section 13).
- Somebody in a picture who cannot open the programme asks the club, whose
  managers and leaders can report a team's. The operator has no function for it
  in the console: that part of R12 is not built.
- Left: the pages on the web and in the app, the maintainer's and the lawyer's
  reading of the consent text (`consentTexts.person_programme`, version 1), and
  an addition to the privacy notice.

### Between friends (part C)

**Status: K1 to K7 approved by the maintainer on 2026-12-31 for the hosted
service.** The tables above were approved before the friends (section 14) were settled. This says how the two fit together. The
rules in section 14 about who can be friends hold at every request.
The consent text (`consentTexts.training_friends.v2`) and the addition to the
privacy notice were approved by the maintainer on 2027-01-01.

| # | Question | Decided |
|---|---|---|
| K1 | Does the giver see whether the friend added it? | No. An offer that is not answered, or answered with "Inte nu", looks the same and is deleted after 30 days |
| K2 | What happens when the friendship ends or the consent is taken back? | Offers go at once. A copy that was added stays with its text, without the giver's name, pictures and films |
| K3 | May somebody under 18 give a programme with pictures or films? | The programme, but without its pictures and films. The page says so before |
| K4 | What do guardians of 13–17 read? | All that is given and got, on both sides. A programme the child keeps for themselves is still only "Eget program" to them (T1) |
| K5 | May a programme from a leader or a friend be given further? | No. Only what one has written oneself |
| K6 | Who handles a report? | As for a comment (V6), and whoever handles it reads the programme, as it cannot be judged otherwise. It is hidden for both until then, also a copy |
| K7 | How much can be given? | Ten a day, and ten at a time to the same friend. The notice says that a friend has given a programme, never which or who |

The consent text for friends says today that programmes, pictures and films are
never shown to friends. It gets a version 2, which says that only what one
gives oneself is. Nobody has agreed to version 1, as friends have never been
turned on.

## 13. Sharing with leaders (P3.25, part D)

**Status: approved by the maintainer on 2026-12-29 for the hosted service**,
with D1 to D6 below. It covers showing workouts to the leaders of a team, their
comments, and tips to a team. It does **not** cover maps: there is no position
before part B, and the line others see (ADR 0082, decision 14) gets its own
assessment with it. Nor does it cover friends (part E).

**What is new.** Until now nobody but the person and a child's guardians has
read a workout. Now a leader may, when the person chooses it. The leader also
picks the team for the next match, and often has a child in front of them.

### Who is responsible

Whoever runs the server is the controller of the workouts, as before. The club
is the controller of what its leaders do with what they see, and of comments
and tips they write in its name. The club therefore turns the function on for
itself, off from the start, with its own assessment in the list of functions
that need one. The basis for sharing is the person's explicit consent (Art.
9(2)(a)), given for each team. A lawyer confirms the division.

### What is shared

| Kind | From the start, once a team is chosen |
|---|---|
| Form, day, distance, time and pace | On: this is what sharing a workout means |
| Sets and weights | On; exercises the person named themselves are shown as "Egen övning" |
| Names of one's own exercises | Off |
| Splits and climb | Off |
| Pulse; how it felt | Off, a switch each, and asked once more |
| The note | Never |
| Sessions with another club | Never |
| Programmes, pictures and films of one's own | Never |

For each team the person chooses none, those shared one at a time, or all.

### Who sees what

| | Under 13 | 13–17 | 18 and over |
|---|---|---|---|
| Who chooses | A guardian | The person | The person |
| Guardians see | Everything | Which teams and which kinds are shared; the workouts as in section 9; every comment by an adult | Nothing |
| Leaders see | The kinds chosen, while they lead that team and the person is in it | The same | The same |

Club managers, other leaders and operators see nothing. A leader who has been
given the role later sees what is shared with the team; the person's page names
who they are now, and the person is told when somebody new gets it.

### Risks and measures

| # | Risk | L | S | Measures |
|---|---|---|---|---|
| R18 | The person shares because the coach expects it, so that the consent is not free | M | H | A leader cannot ask through Laganda, and is never told who has not shared or that a kind is left out. No reminder. The page says "Du behöver inte dela. Det påverkar inte uttagningar", and the leader's says that selection must not depend on it. That a coach asks in the hall, and can work out who is missing from the list, remains |
| R19 | Pulse, how it felt or falling weights show an illness, an injury or a pregnancy | M | H | Off, asked separately and changed for one workout at a time. No curves, averages or warnings about a player made for the leader |
| R20 | The coach compares players and picks or pushes by it | M | M | One person at a time, or the newest first. No sorting by figures, no totals, no comparison and no file to download. A screenshot remains |
| R21 | An adult uses comments to reach a child in private | L | H | The same background check as in the chat. Guardians see every comment, and are told. Everything has "Anmäl"; a report does not go to the one it is about |
| R22 | Somebody keeps reading after they should | M | H | Asked at every request: sharing stopped, the person or the leader gone from the team, or the club turning the function off, ends it at once. Nothing is copied to the club |
| R23 | More is shared than the person thought | M | M | "Så här ser tränaren det" before the choice is saved. Sharing starts with workouts from that day; older ones only by an extra choice. Every workout says who sees it |
| R24 | A tip becomes a duty | M | M | No deadline or reminder. The leader sees how many did it, from five people, never who, apart from those who share |

### How long

A share lasts until it is stopped, or the person or the team's membership ends.
At 13 the guardian's choices stop and the person is asked anew; at 18 the
guardians' access ends. A comment is kept with the workout and deleted with it;
the person may remove any comment on their own workout. A tip is kept for 12
months after its last day.

### Residual risk

R18 is the one that technology does not solve: the likelihood stays medium and
the severity falls to medium, since nothing in Laganda shows a refusal. The
others are low or medium. The draft's view is that the residual risk is not
high and that prior consultation (Art. 36) is not needed.

### Decided

| # | Question | Decided |
|---|---|---|
| D1 | May somebody aged 13–17 share pulse and how it felt with the coach, though the guardians do not see them? | Yes, as decided for all tracked data. The guardians see that the kind is shared and with which team, not what it says |
| D2 | Does "share all" include workouts from before? | No, from the day it is chosen; older ones by an extra choice |
| D3 | Are exercises that the person named shown to the coach? | As "Egen övning", until the person turns the names on |
| D4 | Does the club have to turn the function on? | Yes, off from the start |
| D5 | Is the person told when a new leader gets to see what they share? | Yes, by a notice without details |
| D6 | Does the choice end at 13? | Yes, the guardian's choices stop, and the person chooses anew |

### Built (the server; the web and the app the same day)

- **The consent text is version 4**, written before anybody had agreed to an
  earlier one: version 3 said that only the person and a child's guardians can
  read, which is not so once there is something to choose. The API takes a consent to version 4 only.
  Sharing with a team has a text of its own, and the choice keeps which
  text, who chose and when. The maintainer approved both texts, and what the
  privacy notice says about sharing, on 2026-12-29. The lawyer reads them too.
- "Leads the team" is a role in that very group that plans its activities.
  Club managers, owners of the group and leaders of a section above read nothing.
- **A session with another club is never shared**, as decided above: neither by
  "all" nor by choosing that one workout. The page says so to the person; the
  leaders get nothing that hints at it, and comments they wrote before it was
  known are no longer readable to them. The workout remembers which club's
  session it was, also when the session is deleted. A session with the team's
  own club is shown as a plain workout.
- The privacy notice (`/privacy`, "What we keep") says that one can choose to
  show workouts, who chooses for a child, and what the leaders never see.
- A share ends for good when the person leaves the team, and is chosen anew by
  whoever comes back.
- A reported comment goes to those who handle safeguarding in the club. A club
  whose only such person is the one it is about has nobody to read it until
  another is appointed. The club's managers are told that a report waits, and
  nothing about it (ADR 0047, amendment 2026-12-30), as for reports in the chat.

## 14. Friends (P3.25, part E)

**Status: approved by the maintainer on 2026-12-31 for the hosted service**,
with V1 to V8 below. It covers friends who see each
other's workouts, say "Heja!" and comment. It does **not** cover maps (no
position before part B; a child's map never reaches friends), nor programmes
between friends (section 12 covers those; they are built after this part).

**What is new.** Workouts reach somebody who has no task in a club, and people
who may share no club at all. Children can write to children. Nobody at a club
has chosen the function or watches over it.

### Who is responsible

Whoever runs the server is the controller, also of the comments. No club is
involved, except that a report about something a child wrote or got goes to
the club of the team the two have in common, which handles it as it handles
reports in its chat. The basis is explicit consent (Art. 9(2)(a)) with a text
of its own (`consentTexts.training_friends`), asked for before the first friend.
A lawyer confirms both.

### Who can be friends

| | Under 13 | 13–17 | 18 and over |
|---|---|---|---|
| With whom | Nobody | Others aged 13–17 in a team both take part in | Others aged 18 and over |
| How | – | Asking in the team, or a code; the rule about the team holds for both | Asking in a team, or a code |
| Guardians see | – | Who the friends are, what is shared, every comment and "Heja!" | Nothing |

Both must say yes: one by asking or showing the code, the other by answering or
using it. Without a birth date there are no friends. Nobody can ask somebody
with protected identity, who may show a code of their own. There is no search,
no suggestion, no public profile and no list of a friend's friends. The rules
are asked at every request, not only when the friendship is made.

### What friends see

Form, day, distance, time, pace, climb, and sets with weights, where an
exercise the person named is "Egen övning". **Never** pulse, how it felt, the
note, the workout's name, the time of day, a session with a club, programmes,
pictures or films. The person chooses, for all friends together: none, those
shared one at a time, or all from that day; and can leave out any workout.
Being friends shares nothing until that is chosen.

### Risks and measures

| # | Risk | L | S | Measures |
|---|---|---|---|---|
| R25 | An adult reaches a child as a "friend" | L | H | Never a friendship between somebody under 18 and an adult, also when the friend turns 18. Children only within a team in common. No birth date, no friends. A birth date that is wrong remains; the club can correct it |
| R26 | Children hurt or press each other in comments | M | H | Guardians on both sides read everything, and the page says so where one writes. "Anmäl" goes to the club's safeguarding officers and hides the comment at once. One's own workout: one can remove any comment. A friend is removed in one step, without telling them |
| R27 | Somebody is asked again and again, or feels they must say yes | M | M | A no is not told. After a no or an ended friendship the same person cannot ask again for 90 days. At most ten questions a day. No reminder |
| R28 | Habits, or that somebody is away or ill, are read from what they share | M | M | Never the time of day or a place. No sign that something is left out or that sharing has stopped |
| R29 | Friends compare, and it feeds an unhealthy focus on performance | M | H | No lists by figures, sums, streaks or challenges. "Heja!" has no number shown to others than the workout's owner and a child's guardians |
| R30 | A code or link spreads | L | M | Works once and for 24 hours; a new one ends the old. Whoever made it is told that it was used, and by whom |
| R31 | Being friends reveals somebody with protected identity | L | H | They cannot be asked, and are not in the list one asks from. The question says before a code is made that the friend sees the name |
| R32 | Nobody handles what adults write to each other | L | M | A report hides the comment at once. It goes to those who moderate for whoever runs the server, who see the comment and its author and never the workout |

### How long

A friendship lasts until one of them ends it, takes back the consent, or the rule about age
or team no longer holds; what rests because no team is in common is deleted
after 30 days. An unanswered question is deleted after 14 days. A
comment and a "Heja!" are deleted with the workout, and with their author's
account; the author can delete their own at any time. When a friendship ends, neither reads the other's
workouts from the next request, and what the friend wrote goes with it. A closed report is kept for 12 months.

### Residual risk

R26 and R29 are what remains: children can be unkind in a comment as in any
chat, and will compare. The likelihood falls to low or medium with guardians
reading. The draft's view is that the residual risk is not high and that prior
consultation (Art. 36) is not needed.

### Decided

| # | Question | Decided |
|---|---|---|
| V1 | May somebody under 18 be friends with an adult? | No, never. The friendship ends when one of them turns 18, also between team mates |
| V2 | What happens when two under 18 no longer have a team in common? | It rests at once, and is deleted after 30 days if they have not got one again |
| V3 | May friends see pulse and how it felt? | No, never. Only the coach can be given them |
| V4 | Are workouts that are the result of a club's session shown to friends? | No, as they are not shown to another club's leaders |
| V5 | Do guardians of 13–17 read what the friends write? | Yes, on both sides; the friends are told so before they write |
| V6 | Who handles a report? | With somebody under 18: the safeguarding officers of the club they have in common. Between adults: those who moderate for whoever runs the server |
| V7 | Can the same person ask again? | Not for 90 days after a no or an ended friendship; a code always works, since it is shown on purpose |
| V8 | Is there a switch for the club? | No. It is the person's, not the club's; whoever runs the server can turn it off for everyone |

The maintainer approved the consent text (`consentTexts.training_friends.v1`) and
what the privacy notice says about friends on 2026-12-31. The lawyer reads both
before the function is turned on.

## 15. Development in detail (P3.38, part D)

**Status: approved by the maintainer on 2027-01-02 for the hosted service**,
with N1 to N7 and the three texts below. It covers what somebody from 16 may turn on for themselves (ADR 0100, decision 8): best
times and distances, the heaviest sets, pace and climb over months, splits and
intervals, and cycling as a form of training. It does **not** cover position:
splits measured by the phone come with part B, which extends this document
first.

**What is new.** Almost no new data, but a new use of what is there. Until now
each workout stood for itself and nothing was worked out across them, which is
what measure R6 rests on. Figures over months say more than the workouts one by
one: when somebody was ill, injured, pregnant or stopped. They can also feed
the focus on performance that R6 is about.

### What is worked out, and from what

| Shown | From | Where |
|---|---|---|
| The longest distance, and the shortest time for the usual distances of the form | Distance and time, as written | The form's page |
| The heaviest set of an exercise, and the most times with a weight | The sets | The exercise's page, which lists them already |
| Pace or speed, distance and climb, month by month | Distance, time and climb | The form's page |
| Splits and intervals of one workout | New: written by hand, as rows of a distance or a time, at most 100 | The workout |

A time for a distance counts only when the whole workout was that distance, or
when a split or an interval was. Nothing is estimated: no possible maximum, no
predicted time.

**Worked out when the page is opened, and never stored.** New in the database
are only the person's choice and when it was made, and the splits, which are
part of the workout and deleted with it.

Legal basis, controller and how long it is kept are those of the workouts
(section 3), with a yes of its own when it is turned on.

### Who sees what

| | Under 16 | 16–17 | 18 and over |
|---|---|---|---|
| Can turn it on | Nobody, not a guardian either | The person | The person |
| Guardians see | – | The workouts as before, with their splits. Not that it is on, nor the figures over time | Nothing |
| Leaders see | – | Never the figures over time. Splits of a workout only if the person shares that kind (section 13) | The same |
| Friends see | – | Neither | Neither |

Splits can be written in any workout, also by somebody under 16: they are what
was done, as distance and time are.

### Risks and measures

| # | Risk | L | S | Measures |
|---|---|---|---|---|
| R33 | Figures over time feed an unhealthy focus on performance, overtraining or an eating disorder | M | H | From 16, off until the person turns it on, and never suggested. No calories, body weight, body measures or "form". No goals, streaks, badges or notices, and nothing that says that a record was set or that it was long ago. The page where it is turned on says in plain words when it is a good idea to turn it off |
| R34 | A falling curve tells the person, or somebody looking at the screen, of an illness, an injury or a pregnancy | M | M | Month by month and never day by day. A month without training is a gap, not a zero. No colour, arrow or word for better or worse. Not on the overview: one opens it |
| R35 | A coach, parent or friend demands to see it | M | M | Nobody else is told that it exists for this person, and no function shows it to anybody. Nothing to download but what "Download my data" has. A screen that is held up remains |
| R36 | Somebody under 16 turns it on with a wrong birth date, or without one | L | M | Without a birth date it cannot be turned on. The age is asked at every request |
| R37 | The figures are taken for advice | L | M | They say only what the person has written. No recommendation, and no comparison with others, an average or an age group |
| R38 | A breach exposes more, as the figures make patterns easy to read | L | M | Not stored, so there is nothing more to take than the workouts. In no log, notice or statistics of use |

### How long

The choice lasts until it is turned off, which takes effect at once and deletes
it; the workouts are not touched. Splits are deleted with the workout. Taking
back the consent to "My training" deletes everything, as today.

### Residual risk

R33 is what remains: whoever wants to compare with themselves can already do so
with pen and paper, and Laganda makes it easier. The likelihood falls to low
to medium, as it is chosen, quiet and without verdicts. The draft's view is that
the residual risk is not high and that prior consultation (Art. 36) is not
needed.

### Decided

| # | Question | Decided |
|---|---|---|
| N1 | Are guardians of 16–17 told that it is on? | No. They go on seeing the workouts |
| N2 | Are pulse and how it felt shown over time? | No, for nobody. They are health data and stay with their workout |
| N3 | Can the figures over time be shared with a coach or a friend? | No, for nobody. A single workout is shared as today |
| N4 | How far back? | All of it for the best, and two years for the months |
| N5 | Is anything said when a best is beaten? | No. It is there when one looks |
| N6 | Which distances have a shortest time? | A short, fixed list for each form: running 1, 5 and 10 km, half marathon and marathon; swimming 50 to 1,500 m; skiing 5 to 90 km; cycling 20 to 180 km. Walking and the gym have none |
| N7 | May somebody under 16 write splits and intervals? | Yes, as with sets. They are not put together over time |

**The text at the switch** (approved, `consentTexts.training_detail`, version 1):

> Jag vill se min utveckling över tid: mina längsta och snabbaste pass, tyngsta
> set och hur tempot ändras månad för månad. Det räknas ut av det jag redan har
> skrivit in och sparas inte. Sådant kan säga något om min hälsa. Bara jag ser
> det. Jag kan stänga av det när jag vill.

Beside the switch, not part of what one agrees to:

> Siffror kan sporra, men de kan också göra att träningen känns som ett krav.
> Märker du det, stäng av dem. Passen finns kvar.

**In the privacy notice** (approved, after what it says about "My training"):

> Den som har fyllt 16 kan välja att se sin utveckling över tid. Den räknas ut
> när sidan öppnas, sparas inte och visas inte för någon annan, inte heller för
> vårdnadshavare.

**Before it is turned on, beside section 10:** the lawyer reads this section and
the text at the switch.
