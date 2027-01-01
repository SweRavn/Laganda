# 0109 — Statistics for the operator, without following anybody

- Status: accepted (proposal approved by the maintainer 2027-01-01)

**Context.** Whoever runs an installation wants to see load, growth and what is
used, and where people get stuck. Third-party tools were considered: the larger
ones need several more databases and some record the screen, which does not belong in a system with
children's data; the lighter ones add a service and do not cover the app.

**Decision.**

1. **Our own counters, in our own database.** Nothing is sent to anybody else.
2. **Only sums per day are stored**: page (the route's pattern, never the address),
   function, platform (web, iPhone, Android) and app version. Never person, club,
   group, IP address, device, text on the page or order of events. No identifier
   is made, and nothing is stored on or read from the device for it.
3. **A number under five is shown as "fewer than 5"**, also when it could be worked
   out from a total.
4. **Repeated presses** on the same control without anything happening are counted
   per page and control name from the code, never what the control says.
5. **People and clubs** are counted from what the system has for other reasons: how
   many were active in a day, as a number. Who is not kept for the statistics.
6. **Load and traffic** come from the host: processor, memory, disk, data in and out.
   Fine figures for 14 days, per hour for 90 days, per day for three years. Counters of use: 24 months.
7. **Off until the privacy notice says it.** A switch in the console (ADR 0107).
   It never holds up a page or a press; what cannot be sent is dropped.
8. Seen with the capability `maintenance`.

**As built: part A** (P3.48, migration 0237). The page `/ops/statistics` and
`GET /api/v1/ops/statistics`, with the permission `ops.maintenance.read`.
Part B is below.

- **Tables**, all in `ops`, read by operators with `maintenance` and written
  by the system: `statistics_samples` (one row per five minutes),
  `statistics_hours`, `statistics_days`, `statistics_counts` (clubs, people
  with a login, active people, logins per day) and `statistics_requests` (day,
  one of web, ios, android, other, and a sum). A test
  (`packages/db/src/statistics.integration.test.ts`) lets a table whose name
  begins with `statistics_` hold times, numbers and a word from a closed list
  only, and no reference to another table.
- **Where the server's figures come from** (point 6). The host's update
  service (ADR 0084 decision 5) runs `scripts/host-figures.sh` about every
  five minutes. It reads `/proc/stat`, `/proc/loadavg`, `/proc/meminfo`,
  `/proc/net/dev` and `df` of Docker's data directory, all readable by
  anybody on the host, and calls `ops.host_figures(jsonb)`, a fourth function
  of the role `laganda_host`, which checks every number again. No container
  gets a new right, a mount or Docker's socket. Data in and out is what the
  machine's own network interfaces carried: bridges, containers' interfaces
  and the loopback are left out.
- **Without the host's service** the worker writes what it can read where it
  runs (`ops:statistics`, every five minutes). In a container with Docker's
  ordinary runtime `/proc/stat`, `/proc/loadavg` and `/proc/meminfo` are the
  kernel's own, so processor, load and memory are still the whole server's;
  the disk is the file system the worker's container lies on; and data in and
  out would be the container's own network, so it is not read at all. Every
  row says whose it is (`source`: `host` or `worker`), the host's row replaces
  the worker's for the same five minutes, and the page says which it shows. A
  runtime that gives a container a `/proc` of its own (gVisor, Kata, LXCFS)
  would make the worker's figures the container's: the host's service is the
  answer there too.
- **One row per five minutes whoever writes**, so several workers do not
  count twice; several API processes each add their own requests to the same
  row of the day.
- **Requests by platform** are counted in the API's memory from the header
  `x-client-platform`, which the web server now sends as `web`; anything else
  (calendars, webhooks) is `other`. Each process adds its sums about once a
  minute with one statement and once more when it stops; what a process had
  not handed over when it died is lost. No request waits for it, and no
  request budget moved.
- **Active people** are counted once a night from the list of sessions each
  person already has in Valkey (what "Where you are logged in" shows): those
  with a session used during the 24 hours before the count. The number is
  stored; who it was is neither stored nor logged, and nothing new is kept
  about anybody during the day. **Logins** are a bare number per day in
  Valkey, added to where a session begins (the web's login, the app's first
  request of a new session) and stored the night after. Days are UTC.
- **Under five** (point 3): the API answers `"few"` for 0–4 clubs, people or
  requests, and gives no sum over days: the shares by platform are worked out
  from the numbers it gives, and the page's weeks (for three years) likewise.
- **Retention** (point 6): 14 days, 90 days and three years for the server's
  figures; three years for the numbers of clubs and people, which point 6 does
  not name; 24 months for the requests (a counter of use). The worker's
  `ops:statistics_daily` deletes them; `docs/gdpr.md` and `retention.ts`.
- **The switch of point 7 belongs to part B**: what part A stores comes from
  the server, and nothing is sent from anybody's device for it. Part A is
  always on.
- **The charts** are SVG drawn on the server, without a library, JavaScript
  or styles in the markup; lines in the text's own ink, a second line dashed,
  the scale and the times as ordinary text. A line has at most eighty points,
  each the highest of its piece of the time, so that a peak stays a peak. No
  hover: every chart has a link "Visa som tabell" that shows its figures as a
  table in the same page (`?table=cpu`), one table at a time. All nine tables
  in every page took it over the budget for a page's JavaScript (150 KB, which
  counts what the server sends along for the page), so a table is sent when it
  is asked for. Three years are shown month by month, and the tables of 90
  days week by week.

**As built: part B** (P3.48, migration 0240). Which functions are opened and
where somebody presses again and again. Off (`use_statistics`,
`FEATURE_USE_STATISTICS`) from the start. The maintainer approved the paragraph
in the privacy notice (`publicPrivacy`, "data") on 2027-01-01; each of its
sentences has to stay true. What remains before it is turned on is that a
lawyer reads it, which the console asks for.

- **Less than point 2 allows is stored.** A function is the help topic of its
  page or screen (`helpTopic`, `HELP_OF_SCREEN`), which both the web and the app
  have already. `ops.statistics_use` is a day, a platform, a topic and a sum;
  `ops.statistics_presses` the same and a control. The page's address, the
  route's pattern and the app version are neither sent nor stored. A page
  without a topic is not counted, nor are the operators' own pages, the public
  ones, the help, links with a token, or anything seen without logging in.
- **The names are a closed list that the API holds**
  (`apps/api/src/modules/statistics/use-names.ts`, written from the source by
  `pnpm statistics:names`): the topics that a page or a screen has, and every
  control name (`data-testid`, `testID`) written out in the source. A name put
  together from data is not in it. The API drops a topic it does not know and
  calls a control it does not know "other"; the body is a strict schema of
  names in small letters and small sums, so an ID, an address or a text is
  refused; and the database holds the two columns to the same format. The list
  is in no bundle.
- **Counted in memory on both sides.** The browser and the app keep sums
  (`packages/shared/src/ops/use-counter.ts`), send them about once a minute and
  when the page is left or the app goes to the background, and forget them,
  also when sending fails or there is no coverage. Nothing is written to or
  read from the device, and there is no identifier, order or time of day. The
  web's pages are separate documents, so in practice each sends one small
  request as it is left. `POST /api/v1/statistics/use` needs a login, so that
  not anybody can write, and does not pass on whose it was: it adds to the
  process's memory without SQL and answers 204, also when the function is off.
  A call holds at most 30 openings and 10 repeated presses, and an account can
  make 30 calls a minute. The calls themselves are left out of part A's
  requests by platform.
- **A repeated press** is the same control pressed at least three times within
  1.5 seconds, with nothing happening from the first press until 1.5 seconds
  after the last; many presses in a row are one. Anything at all counts as
  something happening, so that the figure is low rather than wrong. In the web:
  any change of the page, its scrolling, focus, a form sent or refused, a
  choice, a box that opens, a film that plays, a link that leads on (however
  slow), a request that begins or is waited for. Text fields, selects and maps
  are left out, and a disabled button gives the page no press to count. In the
  app: the shared `Button` and `LinkButton`, when no shared part of a screen
  is drawn again, no screen opens, no request begins or is waited for, nothing
  is queued and the app stays in front. Rows, choices, switches, tabs and
  controls a screen draws itself cannot be judged from there and are left out.
- **Nothing on the pages that are full.** The page carries one attribute when
  its use is counted. The script that the frame already fetches after the page
  is ready (`frame-keys.ts`) looks for it and fetches the counting when the
  browser is idle. Off, or with `navigator.globalPrivacyControl`, nothing is
  fetched, listened to or sent.
- **Whole fives** (point 3). The API sums the period per function and platform
  and then gives "few" under five and otherwise the number rounded down to a
  whole five. The periods overlap and a page can be read again a minute later,
  so exact numbers would give the few in between by subtraction. There are no
  totals, every function that can be counted is listed also when nobody has
  opened it, those without a number are in the order of their names, and a
  control is listed once it has reached five on one platform.
- **Retention** at most 24 months: `ops:statistics_daily` deletes a day on the
  night it turns 24 months, also while the function is off.
