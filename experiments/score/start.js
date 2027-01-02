// SPDX-License-Identifier: AGPL-3.0-only
// The start page: the matches to choose from, the one going on, and the form
// for setting one up by hand. Nothing is sent anywhere: a match is started by
// keeping it in the phone (store.js) and opening the board.
import { describe, newMatch, normalise, OWN, PRESETS, readMatch, replay } from "./score.js";
import { read, worksOffline, write } from "./store.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const going = () => readMatch(read("match"));

// --- starting ------------------------------------------------------------------------

/** Asks first when a match with something in it would be lost. */
function sure() {
  const match = going();
  if (!match || match.events.length === 0 || replay(match.setup, match.events).finished)
    return Promise.resolve(true);
  const dialog = $("replace");
  return new Promise((resolve) => {
    dialog.returnValue = "";
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "yes"), { once: true });
    dialog.showModal();
  });
}
$("replace-yes").addEventListener("click", () => $("replace").close("yes"));
$("replace-no").addEventListener("click", () => $("replace").close());

async function start(setup) {
  if (!(await sure())) return;
  // Changing ends: as it was chosen last time.
  const match = newMatch({ ...setup, endsMode: read("prefs", {}).endsMode });
  // A browser that keeps nothing: the setup goes along after #, which is never sent.
  location.href = write("match", match)
    ? "/poang/match"
    : "/poang/match#s=" + encodeURIComponent(JSON.stringify(match.setup));
}

// --- the lists -------------------------------------------------------------------------

function row(setup) {
  return el(
    "li",
    {},
    el(
      "button",
      { type: "button", className: "game", onclick: () => start(setup) },
      el("strong", {}, setup.name),
      el("span", { className: "muted" }, describe(setup) + "."),
    ),
    el(
      "button",
      { type: "button", className: "edit", onclick: () => edit(setup) },
      "Ändra",
      el("span", { className: "sr" }, " " + setup.name),
    ),
  );
}

function lists() {
  $("presets").replaceChildren(...PRESETS.map(row));
  const own = read("own");
  $("own").replaceChildren(...(own ? [row(normalise(own))] : []));
  $("own").hidden = !own;
  const match = going();
  $("going-box").hidden = !match;
  if (match) {
    const s = replay(match.setup, match.events);
    const score =
      s.kind === "periods"
        ? `${s.pts[0]}–${s.pts[1]}`
        : `${s.sets[0]}–${s.sets[1]} i set` + (s.finished ? "" : `, ${s.big[0]}–${s.big[1]}`);
    $("going").textContent =
      `${match.setup.name}: ${match.names[0]} ${score} ${match.names[1]}` +
      (s.finished ? ". Matchen är slut." : ".");
  }
}

// --- the form ----------------------------------------------------------------------------

const form = $("form");
const NUMBERS = [
  "points",
  "lastPoints",
  "cap",
  "serveEvery",
  "endsLastAt",
  "endsEvery",
  "endsLastEvery",
  "periods",
  "endsAfter",
];
const radio = (name) => form.querySelector(`[name=${name}]:checked`)?.value === "1";
const setRadio = (name, on) => {
  for (const r of form.querySelectorAll(`[name=${name}]`)) r.checked = (r.value === "1") === on;
};
let golden = false;
let names;

function edit(setup) {
  const s = normalise(setup);
  golden = s.golden === true;
  names = { [s.kind]: s.names };
  $("kind").value = s.kind;
  // Every part of the form has something sensible in it, whichever kind is shown.
  const all = { ...normalise({ kind: "periods" }), ...normalise({ kind: "tennis" }), ...OWN, ...s };
  for (const id of NUMBERS) $(id).value = all[id] ?? "";
  $("endsAfter").value = all.endsAfter || "";
  $("bestOf").value = s.kind === "sets" ? s.bestOf : OWN.bestOf;
  $("tennisBestOf").value = s.kind === "tennis" ? s.bestOf : 3;
  setRadio("all", all.all);
  $("winBy").checked = all.winBy === 2;
  $("serve").value = all.serve;
  $("endsBetween").checked = all.endsBetween;
  setRadio("noAd", all.noAd);
  $("matchTiebreak").checked = all.matchTiebreak;
  $("steps").checked = all.steps.length > 1;
  $("extraEnds").checked = all.extraEnds;
  $("noAd-text").textContent = golden
    ? "Gyllene poäng: nästa boll vinner gamet"
    : "Avgörande boll: nästa boll vinner gamet";
  shown();
  $("setup").showModal();
}

/** What the form says now, inside the limits (score.js). */
function fromForm() {
  const kind = $("kind").value;
  const value = (id) => ($(id).value.trim() === "" ? null : Number($(id).value));
  if (kind === "tennis")
    return normalise({
      ...OWN,
      kind,
      bestOf: Number($("tennisBestOf").value),
      noAd: radio("noAd"),
      golden,
      matchTiebreak: $("matchTiebreak").checked,
      names: names[kind],
    });
  if (kind === "periods")
    return normalise({
      ...OWN,
      kind,
      periods: value("periods"),
      steps: $("steps").checked ? [1, 2, 3] : [1],
      endsAfter: value("endsAfter"),
      extraEnds: $("extraEnds").checked,
      names: names[kind],
    });
  return normalise({
    ...OWN,
    bestOf: Number($("bestOf").value),
    all: radio("all"),
    points: value("points"),
    lastPoints: value("lastPoints"),
    winBy: $("winBy").checked ? 2 : 1,
    cap: value("cap"),
    serve: $("serve").value,
    serveEvery: value("serveEvery"),
    endsBetween: $("endsBetween").checked,
    endsLastAt: value("endsLastAt"),
    endsEvery: value("endsEvery"),
    endsLastEvery: value("endsLastEvery"),
    names: names[kind],
  });
}

/** Shows the part for the chosen kind, and only the questions that mean something. */
function shown() {
  const kind = $("kind").value;
  for (const part of form.querySelectorAll("[data-kind]")) {
    part.hidden = part.dataset.kind !== kind;
    // What is hidden is not checked by the browser.
    for (const field of part.querySelectorAll("input, select")) field.disabled = part.hidden;
  }
  const several = Number($("bestOf").value) > 1;
  for (const id of [
    "all-box",
    "lastPoints-box",
    "endsBetween-box",
    "endsLastAt-box",
    "endsLastEvery-box",
  ])
    $(id).hidden = !several;
  $("cap-box").hidden = !$("winBy").checked;
  $("serveEvery-box").hidden = $("serve").value !== "turns";
  $("matchTiebreak-box").hidden = Number($("tennisBestOf").value) === 1;
  if (kind === "sets") $("cap").min = Number($("points").value || 1) + 1;
  $("summary").textContent = form.checkValidity() ? describe(fromForm()) + "." : "";
}
form.addEventListener("input", shown);
form.addEventListener("submit", (e) => {
  e.preventDefault();
  const setup = fromForm();
  write("own", setup);
  $("setup").close();
  lists();
  start(setup);
});
$("cancel").addEventListener("click", () => $("setup").close());
$("by-hand").addEventListener("click", () => edit(read("own") ?? OWN));

lists();
// Back from the board: the match going on is the one there now.
addEventListener("pageshow", lists);
worksOffline();
