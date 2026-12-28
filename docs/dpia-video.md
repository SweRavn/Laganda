# DPIA: live video and recordings (P4.1)

Data protection impact assessment (GDPR Art. 35) for filming in the clubs' teams
(ADR 0090). Written 2026-12-28, before anything is built (P4.1).

**Status: approved by the maintainer on 2026-12-28, with V1 to V10** (section 11).
Film for the team's own learning is built first. Showing matches to relatives
waits for the figures of the technical trial. Neither is turned on for a real
club before the rest of section 9 is done, a lawyer's reading among it.

**Who it is for.** Each club is the controller of what is filmed in its teams;
the hosted-service operator is the processor (`gdpr.md`). The operator provides
this assessment to help the clubs (Art. 28(3)(f)); a club that wants to film
adopts it, adds its own facts (section 10) and keeps it with its record of
processing. Self-hosting organisations adopt it as controller. It is not legal
advice.

**What it builds on.**

| Source | Read |
|---|---|
| The Swedish sports confederation (RF), "Riktlinjer vid streaming av barn- och ungdomsidrott", 2025-09-02 | In full |
| The Norwegian confederation (NIF): the board's decision of 2023-11-13 and the streaming committee's report behind it | The decision and the report's legal chapter and recommendations |
| NIF, "Vis personvern – vis respekt", 2026-04-29 | In full |
| The Swedish data protection authority (IMY), "Vägledning om streaming av barn- och ungdomsidrott", 2026-06-26 (IMY-2026-9401) | In full |
| The Norwegian data protection authority (Datatilsynet), "Strømming av idrettsarrangement for barn", 2023-05-31 (its first page updated 2026-01-23) | In full |

## 1. Why a DPIA

Moving pictures with sound of **children**, across many clubs, often filmed by
other parents or by children. A film shows more than a picture: how somebody
moves, fails, is told off or is hurt. A place and a time follow from the match
it belongs to. Those in the other team have no relation to the club that films.
Both authorities say that a DPIA is needed when children are streamed
systematically over time from many clubs. That is what this function is.

## 2. The processing

| | |
|---|---|
| Purposes | (1) **Live:** those who could have stood beside the pitch can watch from elsewhere. (2) **Recording to watch afterwards**, for the same people. (3) **Recording to learn from:** the coach and the players look at a situation. |
| Not a purpose | Reaching the public, recruiting, advertising, scouting, judging or ranking a person, supervising children or leaders. |
| Data subjects | Players of all ages; the other team; leaders, referees, spectators and others who happen to be in the picture or are heard; those who film. |
| Data | Picture and sound; which activity, when, who started it, the audience, whether it is kept and until when; the marks of the match's clock (part D). |
| May occur | Injuries (health), a protected person, quarrels, what is said beside the pitch. Not asked for. |
| Recipients | Film for learning: those who took part in the activity and the group's leaders. Shown to relatives: those with access to the match, or the members of the chat channel. Always with an account; never the public. The one who films can make the audience smaller. |
| Not stored | Who watched. The number is shown while it is live, then forgotten. Faces are not recognised and nobody is followed by a machine. |
| Processors | The hosting provider (EU). No video service from outside. |
| Location | EU/EEA. A person may watch from anywhere. |
| Retention | Shown to relatives: 14 days. For the team's own learning: 90 days. The club can choose a shorter time. A single one may be kept longer, with a date. Taken down: hidden at once, deleted within 24 hours. Never in the ordinary backups. |

## 3. What the authorities and confederations say

| Question | Sweden (IMY, RF) | Norway (Datatilsynet, NIF) |
|---|---|---|
| Consent in team sports | Often not valid: one no stops the match for all, so child and guardian feel pressed. Never ask for a consent when a no cannot be respected. | As a rule not a lawful basis. |
| Consent where one or two are in the picture | Works better, if a no only means that this person's match is played without a camera. Always the guardian's under 13. | Normally needed, from the guardians until 18; the child is asked too. |
| Legitimate interest | Possible after a balancing in each case. No exact age, but for children in their early teens and younger the protection will often weigh more. | Often not enough outside top-level sport of general interest. |
| What weighs against | Low age, low level, little clothing, protected people (very heavy), open to all, saved. | The same. |
| What weighs for | Upper teens, elite level, a closed circle, a delay that can be paused, seen from a distance, live only, short time of keeping. | The same, if the control of who can watch is effective and real. |
| Examples | A local match at 13, open and saved: **no**. A national tournament at 15 for relatives: uncertain, where access limits or live only can decide it. | A local match at 16, of interest to family and friends: **no**. |
| Film for coaching, inside the team | Not covered by IMY's guidance; the GDPR still applies. | NIF's committee: possible, if only the players and coaches concerned see it, it is decided with the players, and it is deleted afterwards. |
| The confederation's advice | Refrain under 13; 13 to 19 only when justified after careful consideration. | Mainly sport at a high level, ages 15 to 18; others after an assessment of each event. |

Also from IMY, and easily missed:

- Two clubs that agree to film their match are **jointly responsible**, and have to
  agree beforehand on who does what. A person can turn to either of them.
- **Spectators and officials** must be told before they enter the area, for
  example with a sign: who is responsible, why, the rights and where to read more.
- A camera that is **not operated on the spot** (fixed, remote or following the
  ball by itself) counts as camera surveillance, with a law of its own.
- Young children with a protected identity **may not know it themselves**.
- Relatives who film for their own use, and share it within the family, are outside
  the GDPR. This function is not: the club decides that it exists and for whom.

**What follows.** "Only with an account" lowers the risk a great deal and counts in
the balancing. It does not by itself make it lawful to film children, and for the
most common case, a local match with younger children, both authorities lean to no.

## 4. Legal basis

**V1 to V9, and V10 in section 5, were decided by the maintainer on 2026-12-28.**
The lawyer has still to read them. Several are stricter than ADR 0090 was from
the start; it has been changed after them.

- **V1. Two functions, not one.** *Film for the team's own learning* (seen by those
  who play and their coaches, nobody else) and *showing the match to relatives*
  have different purposes, audiences and rules. They get a switch each.
- **V2. No consent as the basis in team sports.** The basis is the club's legitimate
  interest, balanced and written down for each group after hearing the players,
  with a right to object that needs no reason and always wins. Consent is used
  where one or two are in the picture.
- **V3. Showing to relatives, by age (Sweden):**

  | Youngest in either team | Decision |
  |---|---|
  | 18 and over | Allowed. Live, and saved if the club wants. |
  | 16 to 17 | Allowed after the club's balancing. Live; saved is a choice of its own. |
  | 13 to 15 | Off. The club can turn it on with a written reason, live only. |
  | Under 13 | **Not offered for team sports.** We find no legal basis that holds: consent is not free, and the balancing is lost. |

  ADR 0090 (decision 7) let the club turn it on under 13 against the advice. That
  no longer applies to team sports shown to relatives.
- **V4. Norway:** showing team sports to relatives is not offered under 18. The
  authority's own example, a local match at 16, is just what the function is for.
- **V5. Sports with one or two in the picture:** a consent for each person. Under 13
  a guardian's; in Norway the guardians' until 18, and the child is asked too. A no
  means that this person's match is played without a camera.
- **V6. Film for learning:** allowed from 13 after the club's balancing, decided
  together with the players; under 13 off, and turned on with a written reason.
  Never shown to relatives or guests.
- **V7. A no is a no, whatever the basis.** One person with "Ska inte filmas" in
  either squad means that the match is not filmed while that person takes part.
- **V8. The other club** answers before the match, for itself and its players. The
  two clubs' agreement is a ready text in the product. No answer: no film.
- **V9. Only cameras held or watched on the spot.** No fixed, remote or automatic
  cameras, which would bring in the law on camera surveillance.

**To change in what exists:** the consent text for `streaming` (version 1) does not
say who can watch, how long a recording is kept, or that live and saved are two
questions, and it is asked for in every sport. It must not be used for this
function; a new one is written for V5 with the lawyer. `gdpr.md` says that
streaming rests on consent, and changes with V2.

## 5. Necessity and proportionality

| Question | Answer |
|---|---|
| Is it needed at all? | Not for the sport. It is worth most to relatives far away and to those who are ill or cannot travel, and for training. Results and the match's timeline already work without pictures, and are the milder way when they are enough. |
| Why save it? | For those who could not watch then, and for training. Saving raises the risk more than live does, and is therefore a separate choice, with a shorter time for relatives: **14 days**, since the need to see it passes soon. Film for learning: 90 days (**V10**). |
| Why may parents and children film? | The maintainer decided that each group chooses (2026-12-26). Only the leaders is the default. |
| Minimisation | The advice when one starts: film the game from the side and from a distance, not one child. No close-ups, no names in the picture, sound can be turned off. |
| Transparency | It is said in the activity beforehand that it will be filmed, by whom and who can watch, and to the other team. The club gets a ready sign to print for the place, with a QR code to the information. A red mark shows on everybody's activity page while it is live. |
| Rights | Everybody filmed can object beforehand and ask for a film to be taken away afterwards, from either club, without an account and without a reason. "Download my data" lists the films one has made; a request to see oneself in a film is answered by the club. |

## 6. Risks

Likelihood and severity before the measures (L: low, M: medium, H: high).

| # | Risk to the data subjects | L | S |
|---|---|---|---|
| R1 | A protected person is seen by somebody who looks for them, and time and place with it | M | H |
| R2 | That a match is not filmed, or that somebody is left out, shows that a person said no or is protected | H | H |
| R3 | Somebody films the screen and spreads it: mocking, shaming | M | H |
| R4 | Films or stills of children are misused sexually, more so in sports with little clothing | L | H |
| R5 | A child does not dare to say no, or stops coming | M | M |
| R6 | An injury, a breakdown or a quarrel is shown live | M | M |
| R7 | The one who films uses it against somebody: follows one child, films in or by a changing room | L | H |
| R8 | A child who films is made responsible for something they do not understand | M | M |
| R9 | The other team is filmed without knowing | H | M |
| R10 | A film reaches people who should not see it, through a mistake in the code, a copied address or somebody who has left | L | H |
| R11 | Films pile up and are still there when nobody remembers them | M | M |
| R12 | More pressure, more focus on results; leaders or scouts judge children from film | M | M |
| R13 | What is said beside the pitch is recorded: private talk, a leader's words to a child | M | M |
| R14 | Club and relatives believe that Laganda has made it lawful | M | M |

## 7. Measures

Those marked **new** go beyond what ADR 0090 said from the start. They were decided with
this document.

| Risk | Measures |
|---|---|
| R1 | A protected person counts as "Ska inte filmas" everywhere, without anybody having to remember it, and without the child having to know it. The check is made against the squad and those who have said that they are coming, before the start and again when somebody is added. |
| R2 | A no and a protected person look exactly the same, to leaders as well, never with a reason. **New:** those who may film but are not leaders see only "Matchen kan inte filmas", the same text as when the group or club has filming turned off, or the other team has not answered. The names are seen by leaders only. |
| R3 | Never public, no download except by leaders (recorded as an event), short time of keeping. **New:** the player reminds everybody who watches, before the film starts, that it may not be recorded or passed on. This makes it harder and does not prevent it; the page says so before the start. |
| R4 | As R3. **New:** V9 (cameras on the spot only). The sport's profile can recommend no filming (gymnastics, swimming and others where clothing and angles expose), shown as advice to the club. |
| R5 | No is the default under 13, gives no trace and no reminder; the answer can be changed until the start without anybody being told. **New:** the group is told to talk about it first, and the club's assessment asks what the players said. |
| R6 | One large "Stoppa", for the one who films and for every leader. **New:** the live picture is about 30 seconds late, so that "Stoppa" also takes away what has just happened, and offers to throw the recording away at once. |
| R7 | Film can only be started from a match or a channel, never alone; leaders are told when a stream starts and can stop it. The start page says: never in or by a changing room. A report leads to the safeguarding officers, as in the chat. |
| R8 | Leaders only as the default; a child who films is told in plain words, a leader is told at once, and the leader, not the child, answers for the check and for the other team. |
| R9 | The other club's answer is asked for beforehand and recorded (V8). A way to have a film taken away without an account. |
| R10 | An account always; a pass for one person and one film, asked again while watching, so that a lost right ends the picture within a minute. Tests for every role, a person who has left, and another club. |
| R11 | Deleted when the time is up, also in storage, by a job that is tested and that raises an alarm if it stops. |
| R12 | No statistics about a person from film, no one-player view, no sharing outside the club. RF's advice is shown to the club. |
| R13 | **New:** the sound is off unless the one who starts turns it on, and the page says that talk beside the pitch is heard. |
| R14 | The first time, the club writes an assessment (ADR 0091; a line in `ASSESSED_FUNCTIONS`). The text says that the club decides and answers for it. |

## 8. Residual risk

What remains after the measures: **R3 and R4** (a film of the screen cannot be
stopped), **R1** (a protected person who is not marked as one) and **R5** (the
quiet pressure). The design's judgement:

| Who is filmed | Shown to relatives | For the team's own learning |
|---|---|---|
| Adults | Low | Low |
| 16 to 17 | Medium | Low |
| 13 to 15 | Medium, live only (saved: closer to high) | Medium |
| Under 13 | **High, and without a legal basis that holds in team sports** | Medium |

With V1 to V9 the design's judgement is that no high risk remains and that prior
consultation (Art. 36) is not required. **If showing to relatives is offered under
13 after all, that judgement does not hold**, and the lawyer has to answer whether
the authority must be consulted first.

**The order of building (decided):** film for learning first: the clearest
purpose, the smallest audience, and no video server, since the film is made on
the phone and sent afterwards. Then the trial, and live for adults and from 16.

## 9. Before it is turned on

1. The maintainer's decisions V1 to V10, this document approved, and ADR 0090 and
   the work package changed after them. **Done 2026-12-28.**
2. Asking the federations of the sports concerned what they have decided: RF and NIF
   both leave the details to them.
3. The figures of the technical trial (P4.1 part B). Not needed for the film for
   learning.
4. A lawyer's reading, with the new consent text in Swedish and Norwegian.
5. Young people asked: one team of each age that would use it (RF: their own view
   must be heard).
6. The privacy notice, the clubs' template, the help pages and `gdpr.md` updated.

The function has a switch of its own for the whole service, off until then.

## 10. The club's part

| | |
|---|---|
| Club | |
| Groups that may film, who films, and why | |
| Sport, clothing and angles: what is not filmed | |
| What the players said, and when | |
| How long recordings are kept, and why | |
| Who takes care of requests to have a film taken away | |
| Reviewed by | |
| Adopted (date, decision) | |
| Next review (at most three years) | |

## 11. Approval

| | |
|---|---|
| Approved by | The maintainer, as operator of the hosted service |
| Date | 2026-12-28 |
| Covers | The whole document, with V1 to V10 as they are written |
| Conditions | Not turned on for any real club until points 2 to 6 of section 9 are done (point 3 only for showing to relatives) |
