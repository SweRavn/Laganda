# DPIA: a plan for one person's development (P3.41)

Data protection impact assessment (GDPR Art. 35) for "Min utveckling" (ADR
0103). Written 2026-12-29, before anything is built.

**Status: approved by the maintainer on 2026-12-29, with U1 to U7** (section 9).
The server of part A is built (section 12).
It is built after sharing with leaders (P3.25 part D), and not turned on for a
real club before section 10 is done, a lawyer's reading among it.

**Who it is for.** Each club is the controller of the plans in its teams; the
hosted-service operator is the processor (`gdpr.md`). The operator provides this
assessment to help the clubs (Art. 28(3)(f)); a club that wants to use plans
adopts it, adds its own facts (section 11) and keeps it with its record of
processing. Self-hosting organisations adopt it as controller. It is not legal
advice.

## 1. Why a DPIA

Three criteria of the EDPB guidelines are met: **vulnerable data subjects** (many
are children), **evaluation** (an adult writes how a person is doing) and
**sensitive data** (injuries and how somebody feels may be mentioned without
being asked for). The coach who writes also decides who plays.

## 2. The processing

| | |
|---|---|
| Purpose | One person's development in the activity: what they want to get better at, how they practise it, how it goes, and a conversation about that with those concerned. |
| Not a purpose | Selection, ranking, scouting, comparing people, supervising parents or children, statistics for the club, treatment of an injury. |
| Data subjects | Members who have a plan, many of them children; guardians; leaders who write. |
| Data | Goals, what one practises, follow-ups by the person and by a leader, who wrote and when; messages in the conversation; the teams whose leaders may read; who said yes. |
| Shown beside it, not copied | The person's own training: to themselves all of it, to a leader what is shared under [my training's section 13](dpia-my-training.md). Attendance, to those who may read it already. |
| May occur | Injuries, illness, how somebody feels, trouble at home or in the team. Not asked for; the page asks people not to write diagnoses. |
| Not collected | Grades, test results, levels, body measurements, hidden notes. |
| Recipients | The person; under 18 the guardians; the leaders of the teams the plan is with. No other leader, club manager, member or operator. |
| Processors | The hosting provider (EU). No other service. |
| Retention | Section 6. |

## 3. Legal basis

| What | Proposed basis |
|---|---|
| The plan and the conversation | The club's legitimate interest in helping its members develop (Art. 6(1)(f)). In its favour: the person or a guardian starts it by choice, everybody concerned reads everything, and it can be ended at once with its contents |
| What says something about health | Explicit consent (Art. 9(2)(a)), given when the plan starts, in its own text with a version, a day and who gave it |

**Why not consent for all of it.** A coach who picks the team asks a player: a
yes under such pressure is not free. The plan therefore does not rest on it. But
health data needs an exception in Art. 9, and none but consent fits an ordinary
club. That weakness is met by the plan being possible to refuse without anybody
being told (R1). **A lawyer has to say whether this holds.**

**Who says yes.** The digital-service age of 13 (Art. 8, Swedish act 2018:218)
is about a person's own service, as My training. Here the club is responsible,
and what counts is whether the young person understands. The rule is
therefore stricter than for My training:

| Age | Starts the plan and consents | Agrees to a goal |
|---|---|---|
| Under 13 | A guardian; the child is asked | A guardian |
| 13–15 | The person **and** a guardian | The person |
| 16 and over | The person | The person |

At 13, 16 and 18 nothing is deleted. At 13 the person is asked whether the plan
goes on; at 18 the guardians' access ends.

No guidance about plans or judgements of children in clubs was found when this
was written, in Sweden or in Norway. Norway has had proposals out for
consultation about personal data in sport and about a higher age than 13 for
digital services. What came of them has not been checked and is a question for
the lawyer (section 10).

## 4. Necessity and proportionality

| Question | Answer |
|---|---|
| Could it be done with less? | Three goals and free text is little. A paper or a chat elsewhere would hold the same, without limits on who reads it or for how long. |
| Why may the club keep a child's words? | Only while they are of use: section 6. |
| Why do guardians read everything until 18, when they do not in My training? | Here an adult in the club writes to and about the child (ADR 0047). That openness protects the child. A teenager who wants to write for themselves has My training. |
| Why all leaders of the team, and not one chosen? | Coaches work together, and no adult should be the only one who knows (R3). |
| Transparency | Who reads it is shown on the page, one tap away, before the first word and always after. |
| Rights | Access and a copy: download at any time, and in "Download my data". Rectification: the person answers in the plan; a leader corrects with a new follow-up. Erasure: ending the plan. Objection: the same. |

## 5. Risks and measures

L = likelihood, S = severity, before the measures: low (L), medium (M), high (H).

| # | Risk | L | S | Measures |
|---|---|---|---|---|
| R1 | Somebody feels forced to have a plan, or believes that it decides who plays | M | H | Nobody but the person, the guardians and whoever offered can see an offer. It goes after 30 days without a reminder; the leader sees no difference between a no and no answer. No list or number of those without. Both pages say that selection must not depend on it. That a coach asks in the hall remains |
| R2 | A judgement hurts a child, or follows it for years | M | H | No grades or levels. "Så här skriver du" beside the field, with examples about what one does and not how one is. The person writes their own follow-up beside the leader's. Goals only with their yes. Deletion (section 6) |
| R3 | An adult uses the conversation to come close to a child | L | H | Never alone: guardians are always in it, and all the team's leaders. Without a guardian in it, it is closed for writing. Background check as in the chat. No other private way to write opens through the plan. "Anmäl", which never goes to the one it is about |
| R4 | The plan becomes a medical record, or shows an illness or an injury to the wrong person | M | H | No field for it, and a reminder where one writes. Sealed. Notices without contents. Leaders of one team, not the club. Programmes for one person keep their own, narrower rule (section 12 of my training's DPIA) and are not shown to other leaders through the plan |
| R5 | A child writes that something is wrong at home, and the parent it is about reads it | L | H | The page says before the first word that guardians read everything. Beside it "Behöver du prata med någon annan?" with the club's safeguarding officer and the country's helplines |
| R6 | A leader writes something that a child should not hear from a page | M | M | Everything is read at once; the page says so to the leader before they write. A follow-up is saved as a draft for the writer alone until it is given, at most 14 days |
| R7 | Too many read: after a change of team or leader, or when the club has forgotten to end a role | M | H | Asked at every request. A new team is chosen by the person. The person and the guardians are told of each new reader. A new leader gets the conversation from their first day |
| R8 | Two guardians in conflict use the plan against each other | L | M | Both see the same; neither can take the other away. Either can ask the club to end it. A guardian without the right to see (a decision that the register holds) is left out as everywhere else |
| R9 | A protected person is revealed | L | H | Names only through the presenter. Such a person may have a plan; no place or time is in it, and the guard on notices holds |
| R10 | It is found in a leak, a log or a backup | L | H | Texts and the messages of this conversation are sealed at field level, unlike the ordinary chat; not in logs, events, search or the record history. Encrypted disks and backups; after a restore, what was deleted is deleted again |
| R11 | Whoever runs the server reads it | L | H | No page in the console, and support access to a club does not reach it. Somebody with both database and key still could: handled by the rules for operators (`security.md`) |
| R12 | What was agreed is used elsewhere: sent to a federation, another club or a scout | L | M | No sharing, no link and no export for leaders. The person's own copy is theirs to use |

## 6. How long

| What | Kept |
|---|---|
| The plan and its follow-ups | While the person is a member, and 12 months after. A follow-up at most **three years** from the day it was written |
| The conversation | Closed when the person leaves, and deleted with the plan. A message at most three years |
| An offer nobody answers | 30 days |
| A draft of a follow-up | 14 days |
| A plan the person ends | Hidden from the leaders at once; deleted after 30 days, in which the person can download it or change their mind |
| The function turned off by the club or the team | Hidden from the leaders at once; the person can read and download it for 90 days, then it is deleted |
| Something reported | Until the report is settled, then as above |
| Backups | Up to 12 months, as all data (ADR 0014), with the deletion applied again after a restore |

## 7. Those concerned

A child's view is asked for before the first real use: a few young people, a few
parents and a few coaches look at the finished pages, among the five of the
usability test or beside it. What they say is written here.

## 8. Residual risk

R1 to R5 stay high in severity. With the measures their likelihood is low, but
for R1 and R2, where it is low to medium: technology cannot decide how a coach
talks to a child. The draft's view is that the residual risk is not high and
that prior consultation (Art. 36) is not needed.

## 9. Decided

| # | Question | Decided |
|---|---|---|
| U1 | Who says yes for somebody aged 13–15? | The person and a guardian. From 16 the person alone |
| U2 | Do guardians read everything until 18? | Yes, both plan and conversation |
| U3 | How old may what is written be? | Three years, also for somebody who stays in the club |
| U4 | Is the conversation deleted with the plan, though other chats are kept? | Yes, but not while something in it is reported |
| U5 | Are the messages sealed, and left out of the chat's search? | Yes |
| U6 | May a leader keep a draft that the player does not see yet? | Yes, 14 days, for themselves alone |
| U7 | Is a new team chosen by the person? | Yes, it does not follow by itself |

## 10. Before it is turned on for a real club

1. A lawyer has read this document and the consent text, and answered: the basis
   in section 3, the ages, whether the club may be seen as giving health care,
   and what applies in Norway.
2. The consent text, the privacy notice and the help page for children are
   written and read by the maintainer. (The consent text and the privacy
   notice, with the conversation, were approved 2026-12-30.)
3. Section 7 is done.
4. The assessment is in the clubs' list of functions that need one
   (`ASSESSED_FUNCTIONS`), and My training's section 13 is built.

## 11. For the club to add

Which teams use it and from what age; who is the safeguarding officer; that the
leaders have read "Så här skriver du"; what the club's data protection contact
advised; the decision and its date.

## 12. Built (part A, the server; 2026-12-29)

- Off for the whole installation (`/ops/features`, `FEATURE_DEVELOPMENT_PLANS`) until section 10 is
  done, then for each club (which needs this assessment, or a written reason) and
  for each team.
- **The consent text is version 1** (`consentTexts.development_plan`). The plan keeps
  which version, who and when, for the person and for the guardian. The lawyer
  reads it.
- Section 3 as decided. For a child under 13 the guardian confirms that the child was
  asked; that is required, and not stored. From the 13th birthday until the
  person's own yes, leaders read nothing and nobody writes.
- **Without a birth date** nobody knows whose yes is needed, and the person may be a
  child. No plan is started or agreed to before it is filled in. If it is taken away
  later, the leaders read nothing and nobody writes, while the person and the
  parents or legal guardians still read, download and can end the plan.
- **A goal whose words somebody else than the proposer has changed says so**, for good, so
  that no words are ascribed to a leader who did not write them.
- R1: the answer to an offer is the same whatever the person has. The club's log
  says nothing about plans or offers.
- R3 and R6: a leader writes to a child only if they may write in the chat. The draft
  is read by its writer alone: not by the person, the other leaders, an export or a job.
- R7: `app.development_plans_readable()` is asked at every request, in the database as well.
- R10: goals, follow-ups and drafts are sealed with the club's key; the record history
  keeps only that a row changed.
- **What was written by a leader who has been erased stays** in the plan, without the name:
  it is about somebody else. It goes with the plan, or after three years.
- Section 6 is a daily job (`development_plans:clean_up`). A goal is kept for three years
  from when its words were last written.
- The pages have to show what this document promises: who reads, "Så här skriver
  du", "Behöver du prata med någon annan?", that selection does not depend on a
  plan, and not to write diagnoses. The server cannot.
- **The conversation** (part B, 2026-12-30). R3: who reads is asked at every request, so the
  guardians and all the team's leaders are always there, and without a guardian nobody can write
  to or from somebody under 18; whoever writes to a child may write in the chat; "Anmäl" goes
  to the safeguarding officers, two of whom must agree before one of them reads it, and never to
  the one it is about. R7: a leader reads from the day they began to lead the team.
  R10: the messages are sealed, and are in no search, log, event or history.
  Section 6: deleted with the plan, a message after three years, but nothing while
  something in it is reported and the case is open.
- **Follow-ups on time** (part C, 2026-12-30). New is one day in the plan, and which of the
  works and badges that the person sees already are under a goal; the purpose and the readers are the
  same. R1: no list or notice says who has a day, had one or lacks one, and nothing is late.
  R4: the notice on the day has fixed words, without the goal or a text; the
  page where the club writes templates says not to ask for diagnoses or grades. R7: the notice
  goes only to those who read the plan when it is sent. A leader is not
  offered works or badges of groups they do not lead.
