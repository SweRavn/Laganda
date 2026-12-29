# 0102 — Attendance as a grid, and a check before members are invoiced

**Status:** Accepted (2026-12-29, the maintainer's request of that day). Parts A
(the grid) and B (the check) are built. Builds on ADR 0035 (attendance) and ADR 0065 (member fees).

**Context.** A leader can see how often each player came in a period, and who
came to one session, but not both together: who has begun to stay away is seen
only by opening session after session. And a player who has stopped, without
anybody having ended the membership, is invoiced for the next term. The
treasurer finds out when the invoice is disputed. The attendance says it
earlier, but the treasurer does not see it, and should not see all of it.

**Decision.**

1. **A grid for the group:** players in rows, sessions in columns with the date
   as heading, a mark in each cell (came, did not come, had said no, not
   marked) and the share at the end of the row. Marks differ in shape and have
   a text, not only a colour. A session's heading leads to its attendance.
   Guests are listed last. It is read by those who read the group's attendance
   today; nobody else gets it, and members never.
2. **Before invoices go out the treasurer is warned** about people with low
   attendance, in the run's preview where those without a payer are listed.
   The club sets the limit in per cent. **It is off until the club has set
   one.**
3. **What is counted:** the share that the group's page shows, in the groups the
   fee is for (all the person's groups for a membership fee), over the last
   period as long as the one that is invoiced, at most 12 months back and never
   before the person joined. Sessions nobody took attendance at, and those the
   person was not called up to, are not counted. With fewer than five
   sessions there is no warning, as there is nothing to go by; how many people
   that is true of is shown as a number.
4. **The treasurer sees no attendance:** only the name, the group and that the
   person is below the club's limit. No share, no dates and no reason, as a low
   share can be an injury or something at home. The leader knows.
5. **A warning is a question and stops nothing.** For each person the treasurer
   can invoice as usual, leave the person out of this run, or ask the group's
   leaders, who answer "still with us" or "has stopped" and nothing more. A
   person left out is listed on the run and offered in the next. Nobody's
   membership ends by itself; "has stopped" leads whoever keeps the register to
   the page where it is ended.
6. **The warnings are worked out for the preview and deleted with it.** They are
   not history about a person. What is kept is that somebody was left out, by
   whom, and the leaders' answer, as long as the run.

**Consequences.**
- Attendance is used for something new. The club's basis is its legitimate
  interest in right invoices. `docs/gdpr.md`, the privacy notice and the record
  of processing say it before it can be turned on, and the page where the limit
  is set says that members can read it.
- Protected identity: such a person is never in the warnings; the number of
  people not checked counts them.
- The run's job reads attendance per person from the person's index, in
  batches; the grid is read in pages of people and of sessions.
- No running cost of its own.

**Alternatives considered.**
- *Showing the treasurer the share or the grid.* More than the question needs.
- *Leaving people out by themselves.* A club would lose money for somebody who
  was ill, and a machine would have decided about a member.
- *A reminder to leaders each month about those who stay away.* A good thing
  for other reasons, but it is about care and not invoices; not decided here.

## As implemented

**Part A — the grid (P3.40, 2026-12-29).**

- `GET groups/:id/attendance/grid` (`group.attendance.read`): at most 100
  sessions and 100 people a page, with a key back in time (`before`) and one
  forward among the people (`cursor`). Two statements, one for the rows and one
  for the cells, besides those every group request makes.
- The share is `attendanceShare` in `packages/shared` (present of present,
  absent and had said no); the summary, the grid and part B use
  it. Its `counted` is the number of sessions with a mark, which the "fewer
  than five" of decision 3 is about. It is for the whole period, whichever
  sessions are shown.
- A cell is empty where the person was not on the session's list, and `?` where
  they were but nobody marked them. A mark made on somebody outside the list
  shows.
- Guests are the group's own (ADR 0101) and those from outside it who were
  called up to a session or came to one. The second kind is only in the grid.
- **The newest session comes first**, beside the names: who has begun to stay
  away is seen without scrolling.
- Web: the grid is the first view of the group's attendance page and the numbers
  of P1.5 the second (`?view=numbers`). An ordinary table that
  arrives whole and needs no scripts.
- App: the last 90 days, kept in the cache. Names, dates and shares stay in
  place; a name opens the person's sessions in words, which is also how a screen
  reader reads the grid. It is the only screen that turns: every other says
  "portrait" to the navigation library. iOS also needs the directions in
  `app.config.ts`, and so a new build; turning is to be tried on an iPhone
  in P4.2.

**Part B — the check (P3.40, 2026-12-29).**

- `fee_settings.attendance_limit_percent` (1–100, off when empty), on the fee
  settings' page. A client that does not send it changes nothing; turning it
  off also removes the warnings of previews that wait.
- **What is asked.** One question per person and fee: from the first period
  the run invoices to the last one, as many days back from today, twelve
  months at most and never before the person came to the fee's groups (or the
  club, for a membership fee). A person in several of the fee's groups gets
  one share over all of them. `attendanceBelow` in `packages/shared` answers
  below, enough or too few to go by, from `attendanceShare`; "below" is
  strictly below the limit.
- **What is kept.** `fee_run_people` says who is below and who is left out,
  `fee_run_people_groups` in which groups, whether their leaders were asked and
  what they answered. No share, date or count is stored, sent or logged, and
  the run's audit events never name the person. `fee_invoice_runs.not_checked`
  is one number: too few marks and protected people together, so that a protected
  person is not told apart. When a run is sent a trigger removes the warnings and
  keeps those left out; a run thrown away takes all of them.
- **Leaving out** works the preview out again (202), as if the person were
  exempted this once: a sibling's discount and the family's cap follow. Those
  left out are part of the preview's checksum. The next run offers them, since
  only invoiced periods are skipped.
- **Asking.** `group.member_questions.answer` is derived: those who both lead
  the group (or one above it) and read its attendance. They get one notice an
  hour per group, without a name or a reason. **Nobody is asked about
  themselves or their own child**: the question goes to the other leaders, and
  if there are none the treasurer is told so and nothing is sent. An answer can
  be changed until the run is sent.
- **Not one of the assessed functions** (`ASSESSED_FUNCTIONS`): nothing is
  published, no new data is collected and no decision is made by itself. The
  legal basis and the retention are in `docs/gdpr.md`.
- The older endpoint that computes and sends in one request (ADR 0065) shows no
  preview and so has no check.
