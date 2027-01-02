// SPDX-License-Identifier: AGPL-3.0-only
// The board: shows the match and takes the taps. What the score is comes from
// score.js, by playing the list of what has happened; this file only draws it,
// keeps it in the phone (store.js) and sends nothing anywhere.
import { act, again, describe, newMatch, readMatch, replay, setsText, undo } from "./score.js";
import { read, worksOffline, write } from "./store.js";

const $ = (id) => document.getElementById(id);
const DOUBLE_TAP_MS = 300;
// A tap meant for a half must not press a button that has just appeared under the finger.
const PANEL_WAIT_MS = 600;

// --- the match: from the start page, or the one kept in the phone ------------------

function open() {
  // A browser that keeps nothing gets the setup in the address (after #, so it stays in the phone).
  if (location.hash.startsWith("#s=")) {
    try {
      const setup = JSON.parse(decodeURIComponent(location.hash.slice(3)));
      history.replaceState(null, "", location.pathname);
      return newMatch(setup);
    } catch {
      // Not a setup: the match that is kept, if any.
    }
  }
  return readMatch(read("match"));
}
let match = open();
let prefs = { vibrate: false, ...read("prefs", {}) };
let state;
const lastTap = [-Infinity, -Infinity];
let panelShown = 0;
let panelKey = "";

function change(next) {
  if (next === match) return false;
  match = next;
  write("match", match);
  render();
  return true;
}
const teamAt = (half) => (half === 0 ? state.left : 1 - state.left);

function point(half, n = 1, guard = true) {
  const team = teamAt(half);
  const now = performance.now();
  // A finger that bounces gives two taps: the second one on the same team is dropped.
  if (guard && now - lastTap[team] < DOUBLE_TAP_MS) return;
  if (!change(act(match, { t: "point", team, n }))) return;
  lastTap[team] = now;
  if (prefs.vibrate) navigator.vibrate?.(15);
  const el = $("half-" + (state.left === team ? 0 : 1));
  el.classList.remove("hit");
  void el.offsetWidth; // start the flash again
  el.classList.add("hit");
}
const minus = (half) => change(act(match, { t: "minus", team: teamAt(half) }));
const send = (t) => change(act(match, { t }));
const back = () => change(undo(match));

// --- drawing --------------------------------------------------------------------------

function wonText(team) {
  if (state.kind === "periods") return "";
  const setsWon = `Set: ${state.sets[team]}`;
  return state.kind === "tennis" ? `${setsWon} · Game: ${state.games[team]}` : setsWon;
}

function panel() {
  const names = match.names;
  const a = state.left;
  const b = 1 - a;
  const el = $("panel");
  const show = state.finished || state.pending !== null;
  el.hidden = !show;
  if (!show) {
    panelKey = "";
    return "";
  }
  let title;
  let text;
  if (state.finished) {
    title = state.winner === null ? "Oavgjort" : `${names[state.winner]} vann matchen`;
    text =
      state.kind === "periods"
        ? `${names[a]} ${state.pts[a]}–${state.pts[b]} ${names[b]}`
        : `${names[a]} ${state.sets[a]}–${state.sets[b]} ${names[b]} i set: ${setsText(state)}`;
  } else {
    title = `Set till ${names[state.pending]}`;
    const last = state.history.at(-1);
    const score = `${last.p[a]}–${last.p[b]}`;
    text =
      (last.match ? `Matchtiebreak ${score}` : score) +
      `. ${names[a]} ${state.sets[a]}–${state.sets[b]} ${names[b]} i set.`;
  }
  $("panel-title").textContent = title;
  $("panel-text").textContent = text;
  $("panel-next").textContent = state.finished ? "Spela igen" : state.nextLabel;
  $("panel-new").hidden = !state.finished;
  const key = title + text;
  if (key !== panelKey) panelShown = performance.now();
  panelKey = key;
  return `${title}. ${text}`;
}

function render() {
  state = replay(match.setup, match.events);
  const steps = match.setup.kind === "periods" ? match.setup.steps : [1];
  const hundreds = state.big.some((n) => n.length > 2);
  for (const half of [0, 1]) {
    const team = teamAt(half);
    const name = match.names[team];
    $("half-" + half).classList.toggle("hundreds", hundreds);
    $("half-" + half).dataset.team = team;
    $("half-" + half).classList.toggle("stepped", steps.length > 1);
    $("num-" + half).textContent = state.big[team];
    $("name-" + half).textContent = name;
    $("name-" + half).setAttribute("aria-label", `${name}. Ändra namnet`);
    $("serve-" + half).hidden = state.server !== team || state.finished;
    $("won-" + half).textContent = wonText(team);
    const said = state.big[team] === "F" ? "fördel" : state.big[team];
    const tap = $("tap-" + half);
    // Basketball: only the three buttons score, so a stray touch on the half gives nothing.
    tap.disabled = steps.length > 1;
    tap.setAttribute("aria-label", `Poäng till ${name}. Nu ${said}.`);
    $("minus-" + half).setAttribute("aria-label", `En poäng mindre för ${name}`);
    $("minus-" + half).disabled = act(match, { t: "minus", team }) === match;
    const box = $("steps-" + half);
    box.hidden = steps.length < 2;
    if (!box.hidden && box.childElementCount === 0)
      for (const n of steps) {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = "+" + n;
        b.dataset.n = n;
        box.append(b);
      }
    for (const b of box.children) b.setAttribute("aria-label", `${b.dataset.n} poäng till ${name}`);
  }

  // Between the halves: which set or period, the sets before, and what to do next.
  const note = state.note
    ? ` · ${state.note}${state.noteTeam === null ? "" : " " + match.names[state.noteTeam]}`
    : "";
  $("label").textContent = state.label + note;
  $("earlier").textContent = setsText(state);
  const periods = state.kind === "periods" && !state.finished;
  $("next").hidden = !periods;
  $("next").textContent = state.nextLabel;
  $("end").hidden = !(periods && state.lastPeriod);
  const told = state.due
    ? "Dags att byta sida"
    : state.swapped
      ? "Sidbyte: lagen har bytt halva"
      : "";
  $("due").hidden = !told;
  $("line").hidden = Boolean(told);
  $("info").classList.toggle("notice", Boolean(told));
  $("due-text").textContent = told;
  $("swap-now").hidden = !state.due;
  $("undo").disabled = match.events.length === 0;

  const ended = panel();
  const [a, b] = [teamAt(0), teamAt(1)];
  const say = (team) =>
    `${match.names[team]} ${state.big[team] === "F" ? "fördel" : state.big[team]}`;
  const live = [`${say(a)}, ${say(b)}`, ended, told].filter(Boolean).join(". ");
  if ($("live").textContent !== live) $("live").textContent = live;
  document.title = `${state.big[a]}–${state.big[b]} Laganda Poängräknare`;
}

// --- the menu ----------------------------------------------------------------------------

const menu = $("menu");
function openMenu(focus) {
  $("menu-title").textContent = match.setup.name;
  $("menu-rules").textContent = describe(match.setup) + ".";
  const earlier = setsText(state);
  $("menu-sets").hidden = !earlier;
  $("menu-sets").textContent = earlier && `Hittills: ${earlier}`;
  for (const [i, id] of ["a", "b"].entries()) {
    $("label-" + id).textContent = `Namn, ${match.setup.names[i]}`;
    $("team-" + id).value = match.names[i];
  }
  for (const radio of menu.querySelectorAll("[name=mode]"))
    radio.checked = radio.value === state.mode;
  $("serve-other").hidden = state.server === null;
  $("vibrate-row").hidden = typeof navigator.vibrate !== "function";
  $("vibrate").checked = prefs.vibrate;
  restartAsked(false);
  menu.showModal();
  if (focus) focus.focus();
}
function restartAsked(asked) {
  $("restart").dataset.asked = asked ? "1" : "";
  $("restart").textContent = asked ? "Tryck igen: allt i matchen tas bort" : "Börja om matchen";
  $("restart").classList.toggle("danger", asked);
}
function rename() {
  const names = ["a", "b"].map((id, i) => $("team-" + id).value.trim() || match.setup.names[i]);
  change({ ...match, names });
}

// --- the screen ----------------------------------------------------------------------------

/** Keeps the screen on while the board is shown. Asked again when the page comes back. */
async function stayAwake() {
  if (document.visibilityState !== "visible") return;
  try {
    await navigator.wakeLock?.request("screen");
  } catch {
    // Not allowed right now (battery saving): the phone decides.
  }
}
const canFill = () => document.fullscreenEnabled && document.documentElement.requestFullscreen;

// --- start -----------------------------------------------------------------------------------

if (!match) location.replace("/poang");
else {
  write("match", match);
  render();

  for (const half of [0, 1]) {
    $("tap-" + half).addEventListener("click", () => point(half));
    $("minus-" + half).addEventListener("click", () => minus(half));
    $("steps-" + half).addEventListener("click", (e) => {
      const n = Number(e.target.closest("button")?.dataset.n);
      if (n) point(half, n);
    });
    $("name-" + half).addEventListener("click", () => openMenu($("team-" + "ab"[teamAt(half)])));
  }
  $("undo").addEventListener("click", back);
  $("swap").addEventListener("click", () => send("swap"));
  $("swap-now").addEventListener("click", () => send("swap"));
  $("next").addEventListener("click", () => send("next"));
  $("end").addEventListener("click", () => send("end"));
  const settled = () => performance.now() - panelShown > PANEL_WAIT_MS;
  $("panel-next").addEventListener("click", () => {
    if (settled()) change(state.finished ? again(match) : act(match, { t: "next" }));
  });
  $("panel-undo").addEventListener("click", () => {
    if (settled()) back();
  });

  $("open-menu").addEventListener("click", () => openMenu());
  $("close-menu").addEventListener("click", () => menu.close());
  menu.addEventListener("click", (e) => {
    if (e.target === menu) menu.close(); // beside it
  });
  for (const id of ["team-a", "team-b"]) {
    $(id).addEventListener("input", rename);
    $(id).addEventListener("keydown", (e) => {
      if (e.key === "Enter") menu.close();
    });
  }
  menu.addEventListener("change", (e) => {
    if (e.target.name !== "mode") return;
    change(act(match, { t: "mode", mode: e.target.value }));
    // The next match starts the same way.
    write("prefs", (prefs = { ...prefs, endsMode: e.target.value }));
  });
  $("vibrate").addEventListener("change", (e) => {
    write("prefs", (prefs = { ...prefs, vibrate: e.target.checked }));
    if (prefs.vibrate) navigator.vibrate?.(15);
  });
  $("serve-other").addEventListener("click", () => {
    send("serve");
    menu.close();
  });
  $("restart").addEventListener("click", () => {
    if (!$("restart").dataset.asked) return restartAsked(true);
    change(again(match));
    menu.close();
  });

  // Keys: arrows or A and L give a point (with Shift: one less), Backspace takes back.
  // Basketball: 1, 2, 3 for the first half and 8, 9, 0 for the second.
  const FIRST = ["ArrowLeft", "ArrowUp", "a"];
  const SECOND = ["ArrowRight", "ArrowDown", "l"];
  const BASKET = { 1: [0, 1], 2: [0, 2], 3: [0, 3], 8: [1, 1], 9: [1, 2], 0: [1, 3] };
  document.addEventListener("keydown", (e) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || menu.open) return;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const half = FIRST.includes(key) ? 0 : SECOND.includes(key) ? 1 : null;
    if (half !== null && e.shiftKey) minus(half);
    else if (half !== null) point(half, 1, false);
    else if (key === "Backspace") back();
    else if (
      Object.hasOwn(BASKET, key) &&
      match.setup.kind === "periods" &&
      match.setup.steps.length > 1
    )
      point(BASKET[key][0], BASKET[key][1], false);
    else return;
    e.preventDefault();
  });

  if (canFill()) {
    $("full").hidden = false;
    $("full").addEventListener("click", () => {
      const done = document.fullscreenElement
        ? document.exitFullscreen()
        : document.documentElement.requestFullscreen({ navigationUI: "hide" });
      done.catch(() => {});
    });
    document.addEventListener("fullscreenchange", () => {
      $("full-text").textContent = document.fullscreenElement ? "Lämna helskärm" : "Helskärm";
    });
  }
  stayAwake();
  document.addEventListener("visibilitychange", stayAwake);
  worksOffline();
}
