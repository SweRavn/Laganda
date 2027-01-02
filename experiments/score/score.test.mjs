// SPDX-License-Identifier: AGPL-3.0-only
// The rules of the score counter: whole matches for every preset, who serves,
// when ends change, the highest scores, and taking things back.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  act,
  again,
  describe,
  newMatch,
  normalise,
  OWN,
  PRESETS,
  readMatch,
  replay,
  setsText,
  undo,
} from "./score.js";

const preset = (id, more = {}) => ({ ...PRESETS.find((p) => p.id === id), ...more });
const state = (m) => replay(m.setup, m.events);
const EVENTS = {
  a: { t: "point", team: 0 },
  b: { t: "point", team: 1 },
  A: { t: "minus", team: 0 },
  B: { t: "minus", team: 1 },
  n: { t: "next" },
  e: { t: "end" },
  s: { t: "swap" },
  v: { t: "serve" },
};
/** Plays a line such as "aab n": a and b are points, A and B minus, n next, e end, s swap, v serve, u undo. */
function play(m, line) {
  for (const c of line.replaceAll(" ", "")) m = c === "u" ? undo(m) : act(m, EVENTS[c]);
  return m;
}
const times = (s, n) => s.repeat(n);
/** A set in which a wins `x`–`y` (the loser's points first). */
const set = (x, y) => (x > y ? times("b", y) + times("a", x) : times("a", x) + times("b", y));

test("every preset is a whole setup with a description", () => {
  const ids = new Set();
  for (const p of [...PRESETS, OWN]) {
    assert.deepEqual(normalise(p), { ...p, endsMode: "remind" }, p.id);
    assert.ok(describe(p).length > 5, p.id);
    ids.add(p.id);
  }
  assert.equal(ids.size, PRESETS.length + 1);
  for (const sport of [
    "tennis",
    "padel",
    "badminton15",
    "badminton21",
    "bordtennis",
    "volleyboll",
    "beachvolley",
    "handboll",
    "fotboll",
    "basket",
  ])
    assert.ok(ids.has(sport), sport);
  assert.equal(
    describe(preset("volleyboll")),
    "Bäst av 5 set till 25, sista till 15, två poängs marginal",
  );
  assert.equal(
    describe(preset("badminton15")),
    "Bäst av 3 set till 15, två poängs marginal, högst 21",
  );
  assert.equal(describe(preset("tennis")), "Bäst av 3 set, fördel vid lika");
  assert.equal(describe(preset("basket")), "4 perioder, poängen räknas vidare, +1, +2 och +3");
});

test("volleyball: a whole match over five sets", () => {
  let m = newMatch(preset("volleyboll"));
  assert.deepEqual(m.names, ["Hemma", "Borta"]);
  assert.equal(state(m).server, 0);
  m = play(m, "b");
  assert.equal(state(m).server, 1, "the winner of the rally serves");
  m = play(m, "a");
  assert.equal(state(m).server, 0);
  // 24–24: two clear, no highest score.
  m = play(m, times("a", 23) + times("b", 23));
  assert.deepEqual(state(m).pts, [24, 24]);
  m = play(m, "a");
  assert.equal(state(m).pending, null);
  m = play(m, "ba b");
  assert.deepEqual(state(m).pts, [26, 26]);
  m = play(m, "aa");
  let s = state(m);
  assert.deepEqual([s.pending, s.sets, s.pts, s.finished], [0, [1, 0], [28, 26], false]);
  assert.equal(s.due, false, "nothing about ends until the next set is started");
  assert.equal(play(m, "a"), m, "no points once the set is won");
  m = play(m, "n");
  s = state(m);
  assert.deepEqual([s.set, s.pts, s.due, s.label], [1, [0, 0], true, "Set 2"]);
  assert.equal(s.server, 1, "the other team serves first in the second set");
  // No change of ends at 8 before the fifth set.
  m = play(m, times("b", 8));
  assert.equal(state(m).due, false);
  m = play(m, times("b", 17) + "n");
  assert.equal(state(m).server, 0);
  m = play(m, set(25, 23) + "n" + set(20, 25) + "n");
  s = state(m);
  assert.deepEqual([s.set, s.sets, s.label], [4, [2, 2], "Set 5"]);
  assert.deepEqual(
    s.history.map((h) => h.p),
    [
      [28, 26],
      [0, 25],
      [25, 23],
      [20, 25],
    ],
  );
  // The fifth: to 15, ends change when a team first reaches 8.
  m = play(m, times("a", 7) + times("b", 7));
  assert.equal(state(m).due, false);
  m = play(m, "b");
  assert.equal(state(m).due, true, "at 8 in the fifth");
  m = play(m, "a");
  assert.equal(state(m).due, false, "not when the other team reaches 8");
  m = play(m, times("a", 6));
  assert.deepEqual([state(m).pts, state(m).finished], [[14, 8], false]);
  m = play(m, "a");
  s = state(m);
  assert.deepEqual([s.finished, s.winner, s.sets, s.pending], [true, 0, [3, 2], 0]);
  assert.equal(play(m, "n"), m);
  assert.equal(play(m, "b"), m);
  assert.equal(setsText(s), "28–26, 0–25, 25–23, 20–25, 15–8");
});

test("volleyball in three straight sets ends the match", () => {
  const m = play(newMatch(preset("volleyboll")), set(25, 0) + "n" + set(25, 1) + "n" + set(25, 2));
  assert.deepEqual([state(m).finished, state(m).winner, state(m).sets], [true, 0, [3, 0]]);
});

test("badminton 3 × 15: two clear from 14–14, 21 at most, ends at 8 in the third", () => {
  let m = newMatch(preset("badminton15"));
  m = play(m, times("ab", 14));
  assert.deepEqual(state(m).pts, [14, 14]);
  m = play(m, "a");
  assert.equal(state(m).pending, null, "15–14 is not enough");
  m = play(m, "a");
  assert.deepEqual([state(m).pending, state(m).pts], [0, [16, 14]]);
  m = play(m, "n");
  assert.deepEqual([state(m).server, state(m).due], [0, true], "the winner serves first");
  m = play(m, times("ab", 20));
  assert.deepEqual([state(m).pts, state(m).pending], [[20, 20], null]);
  m = play(m, "b");
  assert.deepEqual([state(m).pts, state(m).pending], [[20, 21], 1], "the next point wins at 20–20");
  m = play(m, "n");
  assert.deepEqual([state(m).server, state(m).set], [1, 2]);
  m = play(m, times("b", 7) + times("a", 7));
  assert.equal(state(m).due, false);
  m = play(m, "a");
  assert.equal(state(m).due, true, "first to 8 in the third");
  m = play(m, "b");
  assert.equal(state(m).due, false);
  m = play(m, times("a", 7));
  assert.deepEqual([state(m).finished, state(m).winner], [true, 0]);
  // A plain game: 15–13.
  const plain = play(newMatch(preset("badminton15")), times("b", 13) + times("a", 15));
  assert.deepEqual(state(plain).history, [{ p: [15, 13] }]);
  // No change at 8 in the first game.
  assert.equal(state(play(newMatch(preset("badminton15")), times("a", 8))).due, false);
});

test("badminton 3 × 21: two clear, 30 at most, ends at 11 in the third", () => {
  let m = newMatch(preset("badminton21"));
  m = play(m, times("ab", 29));
  assert.deepEqual([state(m).pts, state(m).pending], [[29, 29], null]);
  m = play(m, "a");
  assert.deepEqual([state(m).pts, state(m).pending], [[30, 29], 0]);
  m = play(m, "n" + times("ab", 20) + "bab b");
  assert.deepEqual([state(m).pts, state(m).pending], [[21, 23], 1]);
  m = play(m, "n" + times("a", 10));
  assert.equal(state(m).due, false);
  m = play(m, "a");
  assert.equal(state(m).due, true, "at 11 in the third");
  m = play(m, times("a", 10));
  assert.deepEqual([state(m).finished, state(m).winner, state(m).sets], [true, 0, [2, 1]]);
});

test("table tennis: two serves each, one each from 10–10, ends at 5 in the deciding game", () => {
  let m = newMatch(preset("bordtennis"));
  const servers = [];
  for (const c of "aabbaabbab") {
    servers.push(state(m).server);
    m = play(m, c);
  }
  assert.deepEqual(servers, [0, 0, 1, 1, 0, 0, 1, 1, 0, 0]);
  m = play(m, times("ab", 5));
  assert.deepEqual(state(m).pts, [10, 10]);
  const late = [];
  for (const c of "abab") {
    late.push(state(m).server);
    m = play(m, c);
  }
  assert.deepEqual(late, [0, 1, 0, 1], "every point from 10–10");
  m = play(m, "ab ab aa");
  assert.deepEqual([state(m).pts, state(m).pending], [[16, 14], 0], "no highest score");
  m = play(m, "n");
  assert.deepEqual([state(m).server, state(m).due], [1, true], "the other player serves first");
  m = play(m, "v");
  assert.equal(state(m).server, 0, "the server can be set by hand");
  assert.equal(state(m).due, true);
  m = play(m, "u" + set(11, 3) + "n");
  assert.equal(state(m).server, 0);
  // 2–2 in games, then the fifth.
  const bWins = times("b", 11);
  m = play(m, bWins + "n" + bWins + "n");
  assert.deepEqual([state(m).sets, state(m).set], [[2, 2], 4]);
  m = play(m, "aaaa bbbb");
  assert.equal(state(m).due, false);
  m = play(m, "b");
  assert.equal(state(m).due, true, "at 5 in the fifth");
  m = play(m, times("b", 6));
  assert.deepEqual([state(m).finished, state(m).winner], [true, 1]);
  // Best of 7 and 3 are choices.
  const seven = play(newMatch(preset("bordtennis", { bestOf: 7 })), times(times("a", 11) + "n", 3));
  assert.equal(state(seven).finished, false);
  assert.equal(state(play(seven, times("a", 11))).finished, true);
});

test("beach volleyball: ends every 7 points, every 5 in the third", () => {
  let m = newMatch(preset("beachvolley"));
  const due = [];
  for (const c of times("ab", 20)) {
    m = play(m, c);
    if (state(m).due) due.push(state(m).pts[0] + state(m).pts[1]);
  }
  assert.deepEqual(due, [7, 14, 21, 28, 35]);
  m = play(m, "aa");
  assert.deepEqual([state(m).pts, state(m).pending], [[22, 20], 0]);
  assert.equal(state(m).due, false, "42 points, but the set is over");
  m = play(m, "n");
  assert.equal(state(m).due, false, "no rule between the sets");
  m = play(m, set(13, 21) + "n");
  assert.equal(state(m).set, 2);
  const third = [];
  for (const c of times("a", 15)) {
    m = play(m, c);
    if (state(m).due) third.push(state(m).pts[0]);
  }
  assert.deepEqual(third, [5, 10]);
  assert.deepEqual(
    [state(m).finished, state(m).winner, state(m).history.at(-1)],
    [true, 0, { p: [15, 0] }],
  );
});

test("one set for training: to 25 and to 15", () => {
  for (const [id, points] of [
    ["volley25", 25],
    ["volley15", 15],
  ]) {
    let m = play(newMatch(preset(id)), times("a", points - 1) + times("b", points - 1));
    assert.equal(state(m).pending, null);
    m = play(m, "bb");
    assert.deepEqual([state(m).finished, state(m).winner, state(m).label], [true, 1, "Set"]);
  }
});

test("tennis: points, lika and fördel, games and a set", () => {
  let m = newMatch(preset("tennis"));
  const seen = [];
  for (const c of "abaabb") {
    m = play(m, c);
    seen.push(state(m).big.join("-"));
  }
  assert.deepEqual(seen, ["15-0", "15-15", "30-15", "40-15", "40-30", "40-40"]);
  assert.equal(state(m).note, "Lika");
  m = play(m, "b");
  assert.deepEqual([state(m).big, state(m).note, state(m).noteTeam], [["40", "F"], "Fördel", 1]);
  m = play(m, "a");
  assert.deepEqual([state(m).big, state(m).note], [["40", "40"], "Lika"]);
  m = play(m, "aa");
  assert.deepEqual([state(m).games, state(m).big, state(m).server], [[1, 0], ["0", "0"], 1]);
  assert.equal(state(m).due, true, "ends change after the first game");
  m = play(m, "bbbb");
  assert.deepEqual([state(m).games, state(m).due, state(m).server], [[1, 1], false, 0]);
  m = play(m, "aaaa");
  assert.equal(state(m).due, true, "and after the third");
  // 6–4: ten games, so no change at the set's end but after the first game of the next.
  m = play(m, times("bbbb", 3) + times("aaaa", 4));
  let s = state(m);
  assert.deepEqual([s.games, s.pending, s.sets, s.due], [[6, 4], 0, [1, 0], false]);
  m = play(m, "n");
  s = state(m);
  assert.deepEqual([s.set, s.games, s.due, s.server], [1, [0, 0], false, 0]);
  m = play(m, "aaaa");
  assert.equal(state(m).due, true);
  // 6–3 in the second set: nine games, ends change at once. The match is over at 2–0.
  m = play(m, times("bbbb", 3) + times("aaaa", 5));
  s = state(m);
  assert.deepEqual([s.finished, s.winner, s.sets], [true, 0, [2, 0]]);
  assert.equal(setsText(s), "6–4, 6–3");
  // 5–5 goes on to 7–5.
  let long = play(newMatch(preset("tennis")), times("aaaa bbbb", 5) + "aaaa");
  assert.deepEqual([state(long).games, state(long).pending], [[6, 5], null]);
  long = play(long, "aaaa");
  assert.deepEqual([state(long).games, state(long).pending], [[7, 5], 0]);
  // An odd set: ends change when the next set starts.
  const odd = play(
    newMatch(preset("tennis")),
    times("aaaa", 3) + times("bbbb", 3) + times("aaaa", 3),
  );
  assert.deepEqual([state(odd).games, state(odd).due], [[6, 3], false]);
  assert.equal(state(play(odd, "n")).due, true);
});

test("tennis: the tiebreak, its serves and ends, and who serves after it", () => {
  let m = play(newMatch(preset("tennis")), times("aaaa bbbb", 6));
  let s = state(m);
  assert.deepEqual([s.games, s.note, s.big, s.server], [[6, 6], "Tiebreak", ["0", "0"], 0]);
  const servers = [];
  const due = [];
  for (const c of "abababababab") {
    servers.push(state(m).server);
    m = play(m, c);
    if (state(m).due) due.push(state(m).pts[0] + state(m).pts[1]);
  }
  assert.deepEqual(servers, [0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0], "one serve, then two each");
  assert.deepEqual(due, [6, 12], "ends every six points");
  assert.deepEqual([state(m).big, state(m).pending], [["6", "6"], null]);
  m = play(m, "a");
  assert.equal(state(m).pending, null, "7–6 is not two clear");
  m = play(m, "a");
  s = state(m);
  assert.deepEqual([s.pending, s.games, s.history], [0, [7, 6], [{ p: [7, 6], tiebreak: [8, 6] }]]);
  assert.equal(setsText(s), "7–6 (6)");
  m = play(m, "n");
  s = state(m);
  assert.equal(s.due, true, "thirteen games");
  assert.equal(s.server, 1, "whoever received first in the tiebreak serves first");
  assert.deepEqual([s.note, s.big], ["", ["0", "0"]]);
  // A tiebreak that ends on a multiple of six: one change, at the set's end.
  let six = play(newMatch(preset("tennis")), times("aaaa bbbb", 6) + "bbbbb aaaaaa");
  assert.equal(state(six).due, false);
  six = play(six, "a");
  assert.deepEqual([state(six).pending, state(six).due], [0, false]);
  assert.equal(state(play(six, "n")).due, true);
});

test("tennis: avgörande boll, a match tiebreak, and one or five sets", () => {
  let m = play(newMatch(preset("tennis", { noAd: true })), "aaabbb");
  assert.deepEqual([state(m).big, state(m).note], [["40", "40"], "Avgörande boll"]);
  m = play(m, "b");
  assert.deepEqual(state(m).games, [0, 1]);

  // 1–1 in sets, then a tiebreak to 10 in place of the third.
  m = newMatch(preset("tennis", { matchTiebreak: true }));
  m = play(m, times("aaaa", 6) + "n" + times("bbbb", 6) + "n");
  let s = state(m);
  assert.deepEqual([s.sets, s.label, s.big, s.server], [[1, 1], "Matchtiebreak", ["0", "0"], 0]);
  m = play(m, times("ab", 9));
  assert.equal(state(m).due, true, "18 points");
  m = play(m, "a");
  assert.deepEqual([state(m).big, state(m).pending], [["10", "9"], null]);
  m = play(m, "a");
  s = state(m);
  assert.deepEqual([s.finished, s.winner, s.sets], [true, 0, [2, 1]]);
  assert.equal(setsText(s), "6–0, 0–6, 11–9");
  // Not in a second set at 1–0.
  const early = play(newMatch(preset("tennis", { matchTiebreak: true })), times("aaaa", 6) + "n");
  assert.equal(state(early).label, "Set 2");

  const one = play(newMatch(preset("tennis", { bestOf: 1 })), times("aaaa", 6));
  assert.deepEqual([state(one).finished, state(one).label], [true, "Set"]);
  const five = play(newMatch(preset("tennis", { bestOf: 5 })), times(times("aaaa", 6) + "n", 2));
  assert.equal(state(five).finished, false);
  assert.equal(state(play(five, times("aaaa", 6))).finished, true);
});

test("padel: as tennis, with fördel or gyllene poäng", () => {
  let m = play(newMatch(preset("padel")), "aaabbb");
  assert.equal(state(m).note, "Lika");
  m = play(m, "ab a");
  assert.deepEqual([state(m).note, state(m).noteTeam], ["Fördel", 0]);
  m = play(newMatch(preset("padel", { noAd: true })), "aaabbb");
  assert.equal(state(m).note, "Gyllene poäng");
  assert.deepEqual(state(play(m, "a")).games, [1, 0]);
  assert.match(describe(preset("padel", { noAd: true })), /gyllene poäng/);
});

test("handball and football: two halves, the points go on, extra time", () => {
  for (const id of ["handboll", "fotboll"]) {
    let m = play(newMatch(preset(id)), "aab");
    let s = state(m);
    assert.deepEqual(
      [s.big, s.label, s.nextLabel, s.server],
      [["2", "1"], "Första halvlek", "Andra halvlek", null],
    );
    m = play(m, "n");
    s = state(m);
    assert.deepEqual(
      [s.big, s.label, s.due, s.nextLabel],
      [["2", "1"], "Andra halvlek", true, "Förlängning"],
    );
    assert.equal(setsText(state(play(newMatch(preset(id)), "aab"))), "");
    assert.equal(setsText(s), "2–1", "the half that is over");
    m = play(m, "b");
    assert.equal(state(m).due, false);
    const level = play(m, "e");
    assert.deepEqual([state(level).finished, state(level).winner], [true, null]);
    assert.equal(play(level, "a"), level);
    assert.equal(play(level, "A"), level, "first undo the end");
    m = play(m, "n");
    assert.deepEqual([state(m).label, state(m).due, state(m).extra], ["Förlängning", true, true]);
    m = play(m, "a n");
    assert.equal(state(m).label, "Förlängning 2");
    m = play(m, "e");
    s = state(m);
    assert.deepEqual(
      [s.finished, s.winner, s.pts, s.parts],
      [
        true,
        0,
        [3, 2],
        [
          [2, 1],
          [0, 1],
          [1, 0],
          [0, 0],
        ],
      ],
    );
    assert.equal(setsText(s), "2–1, 0–1, 1–0, 0–0");
  }
});

test("basketball: four quarters, +1 +2 +3, ends after the second quarter only", () => {
  let m = newMatch(preset("basket"));
  m = act(m, { t: "point", team: 0, n: 3 });
  m = act(m, { t: "point", team: 1, n: 2 });
  m = act(m, { t: "point", team: 1, n: 1 });
  assert.deepEqual(
    [state(m).big, state(m).label, state(m).nextLabel],
    [["3", "3"], "Period 1", "Nästa period"],
  );
  m = play(m, "A");
  assert.deepEqual(state(m).pts, [2, 3], "minus takes one point, not the basket");
  m = play(m, "AA");
  assert.deepEqual(state(m).pts, [0, 3]);
  assert.equal(play(m, "A"), m);
  m = play(m, "n");
  assert.deepEqual([state(m).label, state(m).due], ["Period 2", false]);
  m = play(m, "n");
  assert.deepEqual([state(m).label, state(m).due], ["Period 3", true]);
  m = play(m, "n");
  assert.deepEqual(
    [state(m).label, state(m).due, state(m).nextLabel],
    ["Period 4", false, "Förlängning"],
  );
  m = play(m, "n");
  assert.deepEqual(
    [state(m).label, state(m).due],
    ["Förlängning", false],
    "the same baskets in extra time",
  );
  // Football has no 3: it counts as one goal.
  const goal = act(newMatch(preset("fotboll")), { t: "point", team: 0, n: 3 });
  assert.deepEqual(state(goal).pts, [1, 0]);
  // Three digits.
  let high = newMatch(preset("basket"));
  for (let i = 0; i < 40; i++) high = act(high, { t: "point", team: i % 2, n: 3 });
  assert.deepEqual(state(high).big, ["60", "60"]);
  for (let i = 0; i < 20; i++) high = act(high, { t: "point", team: 0, n: 2 });
  assert.deepEqual(state(high).big, ["100", "60"]);
});

test("taking back: undo across a set and the end of the match", () => {
  let m = play(newMatch(preset("badminton21")), set(21, 10) + "n" + set(21, 19));
  assert.deepEqual([state(m).finished, state(m).sets], [true, [2, 0]]);
  m = play(m, "u");
  let s = state(m);
  assert.deepEqual(
    [s.finished, s.winner, s.pending, s.pts, s.sets, s.set],
    [false, null, null, [20, 19], [1, 0], 1],
  );
  m = play(m, "b");
  assert.deepEqual(state(m).pts, [20, 20]);
  // Back over the start of the second set, into the first.
  m = play(newMatch(preset("badminton21")), set(21, 10) + "n" + "ab");
  m = play(m, "uuu");
  s = state(m);
  assert.deepEqual(
    [s.set, s.pending, s.pts, s.sets, s.history],
    [0, 0, [21, 10], [1, 0], [{ p: [21, 10] }]],
  );
  m = play(m, "u");
  s = state(m);
  assert.deepEqual([s.pending, s.pts, s.sets, s.history], [null, [20, 10], [0, 0], []]);
  assert.equal(undo(newMatch(preset("tennis"))).events.length, 0);
  // Tennis: the point that won a game, a set and the match.
  m = play(newMatch(preset("tennis", { bestOf: 1 })), times("aaaa", 6));
  assert.equal(state(m).finished, true);
  m = play(m, "u");
  assert.deepEqual([state(m).finished, state(m).games, state(m).big], [false, [5, 0], ["40", "0"]]);
});

test("minus: never below 0, and the point that won a set can be taken back", () => {
  let m = newMatch(preset("volleyboll"));
  assert.equal(play(m, "A"), m, "minus at 0 is nothing");
  assert.equal(play(m, "B"), m);
  m = play(m, "aab");
  assert.equal(state(m).server, 1);
  m = play(m, "B");
  assert.deepEqual(
    [state(m).pts, state(m).server],
    [[2, 0], 0],
    "as if the point was never played",
  );
  assert.equal(play(m, "B"), m);
  m = play(m, "AA");
  assert.deepEqual(state(m).pts, [0, 0]);
  // Undo brings the point back that minus took away.
  assert.deepEqual(state(play(m, "u")).pts, [1, 0]);

  // A set won by mistake: minus opens it again.
  m = play(newMatch(preset("volleyboll")), set(25, 20));
  assert.equal(state(m).pending, 0);
  m = play(m, "A");
  let s = state(m);
  assert.deepEqual([s.pending, s.pts, s.sets, s.history], [null, [24, 20], [0, 0], []]);
  // Minus for the loser keeps the set won.
  m = play(m, "a B");
  assert.deepEqual([state(m).pending, state(m).pts], [0, [25, 19]]);
  // In the next set nothing is taken from the set before.
  m = play(m, "n");
  assert.equal(play(m, "A"), m);
  assert.equal(play(m, "B"), m);
  assert.deepEqual(state(m).sets, [1, 0]);
  // The point that won the match.
  m = play(newMatch(preset("volley15")), times("a", 15));
  assert.equal(state(m).finished, true);
  m = play(m, "A");
  assert.deepEqual([state(m).finished, state(m).winner, state(m).pts], [false, null, [14, 0]]);
  // A reminder that minus takes back.
  m = play(newMatch(preset("beachvolley")), times("a", 7));
  assert.equal(state(m).due, true);
  assert.equal(state(play(m, "A")).due, false);

  // Tennis: inside the game, and the point that just won a game; not an older game.
  m = play(newMatch(preset("tennis")), "aab");
  assert.deepEqual(state(play(m, "A")).big, ["15", "15"]);
  assert.deepEqual(state(play(m, "B")).big, ["30", "0"]);
  m = play(m, "aa");
  assert.deepEqual(state(m).games, [1, 0]);
  assert.equal(play(m, "B"), m, "0 in the new game");
  const back = play(m, "A");
  assert.deepEqual(
    [state(back).games, state(back).big],
    [
      [0, 0],
      ["40", "15"],
    ],
  );
  m = play(m, "b");
  assert.equal(play(m, "A"), m, "the other side has played since");
});

test("changing ends: remind, by itself or off, and by hand", () => {
  let m = play(newMatch(preset("volleyboll")), set(25, 20));
  assert.equal(state(m).left, 0);
  m = play(m, "n");
  assert.deepEqual([state(m).due, state(m).left, state(m).mode], [true, 0, "remind"]);
  const pressed = play(m, "s");
  assert.deepEqual([state(pressed).due, state(pressed).left], [false, 1]);
  const ignored = play(m, "a");
  assert.deepEqual([state(ignored).due, state(ignored).left], [false, 0], "play can go on");
  assert.equal(state(play(pressed, "u")).due, true);
  // By itself.
  let auto = act(newMatch(preset("volleyboll")), { t: "mode", mode: "auto" });
  auto = play(auto, set(25, 20) + "n");
  assert.deepEqual([state(auto).due, state(auto).swapped, state(auto).left], [false, true, 1]);
  auto = play(auto, "a");
  assert.deepEqual([state(auto).swapped, state(auto).left], [false, 1]);
  assert.equal(state(play(auto, "uu")).left, 0, "undo moves the teams back");
  assert.equal(state(play(auto, "s")).left, 0, "and by hand at any time");
  // Off.
  let off = act(newMatch(preset("volleyboll")), { t: "mode", mode: "off" });
  off = play(off, set(25, 20) + "n");
  assert.deepEqual([state(off).due, state(off).swapped, state(off).left], [false, false, 0]);
  assert.equal(act(off, { t: "mode", mode: "off" }), off);
  assert.equal(act(off, { t: "mode", mode: "sometimes" }), off);
  // Changed during the match: what has happened stays.
  const later = act(pressed, { t: "mode", mode: "auto" });
  assert.equal(state(later).left, 1);
  // "Spela igen" keeps the choice and the names.
  const next = again({ ...later, names: ["Ugglorna", "Rävarna"] });
  assert.deepEqual(
    [next.events, next.names, state(next).mode],
    [[], ["Ugglorna", "Rävarna"], "auto"],
  );
  // The sets are listed as the teams stand.
  assert.equal(setsText(state(pressed)), "20–25");
});

test("by hand: all sets played, no margin, ends every n points", () => {
  let m = newMatch({ kind: "sets", bestOf: 3, all: true, points: 5, winBy: 1, serve: "none" });
  m = play(m, "aaaa bbbb b");
  assert.deepEqual([state(m).pending, state(m).pts, state(m).server], [1, [4, 5], null]);
  m = play(m, "n bbbbb");
  assert.deepEqual([state(m).finished, state(m).sets], [false, [0, 2]], "the third is played too");
  m = play(m, "n aaaaa");
  assert.deepEqual([state(m).finished, state(m).winner, state(m).sets], [true, 1, [1, 2]]);
  assert.equal(describe(m.setup), "3 set, alla spelas, till 5");

  m = newMatch({
    kind: "sets",
    bestOf: 1,
    points: 11,
    endsEvery: 4,
    serve: "turns",
    serveEvery: 5,
  });
  const due = [];
  const servers = [];
  for (let i = 0; i < 11; i++) {
    servers.push(state(m).server);
    m = play(m, "a");
    if (state(m).due) due.push(i + 1);
  }
  assert.deepEqual(due, [4, 8]);
  assert.deepEqual(servers, [0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 0]);
  // Periods by hand.
  m = play(newMatch({ kind: "periods", periods: 3, endsAfter: 2 }), "n");
  assert.deepEqual([state(m).label, state(m).due], ["Period 2", false]);
  assert.equal(state(play(m, "n")).due, true);
});

test("a setup from anywhere is brought inside the limits", () => {
  assert.deepEqual(normalise(null), normalise({}));
  assert.equal(normalise({}).kind, "sets");
  const wild = normalise({
    kind: "sets",
    bestOf: 4,
    points: 1000,
    cap: 3,
    lastPoints: -2,
    endsLastAt: 400,
    endsEvery: "x",
    serve: "maybe",
    names: ["  ", "x".repeat(100)],
    endsMode: "always",
  });
  assert.deepEqual(
    [wild.bestOf, wild.points, wild.cap, wild.lastPoints, wild.endsLastAt, wild.endsEvery],
    [3, 21, null, null, null, null],
  );
  assert.deepEqual(
    [wild.serve, wild.endsMode, wild.names[0], wild.names[1].length],
    ["winner", "remind", "Lag 1", 40],
  );
  assert.equal(normalise({ kind: "sets", points: "15", cap: "21" }).cap, 21);
  assert.equal(
    normalise({ kind: "sets", bestOf: 1, lastPoints: 15, endsBetween: true }).lastPoints,
    null,
  );
  assert.equal(normalise({ kind: "tennis", bestOf: 1, matchTiebreak: true }).matchTiebreak, false);
  assert.deepEqual(
    [
      normalise({ kind: "periods", periods: 40 }).periods,
      normalise({ kind: "periods", periods: 1 }).endsAfter,
    ],
    [2, 0],
  );
  assert.equal(readMatch({ setup: {} }), null);
  assert.equal(readMatch("x"), null);
  const kept = readMatch(JSON.parse(JSON.stringify(play(newMatch(preset("basket")), "ab"))));
  assert.deepEqual(state(kept).pts, [1, 1]);
  // What is not an event does no harm.
  assert.deepEqual(
    replay(preset("tennis"), [null, 3, { t: "point", team: 7 }, { t: "what" }]).pts,
    [0, 0],
  );
  // Extra time has an end.
  assert.equal(state(play(newMatch(preset("fotboll")), times("n", 40))).parts.length, 11);
});

test("undoing everything gives the start, whatever was done", () => {
  // A small generator with a seed, so that a failure can be repeated.
  let seed = 20270102;
  const random = (n) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  const kinds = [...Array(12).fill("a"), ...Array(11).fill("b"), ..."ABnnnsve".split("")];
  for (const p of [...PRESETS, OWN, preset("tennis", { matchTiebreak: true, noAd: true })]) {
    for (let round = 0; round < 6; round++) {
      let m = newMatch({ ...p, endsMode: ["remind", "auto", "off"][round % 3] });
      const start = JSON.stringify(state(m));
      const states = [start];
      for (let i = 0; i < 400; i++) {
        const c = kinds[random(kinds.length)];
        const event =
          p.id === "basket" && (c === "a" || c === "b")
            ? { ...EVENTS[c], n: 1 + random(3) }
            : EVENTS[c];
        const after = act(m, event);
        const s = state(after);
        assert.ok(s.pts[0] >= 0 && s.pts[1] >= 0 && s.sets[0] >= 0 && s.sets[1] >= 0, p.id);
        if (after === m) continue;
        m = after;
        states.push(JSON.stringify(s));
      }
      assert.equal(m.events.length, states.length - 1);
      // One step back at a time: every state on the way is the one it was.
      while (m.events.length) {
        states.pop();
        m = undo(m);
        assert.equal(JSON.stringify(state(m)), states.at(-1), p.id);
      }
      assert.equal(JSON.stringify(state(m)), start);
    }
  }
});

test("nothing about a match leaves the phone", () => {
  // The pages only fetch their own files: no request is made by the scripts.
  for (const file of ["match.js", "start.js", "store.js", "score.js"]) {
    const js = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.doesNotMatch(js, /\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource/, file);
  }
});
