# Turnering (experiment)

A small tournament app for a training session, in plain JavaScript that runs
in a browser. It is an experiment to try the idea before it becomes part of
Laganda (a "Tournament" button for the people present at a session).

Two versions, the same tournament logic (`tournament.js`):

- `index.html` (`app.js`): one browser tab. Open it in a browser
  (double-click works; no server, no build, no dependencies). Everything
  lives in the page's memory: reloading the page starts over.
- `shared.html` (`shared.js`): one tournament for everyone who opens the
  page, served by the standalone server below. The setup is one document
  (`t/state`), each result its own (`scores/<tournament>~<match>~…`), so
  several people report at once; the clock is shared (`t/clock`). Knockout
  rounds after the first are derived from results. Opened as a file it runs
  in that tab only.

## What it does

1. **Players by ranking.** One per line, best first. A player's weight is
   their place from the bottom (the best of 16 weighs 16, the last 1).
2. **Teams.** 4 per team by default (4-a-side volleyball); with players
   left over, some teams get one more. A snake draft down the list: with
   teams a, b, c the players go a b c c b a a b c … (a full team is
   skipped). "Blanda om" draws at random and swaps players while that
   evens out the teams' mean weight. Teams can be named, and on the shared
   page leaders move a player by tapping the name and picking a team, also
   once the tournament has started.
3. **Group stage.** One or more groups (strongest teams spread out), every
   team meets every other once. Every slot fills as many courts as it can
   with matches in which no team plays twice (groups share the courts);
   teams with the most matches left play first, so nobody is left with a
   tail of matches on their own.
4. **After the group stage**, one of:
   - nothing (only the group stage, for few teams);
   - **A and B play-offs**: the better half by group position (then points,
     difference and points scored per match) to A, the rest to B; each plays
     every other once, so everyone in a play-off of the same size plays as
     many matches; the group results do not carry over;
   - **knockout and final**: 2, 4 or 8 teams, seeded across groups (1A v 2B),
     with an optional bronze match.
5. **Time.** For sets on time, choose either the minutes per set, and see how
   long the whole tournament takes, or the total time, and the app works out
   the length of the sets (rounded down to half minutes). The pause between
   the matches is counted; between two sets there is none.
6. **Results and tables.** A match is 1 or 2 sets, each on time (a clock
   with a beep) or to a number of points; a set won gives 1 point, a level
   set ½. Ties
   on points are decided by difference, points scored and the match between
   them. A final order when everything is played.

## Tests

```
node --test experiments/tournament/tournament.test.mjs
```

## Standalone server (no accounts)

`server/` runs the shared page for anyone with the link, without accounts:
`server.mjs` is plain Node (no dependencies). It serves the page, keeps
each tournament as a few JSON documents in memory and in one file per
tournament, and sends every change to all open pages (server-sent events).
`server/online.js` gives `shared.js` a small document database API on top
of it and tells the page its role.

- **The front page** (`/`, `server/apps.html`), which Laganda links to from the
  bottom of its pages and of the app's start screen, lists the small apps behind
  the address: the tournament (`/turnering`), feedback (`/feedback`,
  [`../feedback`](../feedback/README.md)), training (`/traning`,
  [`../training`](../training/README.md)) and the score counter (`/poang`,
  [`../score`](../score/README.md)). All run in this one server, so an
  update is one command and needs no change in Caddy. A new small app is a
  directory beside this one with a module that answers its own paths (as
  `../feedback/api.mjs`, mounted in `server.mjs`), its files in the Dockerfile
  and one more `<li>` on the front page. `server/http.mjs` has what they share:
  strict headers, keys, rate limits, request bodies and live streams;
  `server/recovery.mjs` has the [links by e-mail](#links-by-e-mail).
- **The look** is Laganda's (`look/laganda.css`: colours, Figtree, the mark at
  the top of every page, `docs/graphic-profile.md`), served from here and not
  from a font company. New small apps link the same file.
- **Roles and links.** "Skapa ny turnering" on the page `/turnering` makes a
  tournament and opens the leaders' page. Keys travel in the link's
  #fragment, so they never reach the server's or Caddy's logs, and the
  browser keeps them, so a reload keeps the role.
  - **Leaders** (`/t/<id>#key=<key>`) see and change everything, including
    the ranking list and who is in which team. Children may see a leader's
    screen, so once the teams are made the ranking list and the teams'
    strength are hidden behind "Visa spelarlistan", and members are listed
    alphabetically without their rank. Under "Turnering" they set
    the title, upload a logo (made at most 256 px and re-encoded in the
    browser) and choose whether teams may report their own results.
  - **Teams** (`/t/<id>#team=<team>.<key>`) see their own members, their
    own matches and the tables, report their own results (unless leaders
    turned that off), rename their team and add a picture of it. A team key is derived from the
    leaders' key (HMAC), so nothing more is stored and only leaders can make
    team links. The leaders' page has a QR code per team with its members
    (printable), an overview with only the big codes to show the children,
    and a search box: typing part of a child's name keeps only the teams
    with a matching child (the name marked), so handing out links goes
    fast; Escape shows all teams again.
  - **Watchers** (`/t/<id>`) see matches and tables.

  The server enforces this, not only the page: watchers never receive
  `t/private` (the ranking list and the teams' players) and a team receives
  only its own members from it (alphabetically, no ranks); a team may write
  only `names/<its id>` and, while reporting is on, results whose path and
  body name it as home or away; watchers write nothing.

- **Locked results.** Leaders lock a result ("Lås", or all played ones at
  once). The server then refuses every change of it, also from a leader's
  page that has not heard of the lock, until a leader unlocks it.
- **Pictures of teams.** Made at most 800 px and re-encoded in the browser,
  which removes the camera's data such as the place. The server sends them
  to leaders and teams only, never to watchers. Leaders can remove one; a new
  draw or "Börja om" removes all.
- **Limits.** Documents only at `t/state`, `t/private`, `t/clock`,
  `t/logo` and `pictures/<team>` (a PNG, JPEG or WebP data URL of at most
  200 000 characters), `names/<team>` and `scores/<tournament>~<match>~<home>~<away>`,
  256 KiB each, 2000 per tournament; new tournaments and writes are rate
  limited per address; a strict Content-Security-Policy.
- **Personal data.** Player names and the pictures teams add are stored, nothing else about
  anyone.
  The logs hold tournament IDs only. A tournament not changed for 30 days
  (`RETENTION_DAYS`) is deleted. The start page asks for first names or
  nicknames.

Run it locally: `node experiments/tournament/server/server.mjs` (port 8080,
data in `./data`), then open http://localhost:8080/turnering. Test:
`node --test experiments/tournament/server/server.test.mjs`.

### On a server

1. A DNS A record (and AAAA) for the name, e.g. `turnering.example.se`, to
   the server's address.
2. On the server, with Docker:

   ```
   git clone https://github.com/SweRavn/Laganda.git && cd Laganda/experiments/tournament/server
   echo TOURNAMENT_DOMAIN=turnering.example.se > .env
   docker compose up -d --build
   ```

   The training app's start page says who answers for the data when `.env`
   also has `OPERATOR_NAME` and `OPERATOR_CONTACT` (an e-mail address, say).

   Caddy gets the certificate by itself (ports 80 and 443 open in the
   firewall). Check with `curl https://turnering.example.se/healthz`.

3. Update: `git pull && docker compose up -d --build`. Data stays in the
   `tournament_data` volume ([backup](#backup)).
   Or let it [update by itself](#updating-by-itself).

If Laganda's Caddy already holds ports 80 and 443 on the same server, start
only the app (`docker compose up -d --build tournament`), connect it to that
Caddy's network (`docker network connect <network> tournament-tournament-1`)
and add a site block to that Caddyfile:

```
turnering.example.se {
	reverse_proxy tournament-tournament-1:8080 {
		flush_interval -1
	}
}
```

### Links by e-mail

In every app whoever made something can write an e-mail address: the leaders of a
tournament or a feedback session, the parent in the training app. The links are sent
there at once, and again when somebody writes the address under "Tappat bort en länk?"
at the bottom of the front page or any start page: then one e-mail has the links to
everything the address belongs to, in all the apps. The page gives the same answer
whether the address is known or not.

What is kept with each tournament, session or bank is a scrypt hash of the address and a
hint (`a…@example.se`), never the address; it is deleted with it. A hash of a guessed
address can still be compared: it is personal data. The leaders' link in the e-mail has
a key of its own, derived from what is stored, since the first one is only known by its
hash. Both open the same; whoever can read the server's disk can make it.

It needs a mail server, and is left out of the pages without one. In `.env`
beside `compose.yml`, with the same meaning as for Laganda:

```sh
SMTP_URL='smtp://user:password@smtp.example.se:587'
MAIL_FROM_ADDRESS=noreply@example.se
```

Port 587 is always encrypted too; `smtps://` is for port 465, which some hosts
block. Characters such as `%`, `'`, `@`, `/`, `:` and `#` in the user name or
password are written percent-encoded (`%25`, `%27`, `%40`, `%2F`, `%3A`,
`%23`). This asks for a password and prints it that way:

```sh
read -rsp 'Password: ' P; echo; printf '%s' "$P" | python3 -c "import sys,urllib.parse;print(urllib.parse.quote(sys.stdin.read(),safe=''))"; unset P
```

When an e-mail does not leave, the reason is in
`docker compose logs tournament | grep "could not send"`: `URI malformed` (a `%`
that is not encoded), `smtp 535` (user name or password), `smtp 550` to `554`
(the sender or the recipient), `smtp timeout` (a blocked port).

The links in the
e-mails start with `https://` and `TOURNAMENT_DOMAIN`; `PUBLIC_URL` is for
another address. Limits (`server/recovery.mjs`): six
e-mails an hour to one address, ten asked for from one place on the net and 200
in all.

### Backup

In Swedish, with how to put a copy back: [`backup/GUIDE.sv.md`](backup/GUIDE.sv.md). The
service `backup` copies tournaments and training banks every night to
`/var/backups/laganda-apps` on the same machine (`BACKUP_DIR`), owned by root and out of
the apps' reach, and deletes copies after 28 days. It guards against mistakes and faults
in the apps, not against losing the machine: a decision, since that is enough for the
small apps. Feedback is left out: it promises that everything is gone after ten days.

`GET /healthz/backup` answers 503 when the last copy is more than 26 hours old.

### Updating by itself

Step by step, in Swedish: [`server/UPPDATERA.sv.md`](server/UPPDATERA.sv.md).

Once, on the server, in the checkout's top directory with the branch `main`
checked out (it needs `jq`: `sudo apt-get install jq`):

```
git pull
sudo experiments/tournament/server/auto-update.sh on
experiments/tournament/server/auto-update.sh status
```

Every ten minutes it looks at `main`. When something under `experiments/` has
changed and all of that commit's checks on GitHub are green, it fetches it, builds
and starts it. If the server does not answer within a minute, the commit before
is started again, and the new one is not tried again. The data stays in its
volume: a version that would move it is not started. The server is away for some
seconds, so run `auto-update.sh hold` before a tournament and `release` after.
`off` turns it off. Nobody is told how it went: see `status`, or
`journalctl -u laganda-tournament-update`.
