# 0083 — Where the money goes: shown to the members, never judged

**Status:** Accepted (the maintainer's decisions of 2026-12-24; points marked
_chosen here_ are the design's own). Built (D.2, 2026-12-28), and amended
then: "How a small group is kept out", "Which years" and "When the 30 days
begin". Builds on ADR 0069 (sections), ADR 0076 (budget and outcomes) and the
[manifesto](../../MANIFESTO.md).

**Context.** In many clubs one part pays for another: children's fees and
sales may carry the seniors, or the other way round. That can be a wise
decision, but the members often do not know it. The manifesto favours openness
and leaves the decision to the club: Laganda does not prevent it, but it
should be visible.

**Decision.**

1. **One picture per year:** what each section, team and age group brought in,
   what it cost, and the difference; and which parts carried others. Built on
   the budget's outcomes (ADR 0076), with or without books. No new
   bookkeeping, and nothing is entered twice.
2. **Every member may see it, from the start.** The board may limit it to
   itself. Then the page tells the members, in one neutral sentence, that the
   club has chosen not to show the figures. That is all: no reminders and no
   further questions. The board sees the page, and gets a notice, 30 days
   before the members first do (_chosen here_).
3. **Shared costs are divided the way the club chooses,** since the hall and
   the office decide who seems to carry whom. The choices: not at all (shown
   as a part of their own), by the number of active members, by hours of
   activity, or by shares the club writes. They start undivided. The way
   chosen is always shown beside the figures, with a link to the figures
   undivided.
4. **Shown, not judged.** Neutral words ("brought in 80 000 more than it
   cost"), no red and green, no ranking, no advice. The board may write a
   comment of its own beside the figures.
5. **Totals only, never people.** A group so small that a total says something
   about a person (fewer than five active members, _chosen here_) is shown
   together with its parent, and nothing is shown that lets it be worked out
   by subtraction. Pay and reimbursements to people are never a line of their
   own for the members.
6. **No mark or grade outward.** Laganda gives clubs no badge for openness and
   does not compare clubs: that would be a verdict on how they are run. What
   the club shows on its public page is its own choice.

**How a small group is kept out** (amended 2026-12-28; `money-parts.ts`).

- Every amount of a year is in exactly one _part_. A part is shown only when
  it is _safe_: for its income and for its costs, each by itself, at least
  five different active members are behind the money (a month on average, over
  the months when there were members), and its costs are not only pay and
  reimbursements. A section's own money is about everyone it reaches, the
  club's own about the whole club.
- What is not safe is taken together with the smallest group beside it, then
  the next, and then goes up to the parent, until it is safe. If not even the
  whole club is enough people, no figure is shown.
- Everything else on the page (a section's total, the club's total, a
  difference) is a sum of whole parts. Sums and differences of whole parts are
  sums of whole parts, so no subtraction reaches inside one.
- Shared costs are divided from the parts as they are shown. The figures
  divided and undivided, or divided another way, are made of the same parts,
  so comparing them says only how large a share a whole part had.
- The parts of a year come from that year alone: neither the settings nor
  later years change them. The years shown never overlap, and only finished
  ones are shown, so there is no month, and no single payment, to find as the
  difference between two answers.
- The answer names no group that is not shown and has no group sizes. It says
  only that a part holds more than one group's money.
- The board sees exactly the members' picture. Its budget and books have
  every group.
- Property tests make random clubs and check that no combination of the
  figures gives a small group's money (`money-parts.test.ts`).

What it does not hide: that a small group had no money at all; what somebody
knows from elsewhere (a leader who knows her own team's costs can take them
away from the part it is in); and what somebody assumes, such as that a
group's costs are the same every year. A correction in a finished year that is
opened again changes that year's figures; somebody who kept the old ones can
compare them. Without books, the club's own costs are only expense claims.
They are never a part of their own but taken together with a group, and a small
club without books may be shown as one figure.

**Which years** (_chosen here_). With books: fiscal years that have ended and
are closed or adopted. Without: calendar years since the club began here, from
1 February the year after, unless a fiscal year has some of their months. At
most five. If there is a budget for the same period, its choices (books or
modules, cash or accrual) are used, so that the totals are those of its
follow-up.

**When the 30 days begin** (_chosen here_). The day the board is told, not the
day the club was created or got this version. A daily job (`money_flow:announce`)
tells a club's budget readers once, when the club has a finished year to show,
and sets the members' first day 30 days later. So clubs that were here before
get their 30 days too, and a club without anything to show, or without
anybody who reads its budget, is not told anything. Without books the job also
wants to see that the club uses the money functions. If the club limits the
page to its board, nothing is sent; if it opens it later, the 30 days begin
then. Until the day, the members' page says in one sentence that the figures
are not shown yet.

**Consequences.** A new read for every member, so it has a permission of its
own and answers only with totals. Without books, money the modules do not
know is missing; the page says which sources the figures cover. Age groups
come from the groups' own ages, not from the members' birth dates.

**Alternatives.** Off until the board turns it on: gentler, but then the clubs
where it matters most never show it. Always on without a choice: goes against
the club's right to decide. A badge for open clubs: see 6.
