# Egen träning (experiment)

A small app for training at home: a bank of exercises for one person,
programmes made of them, and a log of the passes. A parent makes programmes
and follows along. No accounts, two links per bank.

Plain JavaScript, no build step, no dependencies. It runs in the same server
as the tournament ([`../tournament`](../tournament/README.md), "Standalone
server"), so installing and updating is described there and one command does
all of them.

| Path | What |
|---|---|
| `/traning` | a new bank, and those opened in this browser (`start.html`, `start.js`) |
| `/traning/<id>` | a bank (`bank.html`, `bank.js`, `online.js`) |
| `/api/traning/…` | the API (`api.mjs`) |

Run it locally: `node experiments/tournament/server/server.mjs` (port 8080,
data in `./data`), then open http://localhost:8080/traning. Test:
`node --test experiments/training/*.test.mjs`.

## Links and who may do what

The keys travel in the link's #fragment and in the `Authorization` header,
which Caddy leaves out of its access log.

- **The parent's link** (`#p=<key>`) sees everything, writes exercises and
  programmes, makes new links and deletes the bank. It does not log passes.
- **The athlete's link** (`#u=<key>`) logs passes, and only when the parent
  has turned it on writes exercises and programmes.
- Both comment on a whole pass and write in the chat, and delete what they
  wrote themselves. Only the parent adds pictures.
- **Without a key** nothing is shown.

Both keys stay in the address: a bookmark must open the same bank. A new link
of either kind closes the one before. Both keys are made from a secret in the
bank's file, so whoever can read the server's disk can open the banks. (Banks
from before the e-mails below have a first parent's key that is only known by
its hash; a second one opens the same bank.)

## Links by e-mail

A parent can write an e-mail address, when the bank is made or later. Both
links are sent there at once, and again when somebody writes the address at
the bottom of the start page. The page gives the same answer whether the
address is known or not. The bank keeps a scrypt hash of the address and a
hint for the parent (`a…@example.se`), never the address; it goes with the
bank. A hash of a guessed address can still be compared: it is personal data.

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
another address. Limits: three e-mails an hour to one address, ten asked for
from one place on the net and 200 in all.

## Exercises, programmes and passes

- `catalogue.js` has the exercises and programmes everybody gets. Raise an
  exercise's `v` when its text changes. A ready programme is copied to the
  bank, where it can be changed.
- Every exercise has a category: the eight in the catalogue or one of the
  bank's own. Lists are searched and sorted by it.
- Texts are Laganda's Markdown. `markdown.js` is made from
  `packages/shared/src/markdown.ts` by `node build-markdown.mjs`; a test fails
  when it has fallen behind.
- A pass keeps the wording each exercise had when it was done (`versions` in
  the file), also after the exercise is changed or deleted.
- An exercise in a pass has a row for each set (`rows`: amount, weight, done), so
  that sets of different exercises can be done in turn. It starts with the
  programme's number of sets, or three. `sets.js` reads passes from before that.
- Exercises can be imported from a Markdown file: `import.js` reads it, and
  `mall.md`, which the app offers, shows how it is written. A main heading is an
  exercise; `Kategori:`, `Set:` and `Antal:` under it are optional; the rest is
  the description. The page shows what it found before anything is saved, skips
  own exercises with the same name unless told to replace them, and can make a
  programme of them all.
- A pass is saved while it is written. It waits in the browser until the
  server has answered, also over a reload.

## Pictures, comments and the chat

- Pictures stand in the Markdown of exercises and programmes as Laganda writes
  them, `![what it shows](picture:<id>)`. The browser makes them smaller; the
  server takes only JPEG and removes everything but the picture (`jpeg.mjs`:
  where and when it was taken). They are fetched with the key, never by an
  address that works on its own. One that no text has is deleted after a day.
- A comment on a pass and a chat message are the same thing (`messages`), with
  or without a pass. They wait in the browser like a pass does. They can be
  deleted by the one who wrote them but not changed. A pass takes its comments
  with it.
- What is new is counted in each browser. There are no notices on the phone.

## On the home screen and without coverage

- `sw.js` keeps the app's own files, so the pages open without coverage. The
  server writes the files' names and a version into it. After an
  update a page opened with the old version is opened again by itself.
- The page keeps a copy of the bank in the browser (`store.js`), with the
  pictures of its programmes, and shows it until the server answers. It is
  deleted when the bank is, when the link is replaced or taken from the list.
  Passes, comments and messages can be written without coverage; exercises and
  programmes can not.
- Android: a manifest per link, without the key, since the browser may send it
  away to have the icon made. The icon finds the key in the browser.
- iPhone: no manifest, so that the icon keeps the whole address. The app has a
  storage of its own there and must be opened once with coverage.
- The icons `look/icon-*.png` are drawn from `look/icon.svg`.

## Life and limits

A bank that nobody has opened for a year (`LIFE_DAYS`) is deleted. The parent
can delete it at once. 300 exercises, 100 programmes and 2000 passes per bank,
5000 messages of 1000 characters, 3 MB; 100 pictures of 1 MB. 2000 banks
(`TRAINING_MAX_BANKS`), 300 MB for all of them and 2 GB for all pictures
(`TRAINING_MAX_PICTURE_BYTES`).

On the disk (`DATA_DIR/training`): one file per bank, written within a second,
and a directory with its pictures.
Unlike the other small apps' data this is meant to last: **turn on the
server's [backup](../tournament/README.md#backup)**. A deleted bank stays in the backups until those are deleted.

## Personal data

A first name or nickname, often a child's, and what was trained, with
comments. The start page says: write no surnames, nothing about injuries or
illness, and nothing about others. The logs hold IDs only.
A parent may add an e-mail address ("Links by e-mail").
