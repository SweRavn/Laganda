# Poängräknare (experiment)

A score counter for the side of the court: two big numbers, one on each half of
the screen, for tennis, padel, badminton, table tennis, volleyball, beach
volleyball, handball, football and basketball, or a match set up by hand.

Plain JavaScript, no build step, no dependencies. It runs in the same server
as the tournament ([`../tournament`](../tournament/README.md), "Standalone
server"), so installing and updating is described there and one command does
all of them.

| Path | What |
|---|---|
| `/poang` | the matches to choose from, the form for one's own, the help (`start.html`, `start.js`) |
| `/poang/match` | the board (`match.html`, `match.js`) |
| `/poang/sw.js`, `/poang/app.webmanifest` | for working without coverage and on the home screen (`sw.js`, `api.mjs`) |

Run it locally: `node experiments/tournament/server/server.mjs` (port 8080),
then open http://localhost:8080/poang. Test:
`node --test experiments/score/*.test.mjs`.

## Everything stays in the phone

The server only hands out the pages (`api.mjs`): there is no API, and a test
fails if a script starts to send anything. The match, the teams' names, the
last setup made by hand and two choices are kept in the browser's
`localStorage` (`store.js`, keys `poang-match`, `poang-own`, `poang-prefs`),
so a match survives a reload and a closed browser. A browser that refuses to
keep anything still works while the page is open; the setup then travels to
the board after `#` in the address, which is never sent. No accounts, no
links, no personal data on the server, nothing to delete there.

After the first visit the pages open without coverage (a service worker with
the app's own files, as the training app). A new version is taken the next
time the page is opened, never in the middle of a match.

## The rules (`score.js`)

No page and no storage in it. A match is its setup and the list of what has
happened (`{ t: "point", team }`, `minus`, `next`, `end`, `swap`, `serve`,
`mode`); the score is worked out by playing the list again (`replay`). Undo
drops the last thing, so it is right across a set and the end of a match.
"Minus" takes away that team's last point in the set being played (in tennis:
in the game being played, or the point that just won a game), so it never goes
below 0, and the point that won a set can be taken back until "Nästa set" is
pressed.

A setup is plain data (`PRESETS`), of three kinds:

| Kind | Presets | Rules |
|---|---|---|
| `sets` | Badminton 3 × 15 (from 4 January 2027): two clear from 14–14, 21 at most, ends at 8 in the third. Badminton 3 × 21: 30 at most, ends at 11. Table tennis: best of 5 to 11, two serves each and one each from 10–10, ends at 5 in the deciding game. Volleyball: best of 5 to 25, the fifth to 15, ends at 8 in the fifth. Beach volleyball: best of 3 to 21, the third to 15, ends every 7 points (5 in the third). One set to 25 or 15 | points to a number, two clear or not, a highest score, another number in the last set; who serves; when ends change |
| `tennis` | Tennis, padel | 0 15 30 40, lika, fördel; sets to 6 games with two clear, a tiebreak to 7 at 6–6; ends after every odd game and every 6 points of a tiebreak; choices: best of 1, 3 or 5, the next point wins at lika ("avgörande boll", in padel "gyllene poäng"), a match tiebreak to 10 in place of the last set |
| `periods` | Handball, football, basketball | the points go on over halves or quarters; "Nästa period", extra time as one more period, "Avsluta matchen"; +1, +2 and +3 in basketball |

When the rules say change ends, the board says "Dags att byta sida" with a
button that swaps the halves; play can go on without pressing. The menu has
the choice: remind, swap by itself, or nothing. "Byt sida" is always among the
buttons.

In basketball only the buttons +1, +2 and +3 score, not a tap on the half: the
most common basket is two points, so a tap that gave one would be wrong more
often than right, and a hand resting on the screen scores nothing.

## Left out

- **No clock.** Periods are started by hand.
- **Padel's "Star Point"** is not built: we could not read its rule. Padel has
  advantage or golden point.
- **Who serves first** is the first team until "Byt vem som servar" in the
  menu says otherwise; there is no toss. In volleyball the teams take turns to
  serve first in each set, also in the deciding one, where the rules say toss.
- **Beach volleyball between sets**: no change of ends is proposed, since the
  teams choose sides again.
- **Tennis without a tiebreak in the last set**, tiebreaks to other numbers
  and doubles' order of servers inside a pair.
- **Fouls, time-outs, cards and penalties.**

## The board

Left and right when the screen lies down, top and bottom when it stands. Each
team has a colour that moves with it: one half is dark with light figures, the
other light with dark, so they differ without colour too. The number's size
follows its half (container units), with room for three figures. A second tap
on the same half within 0.3 seconds is dropped (a finger that bounces); the
other half is not held back. The screen is kept on where the browser can (Wake
Lock), and "Helskärm" is shown where the browser has it. Keys: arrows or A and
L give a point (with Shift one less), Backspace takes back; in basketball 1, 2,
3 and 8, 9, 0.
