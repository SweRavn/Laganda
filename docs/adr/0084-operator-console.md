# 0084 — The operator console: prepared actions, and never a way round the clubs

**Status:** Accepted (the maintainer's decisions of 2026-12-25). Parts A–D
of P3.26 (the database, point 9; the console's ground, points 1–4 and 8;
messages to the clubs, point 7; support, point 3) and the server's updates of
part E (point 5) are built, and the rest of the server's (part E2); the rest
is not. Builds on ADR 0025
(authorization), 0045 (billing), 0070 (deployment), 0074 (vault) and the
[manifesto](../../MANIFESTO.md).

**Context.** Whoever runs Laganda works in a terminal, in SQL and in Zitadel's
console. `/ops` exists since P1.13, with club types, plugins, applet reviews,
watched sources, suspicious networks and billing, but shows nothing about how
the system is doing, cannot help a club and cannot reach the clubs. Support is
to be shared by a community later. A console is also the best target an
attacker can find: one login that reaches everything.

**Decision.**

1. **One console, `/ops`, extended.** Not a separate app. It answers "is
   anything wrong, and what do I do about it" on its first page.
2. **Prepared actions, no free tools.** No SQL, no shell, no "log in as". Each
   action is written in code, does one thing, asks for a reason, needs a second
   factor (a recent sign-in for the serious ones) and writes an audit event.
   One that concerns a club shows in the club's own log, with an explanation
   written for the club's managers: a field of its own beside the internal
   reason, required, and the form says who reads which.
3. **Operators do not see club data.** What is on the platform's level (state
   of the club, its administrators' number, jobs, invoices) is enough for most
   help. The rest needs the club's own yes: `support_access_grants`, given by a
   club manager for a chosen time, ended at any time, visible in the club's log.
   Protected persons stay hidden also then (ADR 0022). There is no exception
   for emergencies.
4. **Several kinds of operator.** Capabilities (`support`, `clubs`,
   `billing`, `messages`, `maintenance`, `operators`) instead of one role
   that may do everything. A volunteer in support gets `support` and nothing
   else. The last holder of `operators` cannot be removed.
5. **The web never controls the server.** No container gets Docker's socket
   or the host's keys. The console writes a request ("deploy v1.8.0"); a small
   service on the host (systemd, outside Docker) fetches it, checks it against
   its own rules and runs the scripts that exist (`deploy.sh`, `refresh.sh`,
   `auto-updates.sh`). It knows a fixed list of actions, takes only signed
   releases of this repository that are newer than the running one, and can
   be switched off on the host. Someone who takes over the console can at worst
   install a genuine release. Production gets it after a week on the test
   server.
6. **App updates are signed elsewhere.** The key stays on the maintainer's
   computer (P3.17). The console shows published updates, and releases to
   production, pauses and withdraws what is already signed.
7. **Messages to the clubs** go to club managers, or also boards, treasurers
   or everyone, as inbox, push and email. Critical ones (security, personal
   data) cannot be opted out of and ask for a confirmation that they were
   read. The sender sees numbers and which clubs have not confirmed, never
   names or addresses. News
   goes to club managers, who may turn it off, and to all members only when the
   operator chooses it.
8. **The console is not the only way.** When the system is down, so is the
   console. Every action has its script in the documentation, and an encrypted
   list of the club managers' contact details follows the backup vault, to be
   opened only with the operator's own key.
9. **PostgreSQL is watched by numbers, not by its log.** A nightly job stores
   each statement's calls, time and pages from `pg_stat_statements`, which
   holds the text without values. Plans come from `EXPLAIN (GENERIC_PLAN)`,
   which neither runs the statement nor contains values. `auto_explain` and
   `EXPLAIN ANALYZE` stay development tools: their plans contain values, which
   can be personal data. The report proposes; an index is only ever changed by a
   migration.

**Built in part B, and decided there.**

- A capability is a row with its own validity
  (`platform_operator_capabilities`), and each `ops.*` permission belongs to
  one capability. An operator has a short name the other operators see
  ("Support 2") instead of their own. A volunteer has the date of the
  confidentiality agreement and, by the database, `support` only.
- The reason is kept in `ops.operator_actions`, for operators, as long as the
  audit log: it can hold what the club's managers should not read (who called,
  what the board wrote). They get the explanation instead (the maintainer,
  2026-12-26): a column of the audit event (`audit.events.explanation`), set
  for every event of the transaction and read by those who may read the club's
  log, never with which operator it was. It covers a club's access, managers,
  more time, plan, trial, payments, credit notes and invoices. A new club has
  the answer to the applicant instead. The operators' part of confirming an
  administrator's suspension gets both fields when it gets a page (part D).
- The two texts are required by the API too. For the operators' endpoints that
  are older than the console this breaks `/api/v1` (ADR 0029): only this
  web's console calls them, and it is released together with the API. They
  are listed in `packages/api-client/breaking-changes-allowed.txt`.
- `GET /me` says whether the caller is an operator, from what the
  authorization has read already. Only then does the web show the console in
  the user menu and in the function search, each page by its capability.
- A new manager is invited by email, never chosen from the members: the
  operator does not see them. It is possible only while the club has at most
  one manager, never for the operator's own address, and an earlier invitation
  from an operator ends with the next one.
- Such an invitation would otherwise let an operator open a club's members to
  an address of their choice. So everyone who administers the club
  (`club.roles.manage`) is told at once when it is sent and when it is
  accepted, by email and in the app, and cannot turn that off: when it was
  sent, from which day it can be accepted, where to revoke it and how to
  object; not which operator, not the internal reason, and not the address (the club's own
  list of invitations shows it, as for every invitation). While anyone
  administers the club it opens only after seven whole days
  (`OPERATOR_INVITATION_WAIT_DAYS`), counted when it is accepted: if the last
  one leaves in the meantime it opens at once, and a new invitation starts the
  days again. The recipient's email and page say from which day. A club with
  nobody left has nobody to ask, and the invitation opens at once.
- The older endpoint that appoints a member directly
  (`POST /ops/clubs/:clubId/managers`) would have been a way round this. It now
  refuses while anyone administers the club, and never appoints the operator.
- An operator sees whether somebody who administers the club has opened the
  app since the invitation was sent: yes or no
  (`ops.invitations_seen`, an invitation's ID and nothing else), so that a
  mistaken request is noticed. The API keeps in memory, for a minute, which
  clubs have an invitation nobody has seen, so that opening the app costs
  everyone else nothing. The first page counts the clubs with an open
  invitation, for every holder of `clubs`.
- What this does not stop is somebody with the server's own database password.
  Those changes are in the record history and need the host.
- Appointing an operator by address tells whoever holds `operators` whether
  that address has a login. Logging someone out does not tell.
- The first page and the lists read numbers the worker has stored
  (`ops.system_status` every five minutes, `ops.club_stats` and
  `ops.applet_stats` nightly), so the console costs the same however large the
  installation is. A failed job is shown by task and one of a few causes, never
  its payload or its error text.
- Pausing an automation for everyone is the review's `block`. Allowing it
  again does not start it in the clubs: each turns its own on.
- "A script for every action" (point 8) became tested SQL in
  [production.md](../operations/production.md#without-the-console) for the
  actions that had no command. The list of managers' contact details in the
  vault came with the messages (part C).

**Built in part C, and decided there.**

- "Managers" are everyone who administers a club (`club.roles.manage`), the
  same people who are told of an operator's invitation. Boards and treasurers
  as audiences of their own are not built: point 7 is narrowed to managers, or
  every member. A person who manages several clubs gets one notice, and
  confirms for all of them. A club has confirmed when one of its managers has.
- Three kinds. **Security** goes to every manager by notice, email and push whatever
  their settings (push still waits for quiet hours, the email does not) and
  asks for a confirmation; one reminder after 24 hours, also to whoever has
  become a manager since. **Operations** follows the settings for the club's
  administration. **News** has a category of its own (`platform_news`) that can
  be turned off. Only news can go to every member (and the guardians who get a
  child's messages), after the operator has ticked that it concerns them.
- A message to every member needs a second operator with `messages`, when there
  is one. With a single operator the tick, the count and the second factor have to do.
- What is sent is what was on the screen. The worker counts the audience after
  each change; the button says how many people and clubs, and the API refuses
  if the version or the numbers are others than it said, if a language that
  somebody reads has no text, or if the template's brackets are left.
- The operator sees counts, and the clubs' names. Who got, read and confirmed it
  is in `platform_message_receipts`, which the database shows to the person
  themselves and never to an operator. The club's own log says that a message
  came and who confirmed it. Someone who only reads the email does not count as
  having read: there is no tracking in the emails, and the page says so.
- Sent club by club, one transaction each, so that a run that stops goes on
  where it was. A row per person and message stops a second copy.
- Kept for 24 months, then deleted with the receipts.
- The contact list is a part of each run of the vault, written by the backup
  sidecar as the database's superuser and by nothing else. The API and the worker
  cannot read it (tested). It is piped to `age` and is never a file; reading it prints
  it. A person with a protected identity is a line without details: ADR 0022
  has no exception for emergencies, so neither has the list. Without a vault
  there is no list, and the console says so.

**Built in part D, and decided there.**

- A case (`support_cases`) belongs to a club. Whoever holds
  `club.support.manage` (the club manager from the start) writes, reads and
  answers it; losing the permission ends that at once, also in a case one
  wrote. What is written is encrypted (ADR 0032) and shown as text only: no
  link and no markup, whoever wrote it. Notices, jobs and events have IDs
  only.
- Of the page a case is about, its kind follows (`/clubs/:id/members`): the
  browser takes out what looks like an ID or was typed before it is sent, the
  API does the same again, and a page outside a fixed list of routes follows
  not at all. The person sees it and can leave it out. The version is the
  installation's.
- **What access opens is four pages and nothing else**: the club's settings
  (name, country, language, time zone, state, how one joins), its groups by
  name, its roles with their permissions and how many hold them, and a list of
  members with name, member number, status, kind of membership and groups.
  Read only. Never a protected identity, nor how many are left out; never
  addresses, phone numbers, email, birth dates, personal identity numbers,
  pictures, dietary or health data, chats, documents, attendance or money.
- This **narrows** what a grant did before (ADR 0025): it made the operator an
  insider, who read the register, rosters and a club's open pages through the
  ordinary endpoints, and nothing told the club what was read. No ordinary
  endpoint knows of support access any more.
- Access belongs to a case and is for whoever handles it. Taking a case over
  does not bring it along. It is given for 1, 24 or 72 hours by somebody with a
  second factor, and taken back without one. It ends by its time, when it is
  taken back, when the case is closed or changes hands, and when the giver may
  no longer give it. The database decides that in the same statement that
  reads, so it ends in the middle of a session; no such answer may be cached.
- Every page opened is written in the club's log first, in the same transaction:
  what, when and by whom. The case shows the same list.
- **The club sees which operator it deals with** (the short name): in the case,
  and in the log for what was read. An exception to part B, where the log never
  says which operator: here the club gives one person access and must know whom.
- Taking, answering and closing a case need the internal reason and the
  explanation, like every action that concerns a club; the form has both filled
  in. An operator cannot take a case they wrote themselves.
- Notes are for operators: neither the club's pages, its log nor its record
  history show them. They are part of what a person can ask for about
  themselves, so the form says to write only what one can stand for.
- A case that waits for the club closes after 30 days. A closed one is deleted
  after 24 months, with messages, notes, access and the internal history.
- A volunteer with only `support` gets 403 from every other `ops.*` endpoint,
  and the database holds them to that capability (part B). The first page
  counts the cases that wait, for holders of `support`.
- A suspension that waits for an operator (ADR 0087) has its page: the club and
  the reason as a code, never the person. It is listed only when the club has
  no other administrator who could confirm, never to somebody who is part of
  it, and is confirmed with a recent login and both texts. Before, any
  operator could confirm through the club's own endpoint, without either;
  that is closed.

**Built in part E, and decided there.** The server's updates; the app's
(point 6) keep their scripts. The view is in the app
(Settings → "Updates of the server") and at `/ops/updates`, for operators with
`maintenance`. Commands: `docs/operations/production.md`, "Updating from the app".

- **The test server follows `main` by itself.** `scripts/server-updates.sh`
  (systemd, every five minutes, only with `TEST_SERVER=true`) takes the newest
  commit of `main` when every workflow run of its push is green on GitHub, the
  five workflows that every push starts are among them, and its images are
  signed by the images workflow for that very commit. It copies the databases
  first (three copies are kept) and runs `deploy.sh`. No answer, a refusal or a
  missing run is "later", never "green". A version that fails is not tried
  again; the next commit is.
- **Production updates only when an operator asks.** The API writes a row in
  `ops.requests`: one action, a release's version (`vX.Y.Z`, checked by the
  database too) and whether it is urgent. It cannot say how it went. One request
  can be open at a time, so two presses are one update; one that nobody has
  fetched within an hour is over. Who asked and why are in the audit log and in
  the operators' list; the host is not shown a request without them.
- **The host believes nothing.** The script checks again: the form of the
  version, that the tag exists and is a part of `main`, that it is newer than what
  runs, that the images are signed by the images workflow *for that tag and
  commit* (so another release's or `main`'s images under that name do not pass),
  the week on the test server or the urgent mark, the hold, and three updates a
  day at most. Then it runs `deploy.sh`, which verifies what it pulls once more.
  Somebody who has taken over the console can install a genuine, newer release
  too early, and nothing else. `scripts/test-server-updates.sh` tries the rest.
- **The host's way into the database** is the role `laganda_host`: three
  functions (fetch the request, say how it goes, report the state; five since part E2) and no table.
  It has no password, so it can log in only inside the database's container,
  through Docker, where whoever is already has everything.
- **How production knows of the week.** The test server says at
  `/api/v1/meta/test-server`, to anybody, which commit it runs. It is not asked
  *since when*: production asks every quarter of an hour and writes down the
  answer with its own clock. A release has had its week when every answer for
  seven days was its commit or a later one of `main` that contains it, without a
  day of silence. No secret is needed, because there is little to gain by lying:
  a test server somebody else controls can make a release look tested after a
  week of lies, but it must still be signed, newer and asked for by an operator.
  Alternatives: a shared secret or a signature from the test server (one more
  key to keep, and it proves only that the liar has it); a mark on GitHub made
  by the test server (it would need write access there); trusting the server's
  own "since" (then one lie is enough).
- **"It or a later commit"**, because the test server moves on with `main` many
  times a week and would otherwise never run one commit for seven days. What a
  release contains has been run for a week; that exact combination may have run
  for less. Whoever wants that too holds the test server at the release
  (`server-updates.sh hold`).
- **An urgent security fix** skips the week, and only the week. The operator
  writes which fault; the host cannot judge the reason, only that there is one.
- **Notices instead of email:** one for each outcome, in the app, to operators
  with `maintenance`, from the lines of `deployments.log`, so an update by hand is
  told as well. One that failed is pushed. Never by email. The small apps'
  server has no accounts and no secret, so it can tell nobody: its log is on it.
- **The small apps' server** (`experiments/tournament/server/auto-update.sh`)
  does the same as the test server in a smaller way: only when something under
  `experiments/` has changed, back to the commit before when it does not answer,
  and never a version that would move the data's volumes.
- **One at a time:** the lock is the one that `deploy.sh`, `refresh.sh` and
  `install.sh` share, and `hold` stops the weekly updates too.

**Built in part E2, and decided there.** The rest of the server: the host's part,
the API, the page and the app's view. Commands and what to do when it fails:
`docs/operations/production.md`, "The rest of the server from the web".

- **Seven names, and nothing beside them:** `refresh`, `weekly_on`, `weekly_off`,
  `hold`, `release`, `os_install`, `restart`. They go the same way as a new
  version: a row in `ops.requests` with who and why beside it, fetched by the
  same timer, one open at a time together with the versions. The database refuses a version
  or any other value with them. The test server takes them too; it is only its
  version that follows `main`.
- **Two units run as root, and only these:** `laganda-os-upgrade.service` and
  `laganda-os-restart.service`, each a script of some lines in
  `/usr/local/lib/laganda-host`. They are copies made by
  `sudo scripts/server-maintenance.sh on`: the checkout is the owner's, and
  an update of the version changes it, so root must not run anything there. The
  price is that new scripts need that command again; the console says when.
- **Started with `sudo`, for two whole commands**, not by polkit or a file that
  systemd watches. A polkit rule is a program in JavaScript that sees a unit's name and
  a verb, and depends on polkit's version; a watched file says nothing back
  and starts again when it is not removed. A line in sudoers can be read by
  anybody, and every use is in the machine's log.
- **The packages: `apt-get upgrade` with fixed options, not
  `unattended-upgrade`.** The latter was looked at first, because most machines
  have it. It takes only security updates unless its settings are changed, so the
  rest would wait for ever for somebody to log in; and with the automatic restart
  that production.md recommends, it restarts the machine by itself when it is
  done, by default at once. It goes on doing its nightly work. New packages are
  allowed, since a new kernel is one; `--no-remove` stops anything that would take
  one away; changed configuration files stay.
- **Docker's packages are never installed from here:** that restarts the
  daemon, every container, and the service that follows the installation. They are
  counted and shown, and installed by hand.
- **Services are not restarted after an installation** (Ubuntu's `needrestart` is
  asked to wait: it would restart the unit it runs in). The console says that a restart is
  advised.
- **Nothing runs twice.** Before anything is done, the host writes down which
  request it is, when, and which start of the machine. A run that finds
  a request under way begins nothing: it follows the packages to their end, reads
  the log, or sees that the machine has started anew and then waits for
  `smoke.sh`. While packages are being installed `take_lock` fails for everybody,
  also when the one who asked is gone.
- **A hold set on the server is ended on the server.** One from the console says so
  in its file. Whoever takes over the console must not be able to end what
  somebody has stopped for a reason.
- **The weekly run is turned off with a file, not the timer:** a timer needs root.
- **Limits:** three of each a day; no restart within half an hour of the last,
  which root's script holds too; a request that waits for an hour is over.
- **One page, `/ops/updates`.** It begins with one sentence: whether the server
  is up to date, and the list of what there is to do. Then the version (part E),
  the services, the machine, the pause and the last twenty runs. It never calls
  a server up to date that says nothing about its services and its machine.
- **Every button says what it means before it is pressed**, asks why, and needs
  the second factor and a recent login, as a new version does. A restart may be
  asked for also when none is needed, and the form says that. A button that
  cannot be used is replaced by the reason and what to do instead, one text for
  each value of `blockedBy`; the commands that somebody with root runs are shown
  as they are typed, and are not translated.
- **The page follows the work by asking whether the server answers, and only
  then for itself.** During a restart the web is away too, and a page that
  cannot be fetched would be replaced by the browser's error. While nothing
  answers the page says so and keeps what it showed. Without JavaScript a link
  reads the page again. An outcome stays at the top for a day; after that the
  list of runs has it.
- **The app shows, and the web does.** The app's screen says what waits on the
  machine, whether a restart is needed, a pause, and work that is under way,
  and opens the page. The seven actions each need their explanation and their
  reasons for a no; said in the app's small view they would be said worse. Since
  nothing is done from there, what the app remembers can never be acted on. A
  version is still updated from the app.

**Consequences.** More surface to protect: the `ops.*` permissions get a
matrix test of their own, per capability. The host's service is new code with
high privileges and is kept small enough to read in one sitting. Self-hosted
installations get the console as well, without billing.

**Running cost.** None worth counting: some megabytes of statistics a month
and one email per club manager and message.

**Alternatives.** Portainer, pgAdmin or a ready-made admin panel: quick, but
they give full access without the club's yes, reasons or audit. Docker's socket
in a container: the same as root on the server. Letting operators act as a
club's manager: the usual way elsewhere, and exactly what the clubs should
not have to trust us with.
