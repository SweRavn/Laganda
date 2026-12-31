# Träning (experiment)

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
- **The personal link** (`#u=<key>`) logs passes, and only when the parent
  has turned it on writes exercises and programmes.
- **Without a key** nothing is shown.

Both keys stay in the address: a bookmark must open the same bank. A new link
of either kind closes the one before.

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
- An exercise in a pass has one weight, or one for each set (`weights`).
- A pass is saved while it is written. It waits in the browser until the
  server has answered, also over a reload.

## Life and limits

A bank that nobody has opened for a year (`LIFE_DAYS`) is deleted. The parent
can delete it at once. 300 exercises, 100 programmes and 2000 passes per bank,
3 MB; 2000 banks (`TRAINING_MAX_BANKS`) and 300 MB for all of them.

On the disk (`DATA_DIR/training`): one file per bank, written within a second.
Unlike the other small apps' data this is meant to last: **back up the
server's volume**. A deleted bank stays in the backups until those are deleted.

## Personal data

A first name or nickname, often a child's, and what was trained, with
comments. The start page says: write no surnames, nothing about injuries or
illness, and nothing about others. The logs hold IDs only.

## Not here yet

Part 2: pictures in exercises, comments on a whole pass from both, and the
chat. Part 3: saving a link as an app on the phone, and logging without
coverage from the start.
