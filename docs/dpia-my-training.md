# DPIA: my training (P3.25)

**Status: approved by the maintainer on 2026-12-28 for the hosted service**
(section 9). `FEATURE_MY_TRAINING` stays `false` until the conditions in
section 10 are met. Whoever runs a server of their own approves their own
version.

Data protection impact assessment (GDPR Art. 35) for "Min träning" (ADR
0082). It covers **part A** as built: workouts written by hand, beside the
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
  player, children's maps.
- **E, friends:** contact between children, comments and reports.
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

## 11. Proposal, not approved: part C, exercises and sets

**Status: a proposal of 2026-12-28 for the maintainer to decide**, but for the
consent text, which is decided (below). The approval
in section 9 covers part A only and is not changed by this section. Part C is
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
the catalogue as history, and the API takes a consent to version 2 only.

**Before it is turned on, beside section 10:** this section is approved, or
changed. The lawyer (section 10, point 2) reads version 2.
