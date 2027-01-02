// SPDX-License-Identifier: AGPL-3.0-only
// The rules of the score counter: no page, no storage. A match is its setup
// and the list of what happened; the score is always worked out by playing the
// list again (`replay`). Undoing is dropping the last thing in the list, so it
// is right also across a set or the end of the match.
//
// A setup is plain data, one of three kinds:
//   sets:    points to a number, sets (volleyball, badminton, table tennis)
//   tennis:  0 15 30 40, games, sets and tiebreaks (tennis, padel)
//   periods: the points go on over halves or quarters (handball, football, basketball)
//
// What happens (`events`):
//   { t: "point", team, n }  a point (n: 2 or 3 in basketball)
//   { t: "minus", team }     one point less: the team's last point is taken away
//   { t: "next" }            the next set or period (extra time after the last period)
//   { t: "end" }             the match is over (periods)
//   { t: "swap" }            the teams change halves of the screen
//   { t: "serve" }           the other team serves
//   { t: "mode", mode }      what to do when the rules say change ends: remind, auto, off

export const MODES = ["remind", "auto", "off"];
const TEAM_SPORT = ["Hemma", "Borta"];
const PLAYERS = ["Lag 1", "Lag 2"];

const sets = (id, name, more) => ({
  id,
  name,
  kind: "sets",
  bestOf: 3,
  all: false,
  points: 21,
  lastPoints: null,
  winBy: 2,
  cap: null,
  serve: "winner",
  serveEvery: 2,
  endsBetween: true,
  endsLastAt: null,
  endsEvery: null,
  endsLastEvery: null,
  names: PLAYERS,
  ...more,
});
const tennis = (id, name, more) => ({
  id,
  name,
  kind: "tennis",
  bestOf: 3,
  noAd: false,
  golden: false,
  matchTiebreak: false,
  names: PLAYERS,
  ...more,
});
const periods = (id, name, more) => ({
  id,
  name,
  kind: "periods",
  periods: 2,
  steps: [1],
  endsAfter: 1,
  extraEnds: true,
  names: TEAM_SPORT,
  ...more,
});

/** The matches to choose from. One tap starts one; "Ändra" opens it in the form. */
export const PRESETS = [
  tennis("tennis", "Tennis"),
  tennis("padel", "Padel", { golden: true }),
  sets("badminton15", "Badminton 3 × 15 (från 4 januari 2027)", {
    points: 15,
    cap: 21,
    endsLastAt: 8,
  }),
  sets("badminton21", "Badminton 3 × 21", { points: 21, cap: 30, endsLastAt: 11 }),
  sets("bordtennis", "Bordtennis", {
    bestOf: 5,
    points: 11,
    serve: "turns",
    endsLastAt: 5,
  }),
  sets("volleyboll", "Volleyboll", {
    bestOf: 5,
    points: 25,
    lastPoints: 15,
    serve: "alternate",
    endsLastAt: 8,
    names: TEAM_SPORT,
  }),
  sets("beachvolley", "Beachvolleyboll", {
    points: 21,
    lastPoints: 15,
    serve: "alternate",
    endsBetween: false,
    endsEvery: 7,
    endsLastEvery: 5,
  }),
  sets("volley25", "Volleyboll, ett set till 25", {
    bestOf: 1,
    points: 25,
    serve: "alternate",
    endsBetween: false,
    names: TEAM_SPORT,
  }),
  sets("volley15", "Volleyboll, ett set till 15", {
    bestOf: 1,
    points: 15,
    serve: "alternate",
    endsBetween: false,
    names: TEAM_SPORT,
  }),
  periods("handboll", "Handboll"),
  periods("fotboll", "Fotboll"),
  periods("basket", "Basket", { periods: 4, steps: [1, 2, 3], endsAfter: 2, extraEnds: false }),
];

/** What the form starts from when everything is set by hand. */
export const OWN = sets("egen", "Din egen", { bestOf: 3, points: 21 });

// --- a setup that can be trusted ----------------------------------------------------

const whole = (v, lo, hi, otherwise) => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return Number.isInteger(n) && n >= lo && n <= hi ? n : otherwise;
};
const oneOf = (v, list, otherwise) => (list.includes(v) ? v : otherwise);
const text = (v, otherwise) =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, 40) : otherwise;

/**
 * A setup with every value inside its limits, whatever was kept in the phone or
 * written in the form. Unknown values become the usual ones.
 */
export function normalise(raw) {
  const r = raw !== null && typeof raw === "object" ? raw : {};
  const kind = oneOf(r.kind, ["sets", "tennis", "periods"], "sets");
  const names = Array.isArray(r.names) ? r.names : [];
  const base = {
    id: text(r.id, "egen"),
    name: text(r.name, "Din egen"),
    kind,
    endsMode: oneOf(r.endsMode, MODES, "remind"),
  };
  if (kind === "tennis") {
    const bestOf = oneOf(whole(r.bestOf, 1, 5, 3), [1, 3, 5], 3);
    return {
      ...base,
      bestOf,
      noAd: r.noAd === true,
      golden: r.golden === true,
      matchTiebreak: r.matchTiebreak === true && bestOf > 1,
      names: [text(names[0], PLAYERS[0]), text(names[1], PLAYERS[1])],
    };
  }
  if (kind === "periods") {
    const count = whole(r.periods, 1, 9, 2);
    return {
      ...base,
      periods: count,
      steps: Array.isArray(r.steps) && r.steps.includes(3) ? [1, 2, 3] : [1],
      endsAfter: whole(r.endsAfter, 1, count - 1, 0),
      extraEnds: r.extraEnds !== false,
      names: [text(names[0], TEAM_SPORT[0]), text(names[1], TEAM_SPORT[1])],
    };
  }
  const bestOf = oneOf(whole(r.bestOf, 1, 7, 3), [1, 3, 5, 7], 3);
  const points = whole(r.points, 1, 99, 21);
  const lastPoints = bestOf > 1 ? whole(r.lastPoints, 1, 99, null) : null;
  const winBy = r.winBy === 1 ? 1 : 2;
  // A highest score only means something above the score that wins.
  const cap = winBy === 2 ? whole(r.cap, points + 1, 199, null) : null;
  const shortest = Math.min(points, lastPoints ?? points);
  return {
    ...base,
    bestOf,
    all: r.all === true && bestOf > 1,
    points,
    lastPoints: lastPoints === points ? null : lastPoints,
    winBy,
    cap,
    serve: oneOf(r.serve, ["winner", "alternate", "turns", "none"], "winner"),
    serveEvery: whole(r.serveEvery, 1, 20, 2),
    endsBetween: bestOf > 1 && r.endsBetween !== false,
    endsLastAt: bestOf > 1 ? whole(r.endsLastAt, 1, (lastPoints ?? points) - 1, null) : null,
    endsEvery: whole(r.endsEvery, 1, 2 * shortest, null),
    endsLastEvery: bestOf > 1 ? whole(r.endsLastEvery, 1, 2 * shortest, null) : null,
    names: [text(names[0], PLAYERS[0]), text(names[1], PLAYERS[1])],
  };
}

/** The setup in one line of Swedish, for the list and the menu. */
export function describe(setup) {
  const s = normalise(setup);
  if (s.kind === "tennis") {
    const level = s.noAd ? (s.golden ? "gyllene poäng" : "avgörande boll") : "fördel";
    return (
      (s.bestOf === 1 ? "Ett set" : `Bäst av ${s.bestOf} set`) +
      `, ${level} vid lika` +
      (s.matchTiebreak ? ", matchtiebreak till 10 i stället för sista set" : "")
    );
  }
  if (s.kind === "periods") {
    const what =
      s.periods === 1 ? "En period" : s.periods === 2 ? "2 halvlekar" : `${s.periods} perioder`;
    return what + ", poängen räknas vidare" + (s.steps.length > 1 ? ", +1, +2 och +3" : "");
  }
  const count =
    s.bestOf === 1
      ? "Ett set"
      : s.all
        ? `${s.bestOf} set, alla spelas,`
        : `Bäst av ${s.bestOf} set`;
  return (
    `${count} till ${s.points}` +
    (s.lastPoints ? `, sista till ${s.lastPoints}` : "") +
    (s.winBy === 2 ? ", två poängs marginal" : "") +
    (s.cap ? `, högst ${s.cap}` : "")
  );
}

// --- playing the list ------------------------------------------------------------------

const other = (team) => 1 - team;
const isTeam = (team) => team === 0 || team === 1;

/** The rules say change ends: the halves swap by themselves, a reminder is shown, or nothing. */
function changeEnds(s) {
  if (s.mode === "auto") {
    s.left = other(s.left);
    s.swapped = true;
  } else if (s.mode === "remind") s.due = true;
}

const setRules = {
  start(s) {
    s.pts = [0, 0];
    s.first = 0;
    s.server = s.setup.serve === "none" ? null : 0;
  },
  last: (s) => s.setup.bestOf > 1 && s.set === s.setup.bestOf - 1,
  point(s, team) {
    const { setup, pts } = s;
    const last = setRules.last(s);
    const target = last && setup.lastPoints ? setup.lastPoints : setup.points;
    pts[team]++;
    if (setup.serve === "winner" || setup.serve === "alternate") s.server = team;
    const ahead = pts[team] - pts[other(team)];
    const capped = setup.cap && setup.cap > target && pts[team] >= setup.cap;
    if (pts[team] >= target && (ahead >= setup.winBy || capped)) {
      s.sets[team]++;
      s.history.push({ p: [...pts] });
      s.pending = team;
      const decided = setup.all
        ? s.history.length === setup.bestOf
        : s.sets[team] > setup.bestOf / 2;
      if (decided) finish(s);
      return;
    }
    const every = last && setup.endsLastEvery ? setup.endsLastEvery : setup.endsEvery;
    if (last && setup.endsLastAt === pts[team] && pts[other(team)] < pts[team]) changeEnds(s);
    else if (every && (pts[0] + pts[1]) % every === 0) changeEnds(s);
  },
  next(s) {
    if (s.pending === null || s.finished) return;
    const { serve } = s.setup;
    // Who serves first: the winner of the set before (badminton), or the one who
    // did not last time (volleyball, table tennis).
    s.first = serve === "winner" ? s.pending : other(s.first);
    if (serve !== "none") s.server = s.first;
    s.set++;
    s.pts = [0, 0];
    s.pending = null;
    if (s.setup.endsBetween) changeEnds(s);
  },
  serve(s) {
    if (s.setup.serve === "none" || s.pending !== null) return;
    if (s.setup.serve === "turns" || s.pts[0] + s.pts[1] === 0) s.first = other(s.first);
    if (s.setup.serve !== "turns") s.server = other(s.server);
  },
  view(s) {
    const { setup, pts } = s;
    if (setup.serve === "turns") {
      // Table tennis: two serves each, one each from 10–10.
      const target = setRules.last(s) && setup.lastPoints ? setup.lastPoints : setup.points;
      const level = setup.winBy === 2 ? target - 1 : Infinity;
      const played = pts[0] + pts[1];
      const turns =
        pts[0] >= level && pts[1] >= level
          ? Math.floor((2 * level) / setup.serveEvery) + played - 2 * level
          : Math.floor(played / setup.serveEvery);
      s.server = (s.first + turns) % 2;
    }
    s.big = [String(pts[0]), String(pts[1])];
    s.label = setup.bestOf === 1 ? "Set" : `Set ${s.set + 1}`;
    s.nextLabel = "Nästa set";
  },
};

const GAME = ["0", "15", "30", "40"];
const tennisRules = {
  start(s) {
    s.pts = [0, 0];
    s.games = [0, 0];
    s.game = 0; // games played in the whole match: who serves follows it
    s.flip = 0;
    s.tiebreak = false;
    s.matchTiebreak = false;
    s.odd = false;
  },
  setWon(s, team, entry) {
    s.sets[team]++;
    s.history.push(entry);
    s.pending = team;
    s.odd = (s.games[0] + s.games[1]) % 2 === 1;
    s.game++;
    if (s.sets[team] > s.setup.bestOf / 2) finish(s);
  },
  point(s, team) {
    const { pts, games } = s;
    const opponent = other(team);
    pts[team]++;
    if (s.tiebreak) {
      const target = s.matchTiebreak ? 10 : 7;
      if (pts[team] >= target && pts[team] - pts[opponent] >= 2) {
        if (s.matchTiebreak) return tennisRules.setWon(s, team, { p: [...pts], match: true });
        games[team]++;
        return tennisRules.setWon(s, team, { p: [...games], tiebreak: [...pts] });
      }
      if ((pts[0] + pts[1]) % 6 === 0) changeEnds(s);
      return;
    }
    if (pts[0] === 4 && pts[1] === 4) {
      pts[0] = pts[1] = 3; // lika again
      return;
    }
    const won = pts[team] >= 4 && (s.setup.noAd || pts[team] - pts[opponent] >= 2);
    if (!won) return;
    games[team]++;
    s.pts = [0, 0];
    if (games[team] >= 6 && games[team] - games[opponent] >= 2)
      return tennisRules.setWon(s, team, { p: [...games] });
    s.game++;
    if (games[0] === 6 && games[1] === 6) s.tiebreak = true;
    else if ((games[0] + games[1]) % 2 === 1) changeEnds(s);
  },
  next(s) {
    if (s.pending === null || s.finished) return;
    s.set++;
    s.games = [0, 0];
    s.pts = [0, 0];
    s.pending = null;
    const deciding = s.sets[0] === s.sets[1] && s.set === s.setup.bestOf - 1;
    s.matchTiebreak = s.tiebreak = deciding && s.setup.matchTiebreak;
    // Ends change after every odd game: here when the set had an odd number of them.
    if (s.odd) changeEnds(s);
  },
  serve(s) {
    if (s.pending === null) s.flip = other(s.flip);
  },
  view(s) {
    const { pts } = s;
    const turn = (s.game + s.flip) % 2;
    // A tiebreak: one serve, then two each. It counts as one game for who serves next.
    const played = pts[0] + pts[1];
    s.server = s.tiebreak && Math.floor((played + 1) / 2) % 2 === 1 ? other(turn) : turn;
    s.label = s.setup.bestOf === 1 ? "Set" : `Set ${s.set + 1}`;
    s.nextLabel = "Nästa set";
    if (s.tiebreak) {
      s.big = [String(pts[0]), String(pts[1])];
      s.note = s.matchTiebreak ? "Matchtiebreak" : "Tiebreak";
      if (s.matchTiebreak) s.label = "Matchtiebreak";
      return;
    }
    s.big = [GAME[Math.min(pts[0], 3)], GAME[Math.min(pts[1], 3)]];
    if (pts[0] === 3 && pts[1] === 3)
      s.note = s.setup.noAd ? (s.setup.golden ? "Gyllene poäng" : "Avgörande boll") : "Lika";
    else if (pts[0] === 4 || pts[1] === 4) {
      s.noteTeam = pts[0] === 4 ? 0 : 1;
      s.note = "Fördel";
      s.big[s.noteTeam] = "F";
    }
  },
};

const periodRules = {
  start(s) {
    s.pts = [0, 0];
    s.period = 0;
    s.parts = [[0, 0]];
  },
  point(s, team, n) {
    const add = s.setup.steps.includes(n) ? n : 1;
    s.pts[team] += add;
    s.parts[s.period][team] += add;
  },
  next(s) {
    if (s.finished || s.period >= s.setup.periods + 8) return;
    s.period++;
    s.parts.push([0, 0]);
    const extra = s.period >= s.setup.periods;
    if (extra ? s.setup.extraEnds : s.period === s.setup.endsAfter) changeEnds(s);
  },
  end(s) {
    if (s.finished) return;
    finish(s);
    s.pending = s.winner;
  },
  serve() {},
  view(s) {
    const { periods: count } = s.setup;
    const name = (i) =>
      i >= count
        ? "Förlängning" + (i > count ? " " + (i - count + 1) : "")
        : count === 2
          ? ["Första halvlek", "Andra halvlek"][i]
          : count === 1
            ? "Match"
            : `Period ${i + 1}`;
    s.big = [String(s.pts[0]), String(s.pts[1])];
    s.label = name(s.period);
    s.extra = s.period >= count;
    s.lastPeriod = s.period >= count - 1;
    s.nextLabel = s.lastPeriod ? "Förlängning" : count === 2 ? name(1) : "Nästa period";
    s.server = null;
  },
};

function finish(s) {
  s.finished = true;
  const [a, b] = s.setup.kind === "periods" ? s.pts : s.sets;
  s.winner = a === b ? null : a > b ? 0 : 1;
}

const RULES = { sets: setRules, tennis: tennisRules, periods: periodRules };

/** Plays a list without "minus" in it. `where` says in which set and game each thing happened. */
function run(setup, list) {
  const rules = RULES[setup.kind];
  const s = {
    setup,
    kind: setup.kind,
    left: 0,
    mode: setup.endsMode,
    due: false,
    swapped: false,
    finished: false,
    winner: null,
    pending: null,
    set: 0,
    sets: [0, 0],
    history: [],
    note: "",
    noteTeam: null,
    where: [],
  };
  rules.start(s);
  for (const e of list) {
    const at = { set: s.set, game: s.game ?? 0, counted: false };
    s.where.push(at);
    if (e.t === "serve") rules.serve(s);
    else if (e.t === "mode") {
      if (MODES.includes(e.mode)) s.mode = e.mode;
      if (s.mode !== "remind") s.due = false;
    }
    // A point that can not be given changes nothing: what was asked still stands.
    else if (e.t === "point" && (!isTeam(e.team) || s.finished || s.pending !== null)) continue;
    else {
      s.due = s.swapped = false;
      if (e.t === "point") {
        at.counted = true;
        rules.point(s, e.team, e.n ?? 1);
      } else if (e.t === "next") rules.next(s);
      else if (e.t === "end") rules.end?.(s);
      else if (e.t === "swap") s.left = other(s.left);
    }
  }
  rules.view(s);
  return s;
}

/**
 * The team's last point that can be taken away, or -1: in the set being played
 * (so never below 0, and the point that won a set while "Nästa set" is not yet
 * pressed); in tennis inside the game being played, or the very last point.
 */
function lastPoint(setup, list, team) {
  const s = run(setup, list);
  if (setup.kind === "periods" && s.finished) return -1;
  let later = false;
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i];
    if (e.t !== "point" || !s.where[i].counted) continue;
    if (e.team === team) {
      if (setup.kind === "periods") return i;
      if (s.where[i].set !== s.set) return -1;
      if (setup.kind === "tennis" && s.where[i].game !== s.game && later) return -1;
      return i;
    }
    later = true;
  }
  return -1;
}

/**
 * The state of the match after everything in `events`:
 *   big      what the two halves show, by team ("12", or "40" and "F" in tennis)
 *   pts      the points in the set or game being played (all points, for periods)
 *   sets     sets won; games: games in this set (tennis)
 *   history  the sets played: { p: [a, b], tiebreak?: [a, b], match?: true }
 *   parts    the points of each period (periods)
 *   server   the team that serves, or null
 *   left     the team on the first half of the screen
 *   pending  the team that just won a set (waiting for "next"), also when the match is over
 *   finished, winner (null: level)
 *   due      the rules just said change ends (reminder); swapped: the halves did it by themselves
 *   label, note, noteTeam, nextLabel, mode
 */
export function replay(rawSetup, events) {
  const setup = normalise(rawSetup);
  const list = [];
  for (const e of events) {
    if (e === null || typeof e !== "object") continue;
    if (e.t !== "minus") {
      list.push(e);
      continue;
    }
    const i = isTeam(e.team) ? lastPoint(setup, list, e.team) : -1;
    if (i < 0) continue;
    const n = list[i].n ?? 1;
    if (setup.kind === "periods" && n > 1) list[i] = { ...list[i], n: n - 1 };
    else list.splice(i, 1);
  }
  const s = run(setup, list);
  delete s.where;
  delete s.setup;
  return s;
}

// --- a match ------------------------------------------------------------------------------

/** A new match: the setup, nothing has happened. */
export function newMatch(setup, names) {
  const s = normalise(setup);
  return { v: 1, setup: s, names: names ?? [...s.names], events: [] };
}

/** The match after one more thing. The same match when it changes nothing (minus at 0, a point after the end). */
export function act(match, event) {
  const events = [...match.events, event];
  const same =
    JSON.stringify(replay(match.setup, match.events)) ===
    JSON.stringify(replay(match.setup, events));
  return same ? match : { ...match, events };
}

/** The match without the last thing that happened. */
export const undo = (match) =>
  match.events.length ? { ...match, events: match.events.slice(0, -1) } : match;

/** The same setup and names from the start, keeping what was chosen about changing ends. */
export function again(match) {
  const { mode } = replay(match.setup, match.events);
  return newMatch({ ...match.setup, endsMode: mode }, match.names);
}

/** A match read from the phone: only if it is one. */
export function readMatch(raw) {
  if (raw === null || typeof raw !== "object" || !Array.isArray(raw.events)) return null;
  const setup = normalise(raw.setup);
  const names = Array.isArray(raw.names) ? raw.names : [];
  return {
    v: 1,
    setup,
    names: [text(names[0], setup.names[0]), text(names[1], setup.names[1])],
    events: raw.events.slice(0, 5000),
  };
}

/** The sets played (or each period's points), as the teams stand on the screen: "25–21, 7–6 (5)". */
export function setsText(state) {
  const [a, b] = [state.left, other(state.left)];
  if (state.kind === "periods") {
    // The periods that are over; the one being played is what the board shows.
    const over = state.finished ? state.parts : state.parts.slice(0, -1);
    return (over.length > 1 || !state.finished ? over : [])
      .map((p) => `${p[a]}–${p[b]}`)
      .join(", ");
  }
  return state.history
    .map((h) => `${h.p[a]}–${h.p[b]}` + (h.tiebreak ? ` (${Math.min(...h.tiebreak)})` : ""))
    .join(", ");
}
