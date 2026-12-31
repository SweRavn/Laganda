# Data protection: moving a match between clubs (P3.42 part D)

A look at the personal data in a request that moves a match or a gathering in
the teams it concerns (ADR 0104, decisions 14 to 17; ADR 0105, decision 12).
Written 2026-12-31, before anything is built.

**Status: approved by the maintainer 2026-12-31**, with one change to the
proposal: the reason may be written in one's own words (M3). A full assessment
(GDPR Art. 35) is not judged necessary: few adults, nothing asked about members
or children, no watching over anybody. What somebody writes could still say
something about a person; it is short, has few readers and goes early (R1). It
is not legal advice.

**Who it is for.** Each club is the controller of its own request and answers.
What passes between two clubs is shared from one controller to the other.

## The processing
| | |
|---|---|
| Purpose | Two or more teams agree on a new time for something they do together, and it is clear who said yes. |
| Not a purpose | Finding out who can play, statistics about teams or leaders, contact for anything else. |
| Data subjects | The leader who asks and the leaders who answer. Never members, guardians or children. |
| Data | Name, club and team of whoever asks or answers, the times proposed, the answers, a reason from a list and, if the leader wants, in their own words. |
| Recipients | Those who plan the activities of the teams in the request. Each club's log, for its own part. |
| Legal basis | Legitimate interest (Art. 6(1)(f)): the teams must know with whom they have agreed. A leader expects it, and it is a name in a role. |
| Processors | None is added. |

## Risks and measures
| | Risk | Measures |
|---|---|---|
| R1 | The text says why somebody cannot play, a child's illness for example | A reason from a list is enough; own words are optional and at most 300 characters. Beside the field: write nothing about a single person, illness for example. Only those asked read it; it is sealed, in no notice, e-mail, log or audit event, can be changed or taken away while the request is open, and goes after 90 days (M3, M8) |
| R2 | A leader with a protected identity is shown to another club | They ask and answer as "a leader of the team"; nothing says why (M2) |
| R3 | A leader under 18 is shown to strangers | The same: "a leader of the team"; a missing birth date counts as under 18 (M2) |
| R4 | The link reaches somebody else, who answers | It is sent by the leader who knows whom to ask; only a hash is kept; it ends when the request does and can be stopped; the leader sees the name given and confirms before anything moves (M5) |
| R5 | Requests used to bother other teams | One open request for a match, a few a day for each leader, only clubs that others can find; "no" ends it for that match (M6) |
| R6 | A busy calendar tells something about a team | Each team sees only its own collisions; the others get "can" or "cannot", never why (M4) |
| R7 | Players hear of a move that never happens | Nobody but the leaders is told before it is decided (M7) |

## Decided
- **M1.** Only whoever may plan the team's activities asks and answers. The other
  side sees name, club and team; never a phone number or an address.
- **M2.** A leader under 18 or with a protected identity is shown as "a leader
  of the team".
- **M3.** The reason is one of: the place, too few players, a clash with something
  else, travel or weather, another reason. The leader may add their own words, at
  most 300 characters, with the advice to write nothing about a single person.
  The leaders of the teams asked read them, and whoever opens the link.
- **M4.** Each team sees what is in the way in its own calendar, and never the
  others' calendars.
- **M5.** A team outside Laganda answers by a link that the leader sends
  themselves: Laganda never asks for the address. Whoever answers writes name and role, which are
  sealed; the leader confirms before the match is moved.
- **M6.** A request is open for at most 14 days, and never past the day before the
  match or the first time proposed. One reminder. It can be taken back.
- **M7.** Players and guardians are told only when the match has moved, by the
  notice that moves already give. A yes to a time lets it move in one's own
  team's calendar too; without that match there, one is asked to add it.
- **M8.** Kept for 12 months after the match, then deleted; names from the link
  after 90 days, as for filming, and the leader's own words 90 days after the match. The clubs' logs say who moved it, as for every
  move.

A match from Profixio is not moved here: the request ends in "Apply in
Profixio" with the agreed time, and the calendar moves it when it is approved.
For every match Laganda reminds that the federation's rules hold, and never says
that a move is approved.

## Rights
"Download my data" has one's own requests and answers. Erasure takes the name
away and leaves the team. Whoever answered by a link asks the club that sent it.
