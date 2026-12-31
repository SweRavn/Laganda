// SPDX-License-Identifier: AGPL-3.0-only
// The bank page: the athlete starts and logs passes; the parent (and the
// athlete, when the parent says so) writes exercises and puts programmes
// together. What there is to show, and saving, is online.js.
import { CATEGORIES, PROGRAMS } from "./catalogue.js";
import {
  addPicture,
  B,
  dropMessage,
  newId,
  picture,
  remove,
  request,
  save,
  saveLog,
  sendMessage,
  start,
} from "./online.js";
import * as Store from "./store.js";
import {
  ask,
  byName,
  clock,
  comma,
  copyButton,
  day,
  dayLong,
  dayOf,
  dialog,
  fold,
  h,
  kg,
  markdown,
  month,
  picturesFrom,
  tell,
  today,
  upper,
  worksOffline,
} from "./view.js";

const $ = (id) => document.getElementById(id);
const app = $("app");
picturesFrom(picture);
const copy = (x) => structuredClone(x);
const button = (text, onclick, attrs) => h("button", { type: "button", onclick, ...attrs }, text);
/** Runs a change on the server; says so when it did not work. */
async function attempt(work) {
  try {
    await work();
    return true;
  } catch (e) {
    if (B.status !== "gone") tell(e.message ?? "Det gick inte.");
    return false;
  }
}

const amountOf = (x) => (x.sets > 1 ? `${x.sets} × ${x.amount || "–"}` : x.amount || "1 omgång");

/** ", 40 kg", or one weight per set: ", 40 / 42,5 / – kg". */
function weightOf(x) {
  if (!x.weights) return x.weight === null ? "" : ", " + kg(x.weight);
  if (x.weights.every((w) => w === null)) return "";
  return ", " + x.weights.map((w) => (w === null ? "–" : comma(w))).join(" / ") + " kg";
}

const logs = () =>
  [...B.logs.values()].sort((a, b) => b.date.localeCompare(a.date) || b.created - a.created);
/** What was done of an exercise, newest first, except in the pass `not`. */
const history = (exercise, not) =>
  logs()
    .filter((l) => l.id !== not)
    .flatMap((l) =>
      l.items.filter((x) => x.exercise === exercise && x.done).map((x) => ({ date: l.date, x })),
    );
const doneText = ({ date, x }, first = true) =>
  `${first ? upper(day(date)) : day(date)}: ${amountOf(x)}${weightOf(x)}`;

// --- where we are: kept in the browser's history, so that the phone's back button works ---

let editing = null; // a form with something not saved: { dirty }
const place = () => globalThis.history.state ?? { view: "home" };
const mayLeave = async () =>
  !editing?.dirty ||
  (await ask("Du har inte sparat. Vill du lämna sidan?", "Lämna utan att spara"));
let shown = place();
async function go(view, id, { replace = false } = {}) {
  if (!(await mayLeave())) return;
  editing = null;
  shown = { view, id };
  globalThis.history[replace ? "replaceState" : "pushState"](shown, "");
  render();
  scrollTo(0, 0);
  app.querySelector("h1")?.focus({ preventScroll: true });
}
addEventListener("popstate", async () => {
  if (editing?.dirty) {
    const to = place();
    globalThis.history.pushState(shown, "");
    if (await mayLeave()) {
      editing = null;
      void go(to.view, to.id, { replace: true });
    }
    return;
  }
  editing = null;
  shown = place();
  render();
});
addEventListener("beforeunload", (e) => editing?.dirty && e.preventDefault());

const back = (text, view, id) => button("‹ " + text, () => go(view, id), { class: "back" });
const title = (text) => h("h1", { tabindex: "-1" }, text);

// --- lists of exercises: search, category and order ------------------------------------

const categories = () => {
  const own = [...B.exercises.values()].map((x) => x.category);
  return [
    ...CATEGORIES,
    ...[...new Set(own)]
      .filter((x) => !CATEGORIES.includes(x))
      .sort((a, b) => a.localeCompare(b, "sv")),
  ];
};

/**
 * Fields to search with and the list they give. `rowOf` draws one exercise;
 * `state` is kept by the caller: { search, category, sort }.
 */
function exerciseList(state, rowOf) {
  const out = h("div", null);
  const count = h("p", { class: "muted", role: "status" });
  const draw = () => {
    const words = fold(state.search).split(/\s+/).filter(Boolean);
    const found = B.allExercises()
      .filter((x) => !state.category || x.category === state.category)
      .filter((x) => {
        const all = fold(x.name + " " + x.category);
        return words.every((w) => all.includes(w));
      })
      .sort(byName);
    count.textContent = found.length === 1 ? "1 övning" : `${found.length} övningar`;
    const list = (items) =>
      h(
        "ul",
        { class: "rows" },
        items.map((x) => h("li", null, rowOf(x))),
      );
    if (state.sort === "name") return out.replaceChildren(list(found));
    out.replaceChildren(
      ...categories().flatMap((c) => {
        const items = found.filter((x) => x.category === c);
        return items.length ? [h("h3", null, c), list(items)] : [];
      }),
    );
  };
  const select = (label, value, options, set) =>
    h(
      "label",
      null,
      label,
      h(
        "select",
        { onchange: (e) => (set(e.target.value), draw()) },
        options.map(([v, text]) => h("option", { value: v, selected: v === value }, text)),
      ),
    );
  draw();
  return [
    h(
      "div",
      { class: "row" },
      h(
        "label",
        { class: "grow" },
        "Sök övning",
        h("input", {
          type: "search",
          value: state.search,
          oninput: (e) => ((state.search = e.target.value), draw()),
        }),
      ),
      select(
        "Kategori",
        state.category,
        [["", "Alla"], ...categories().map((c) => [c, c])],
        (v) => (state.category = v),
      ),
      select(
        "Sortera",
        state.sort,
        [
          ["category", "Kategori"],
          ["name", "Namn"],
        ],
        (v) => (state.sort = v),
      ),
    ),
    count,
    out,
  ];
}

/** Lets somebody choose several exercises; `add` gets them in the order they were chosen. */
function pick(add) {
  const chosen = new Set();
  const go = button("Lägg till", () => {
    box.close();
    add([...chosen].map(B.exercise).filter(Boolean));
  });
  go.className = "primary grow";
  const show = () => {
    go.disabled = !chosen.size;
    go.textContent =
      chosen.size > 1
        ? `Lägg till ${chosen.size} övningar`
        : chosen.size
          ? "Lägg till 1 övning"
          : "Lägg till";
  };
  show();
  const box = dialog(
    "Välj övningar",
    h("h2", null, "Välj övningar"),
    exerciseList({ search: "", category: "", sort: "category" }, (x) =>
      h(
        "label",
        { class: "check" },
        h("input", {
          type: "checkbox",
          checked: chosen.has(x.id),
          onchange: (e) => {
            chosen[e.target.checked ? "add" : "delete"](x.id);
            show();
          },
        }),
        h("span", null, x.name, h("span", { class: "muted" }, x.category)),
      ),
    ),
    h(
      "div",
      { class: "row sticky" },
      button("Avbryt", () => box.close()),
      go,
    ),
  );
}

const howTo = (said, key) =>
  said.text.trim() &&
  h("details", { "data-key": key }, h("summary", null, "Så gör du"), markdown(said.text));

// --- the start -------------------------------------------------------------------------

const commentsOf = (id) => {
  const all = B.thread(id).length;
  const fresh = B.unread(id);
  if (!all) return "";
  return [
    ` · ${all === 1 ? "1 kommentar" : `${all} kommentarer`}`,
    fresh > 0 && h("strong", { class: "new" }, fresh === 1 ? " 1 ny" : ` ${fresh} nya`),
  ];
};
const logRow = (l) =>
  h(
    "li",
    null,
    button(
      [
        h("strong", null, l.name),
        h(
          "span",
          { class: "muted" },
          `${upper(day(l.date))} · ${l.items.filter((x) => x.done).length} av ${l.items.length} klara`,
          l.finished ? "" : " · pågår",
          commentsOf(l.id),
        ),
      ],
      () => go("log", l.id),
      { class: "open" },
    ),
  );
const programRow = (p) =>
  h(
    "li",
    null,
    button(
      [
        h("strong", null, p.name),
        h(
          "span",
          { class: "muted" },
          p.items.length === 1 ? "1 övning" : `${p.items.length} övningar`,
        ),
      ],
      () => go("program", p.id),
      { class: "open" },
    ),
  );
const programs = () => [...B.programs.values()].sort(byName);

const freshItem = (x, plan) => ({
  exercise: x.id,
  v: x.v,
  sets: plan?.sets ?? 3,
  amount: plan?.amount ?? "",
  note: plan?.note ?? "",
  weight: null,
  weights: null,
  comment: "",
  done: false,
});
function startPass(program) {
  const log = {
    id: newId(),
    date: today(),
    name: program?.name ?? "Eget pass",
    finished: false,
    created: Date.now(),
    items: (program?.items ?? []).flatMap((i) => {
      const x = B.exercise(i.exercise);
      return x ? [freshItem(x, i)] : [];
    }),
  };
  saveLog(log);
  void go("log", log.id);
}

function linkBox(heading, text, url, ...more) {
  return h(
    "section",
    { class: "box" },
    h("h2", null, heading),
    h("p", null, text),
    h(
      "div",
      { class: "row" },
      copyButton("Kopiera länken", url),
      navigator.share &&
        button("Dela", () => navigator.share({ title: "Laganda Träning", url }).catch(() => {})),
      more,
    ),
    h(
      "details",
      { "data-key": "qr-" + heading },
      h("summary", null, "Visa QR-kod"),
      globalThis.qrSvg(url),
    ),
  );
}
const athleteLinkBox = () =>
  linkBox(
    `Länken till ${B.bank.name}`,
    "Den personliga länken. Med den loggar man sina pass.",
    B.link("athlete", B.bank.athleteKey),
  );

const views = {
  home() {
    const going = logs().filter((l) => !l.finished);
    const recent = logs()
      .filter((l) => l.finished)
      .slice(0, 5);
    const list = programs();
    if (B.parent) {
      return [
        !Store.linkOf(B.id, "parent")?.saved &&
          linkBox(
            "Spara din föräldralänk",
            "Den är nyckeln till övningsbanken och går inte att få tillbaka. Lägg den som bokmärke eller skicka den till dig själv.",
            B.ownLink(),
            button(
              "Jag har sparat den",
              () => {
                Store.remember({ id: B.id, role: "parent", saved: true });
                render();
              },
              { class: "primary" },
            ),
          ),
        !list.length &&
          h(
            "section",
            { class: "box" },
            h("h2", null, "Börja med ett program"),
            h(
              "p",
              null,
              "Välj ett färdigt program eller sätt ihop ett eget av övningarna i banken.",
            ),
            button("Till programmen", () => go("programs"), { class: "primary" }),
          ),
        h("h2", null, "Senaste passen"),
        going.length || recent.length
          ? h("ul", { class: "rows" }, [...going, ...recent].map(logRow))
          : h("p", { class: "muted" }, "Inga pass än. De syns här medan de loggas."),
        athleteLinkBox(),
        installButton(),
      ];
    }
    return [
      going.length > 0 && [
        h("h2", null, "Fortsätt"),
        h("ul", { class: "rows" }, going.map(logRow)),
      ],
      h("h2", null, "Starta ett pass"),
      list.length
        ? h("ul", { class: "rows" }, list.map(programRow))
        : h("p", { class: "muted" }, "Det finns inga program än."),
      button("Eget pass utan program", () => startPass(null)),
      recent.length > 0 && [
        h("h3", null, "Senast"),
        h("ul", { class: "rows" }, recent.map(logRow)),
      ],
      installButton(),
    ];
  },

  install() {
    const steps = (...all) =>
      h(
        "ol",
        null,
        all.map((x) => h("li", null, x)),
      );
    return [
      back("Tillbaka", "home"),
      title("Träning som app i telefonen"),
      h(
        "p",
        null,
        "Du får en ikon på hemskärmen som öppnar den här övningsbanken direkt. Den går att öppna också utan nät.",
      ),
      installed()
        ? h("p", null, "Du använder appen nu.")
        : iPhone
          ? [
              steps(
                "Öppna länken i Safari, om du inte redan är där.",
                "Tryck på delningsknappen, fyrkanten med en pil uppåt.",
                "Välj ”Lägg till på hemskärmen” och sedan ”Lägg till”.",
                "Öppna appen från ikonen en gång medan du har nät. Sedan fungerar den utan.",
              ),
            ]
          : [
              installPrompt &&
                button(
                  "Lägg till på hemskärmen",
                  async () => {
                    const asked = installPrompt;
                    installPrompt = null; // can be used once
                    await asked.prompt();
                    render();
                  },
                  { class: "primary" },
                ),
              h("p", null, installPrompt ? "Eller gör så här:" : "Gör så här:"),
              steps(
                "Öppna länken i Chrome, om du inte redan är där.",
                "Tryck på menyn med tre prickar.",
                "Välj ”Lägg till på startskärmen” eller ”Installera appen”.",
              ),
            ],
      h(
        "p",
        { class: "muted" },
        "Ikonen öppnar allt som din länk öppnar. Lägg den bara i en telefon där det är i sin ordning.",
      ),
    ];
  },

  // --- passes ---

  history() {
    const list = logs();
    const months = [...new Set(list.map((l) => l.date.slice(0, 7)))];
    return [
      title("Historik"),
      !list.length && h("p", { class: "muted" }, "Inga pass än."),
      months.map((m) => [
        h("h3", null, upper(month(m + "-01"))),
        h("ul", { class: "rows" }, list.filter((l) => l.date.startsWith(m)).map(logRow)),
      ]),
      (list.length > 0 || B.messages.size > 0) &&
        button("Ladda ner pass och chatt som text", download),
    ];
  },

  log(id) {
    const l = B.logs.get(id);
    if (!l) return missing("Passet finns inte längre.", "history");
    const mine = !B.parent;
    /** Changes the newest pass: what is on the screen may be older. */
    const change = (work) => {
      const next = copy(B.logs.get(id));
      if (!next) return;
      work(next);
      saveLog(next);
    };
    return [
      back("Tillbaka", l.finished ? "history" : "home"),
      title(l.name),
      mine
        ? h(
            "label",
            { class: "actions" },
            "Datum",
            h("input", {
              type: "date",
              value: l.date,
              max: today(),
              required: true,
              onchange: (e) => {
                const ok = e.target.value && e.target.value <= today();
                e.target.setAttribute("aria-invalid", String(!ok));
                if (ok) change((x) => (x.date = e.target.value));
              },
            }),
          )
        : h("p", { class: "muted" }, upper(day(l.date)), l.finished ? "" : " · pågår"),
      B.refused.has(id) &&
        h("p", { class: "warn", role: "alert" }, "Passet är inte sparat: " + B.refused.get(id)),
      h(
        "ol",
        { class: "items" },
        l.items.map((x, i) => (mine ? itemForm(l, x, i, change) : itemView(l, x, i))),
      ),
      mine && [
        h(
          "div",
          { class: "row actions" },
          button("Lägg till övning", () =>
            pick((chosen) => {
              change((x) => x.items.push(...chosen.map((y) => freshItem(y))));
              render();
            }),
          ),
          !l.finished &&
            button(
              "Avsluta passet",
              () => {
                change((x) => (x.finished = true));
                void go("home");
              },
              { class: "primary", disabled: !l.items.length },
            ),
        ),
      ],
      h(
        "section",
        { class: "box" },
        h("h2", null, "Kommentarer på passet"),
        thread(id, mine ? "Hur gick passet?" : "Skriv en kommentar"),
      ),
      mine && [
        button("Ta bort passet", async () => {
          if (!(await ask("Ta bort passet? Det går inte att ångra.", "Ta bort passet"))) return;
          if (await attempt(() => remove("logs", id)))
            void go("home", undefined, { replace: true });
        }),
      ],
    ];
  },

  chat() {
    return [
      title("Chatt"),
      h(
        "p",
        { class: "muted" },
        B.parent
          ? `Mellan ${B.bank.name} och alla som har föräldralänken.`
          : "Alla som har föräldralänken läser det du skriver.",
      ),
      thread(null, "Skriv ett meddelande"),
    ];
  },

  // --- programmes ---

  programs() {
    const list = programs();
    const edit = B.mayEdit();
    return [
      title("Program"),
      edit &&
        h(
          "div",
          { class: "actions" },
          button("Sätt ihop ett program", () => go("edit-program", newId()), { class: "primary" }),
        ),
      list.length
        ? h("ul", { class: "rows" }, list.map(programRow))
        : h("p", { class: "muted" }, "Det finns inga program än."),
      edit && [
        h("h2", null, "Färdiga program"),
        h(
          "p",
          { class: "muted" },
          "Ett färdigt program läggs till i banken. Sedan kan du ändra i det.",
        ),
        h(
          "ul",
          { class: "rows" },
          PROGRAMS.map((p) =>
            h(
              "li",
              null,
              button(
                [
                  h("strong", null, p.name),
                  h("span", { class: "muted" }, `${p.items.length} övningar · ${p.text}`),
                ],
                () => go("ready", p.id),
                { class: "open" },
              ),
            ),
          ),
        ),
      ],
    ];
  },

  ready(id) {
    const p = PROGRAMS.find((x) => x.id === id);
    if (!p) return missing("Programmet finns inte.", "programs");
    return [
      back("Program", "programs"),
      title(p.name),
      markdown(p.text),
      planList(p),
      B.mayEdit() &&
        button(
          "Lägg till i banken",
          async () => {
            const own = {
              ...copy(p),
              id: newId(),
              items: p.items.map((x) => ({ ...x, note: "" })),
            };
            if (await attempt(() => save("programs", own)))
              void go("program", own.id, { replace: true });
          },
          { class: "primary" },
        ),
    ];
  },

  program(id) {
    const p = B.programs.get(id);
    if (!p) return missing("Programmet finns inte längre.", "programs");
    const last = logs().find((l) => l.name === p.name);
    return [
      back("Tillbaka", B.parent ? "programs" : "home"),
      title(p.name),
      last && h("p", { class: "muted" }, "Gjordes senast " + day(last.date)),
      p.text && markdown(p.text),
      !B.parent &&
        h(
          "div",
          { class: "actions" },
          button("Starta passet", () => startPass(p), {
            class: "primary",
            disabled: !p.items.length,
          }),
        ),
      p.items.length ? planList(p) : h("p", { class: "muted" }, "Programmet har inga övningar."),
      B.mayEdit() &&
        h(
          "div",
          { class: "row" },
          button("Ändra programmet", () => go("edit-program", id)),
          button("Ta bort programmet", async () => {
            const question = `Ta bort programmet ${p.name}? Pass som redan är loggade finns kvar.`;
            if (!(await ask(question, "Ta bort programmet"))) return;
            if (await attempt(() => remove("programs", id)))
              void go("programs", undefined, { replace: true });
          }),
        ),
    ];
  },

  "edit-program"(id) {
    const before = B.programs.get(id);
    const draft = copy(before) ?? { id, name: "", text: "", items: [] };
    editing = { dirty: false };
    const touched = () => (editing.dirty = true);
    const items = h("ol", { class: "items" });
    const empty = h("p", { class: "muted" }, "Inga övningar valda än.");
    const said = h("p", { class: "muted", role: "status" });
    const move = (i, by) => {
      const [x] = draft.items.splice(i, 1);
      draft.items.splice(i + by, 0, x);
      touched();
      draw();
      const target = items.children[i + by];
      (
        target.querySelector(by < 0 ? "button.up:enabled" : "button.down:enabled") ??
        target.querySelector("button:enabled")
      ).focus();
      said.textContent = `${B.exercise(x.exercise)?.name} är nu nummer ${i + by + 1}.`;
    };
    const draw = () => {
      empty.hidden = draft.items.length > 0;
      items.replaceChildren(
        ...draft.items.map((x, i) => {
          const name = B.exercise(x.exercise)?.name ?? "Borttagen övning";
          return h(
            "li",
            { class: "item" },
            h("h2", null, `${i + 1}. ${name}`),
            h(
              "div",
              { class: "row" },
              setsField(x.sets, (v) => ((x.sets = v), touched())),
              h(
                "label",
                { class: "small" },
                "Antal eller tid",
                h("input", {
                  value: x.amount,
                  maxlength: 40,
                  placeholder: "10 eller 30 s",
                  oninput: (e) => ((x.amount = e.target.value), touched()),
                }),
              ),
              h(
                "label",
                { class: "whole" },
                "Råd (valfritt)",
                h("input", {
                  value: x.note,
                  maxlength: 200,
                  oninput: (e) => ((x.note = e.target.value), touched()),
                }),
              ),
            ),
            h(
              "div",
              { class: "row actions" },
              button("Upp", () => move(i, -1), {
                class: "up",
                disabled: i === 0,
                "aria-label": `Flytta upp ${name}`,
              }),
              button("Ner", () => move(i, 1), {
                class: "down",
                disabled: i === draft.items.length - 1,
                "aria-label": `Flytta ner ${name}`,
              }),
              button(
                "Ta bort",
                () => {
                  draft.items.splice(i, 1);
                  touched();
                  draw();
                  said.textContent = `${name} är borttagen.`;
                  addButton.focus();
                },
                { "aria-label": `Ta bort ${name}` },
              ),
            ),
          );
        }),
      );
    };
    const addButton = button("Lägg till övningar", () =>
      pick((chosen) => {
        draft.items.push(
          ...chosen.map((x) => ({ exercise: x.id, sets: 3, amount: "10", note: "" })),
        );
        touched();
        draw();
        said.textContent = chosen.map((x) => x.name).join(", ") + " är tillagda.";
        addButton.focus();
      }),
    );
    draw();
    return [
      back("Avbryt", before ? "program" : "programs", before ? id : undefined),
      title(before ? "Ändra programmet" : "Nytt program"),
      form(
        async () => {
          // An exercise that somebody deleted while this was open.
          draft.items = draft.items.filter((x) => B.exercise(x.exercise));
          await save("programs", draft);
          editing = null;
          void go("program", id, { replace: true });
        },
        nameField("Programmets namn", draft, touched),
        h("div", null, h("h2", null, "Övningar"), empty, items, said, addButton),
        textField("Beskrivning (valfritt)", draft, 2000, 3, touched),
      ),
    ];
  },

  // --- exercises ---

  exercises() {
    return [
      title("Övningar"),
      B.mayEdit() &&
        h(
          "div",
          { class: "actions" },
          button("Skriv en egen övning", () => go("edit-exercise", newId()), { class: "primary" }),
        ),
      exerciseList(search, (x) =>
        button(
          [
            h("strong", null, x.name),
            h("span", { class: "muted" }, x.category + (B.exercises.has(x.id) ? " · egen" : "")),
          ],
          () => go("exercise", x.id),
          { class: "open" },
        ),
      ),
    ];
  },

  exercise(id) {
    const x = B.exercise(id);
    if (!x) return missing("Övningen finns inte längre.", "exercises");
    const own = B.exercises.has(id);
    const used = programs().filter((p) => p.items.some((i) => i.exercise === id));
    const done = history(id).slice(0, 10);
    return [
      back("Övningar", "exercises"),
      title(x.name),
      h("p", { class: "muted" }, x.category + (own ? " · egen övning" : "")),
      x.text.trim() ? markdown(x.text) : h("p", { class: "muted" }, "Ingen beskrivning."),
      done.length > 0 && [
        h("h2", null, "Gjord"),
        h(
          "ul",
          null,
          done.map((d) => h("li", null, doneText(d))),
        ),
      ],
      used.length > 0 &&
        h("p", { class: "muted" }, "Finns i: " + used.map((p) => p.name).join(", ")),
      B.mayEdit() &&
        h(
          "div",
          { class: "row actions" },
          own
            ? button("Ändra övningen", () => go("edit-exercise", id))
            : button("Gör en egen variant", () => go("edit-exercise", newId() + ":" + id)),
          own &&
            button("Ta bort övningen", async () => {
              const question =
                `Ta bort övningen ${x.name}?` +
                (used.length
                  ? ` Den försvinner också ur: ${used.map((p) => p.name).join(", ")}.`
                  : "") +
                " Pass som redan är loggade har den kvar.";
              if (!(await ask(question, "Ta bort övningen"))) return;
              if (await attempt(() => remove("exercises", id)))
                void go("exercises", undefined, { replace: true });
            }),
        ),
    ];
  },

  "edit-exercise"(ref) {
    const [id, from] = ref.split(":");
    const before = B.exercises.get(id);
    const draft = copy(before) ?? {
      name: "",
      category: "",
      text: "",
      ...copy(from ? B.exercise(from) : undefined),
      id,
    };
    editing = { dirty: false };
    const touched = () => (editing.dirty = true);
    const NEW = "\u0000";
    const own = h(
      "label",
      { hidden: true },
      "Den nya kategorins namn",
      h("input", {
        maxlength: 40,
        oninput: (e) => ((draft.category = e.target.value), touched()),
      }),
    );
    return [
      back("Avbryt", before || from ? "exercise" : "exercises", before ? id : from),
      title(before ? "Ändra övningen" : "Ny övning"),
      form(
        async () => {
          await save("exercises", draft);
          editing = null;
          void go("exercise", id, { replace: true });
        },
        nameField("Övningens namn", draft, touched),
        h(
          "label",
          null,
          "Kategori",
          h(
            "select",
            {
              required: true,
              onchange: (e) => {
                const isNew = e.target.value === NEW;
                own.hidden = !isNew;
                own.querySelector("input").required = isNew;
                draft.category = isNew ? own.querySelector("input").value : e.target.value;
                touched();
                if (isNew) own.querySelector("input").focus();
              },
            },
            h("option", { value: "" }, "Välj kategori"),
            categories().map((c) => h("option", { value: c, selected: c === draft.category }, c)),
            h("option", { value: NEW }, "Ny kategori …"),
          ),
        ),
        own,
        textField("Beskrivning", draft, 5000, 10, touched),
      ),
    ];
  },

  // --- settings (the parent's) ---

  settings() {
    if (!B.parent) return missing("Finns bara med föräldralänken.", "home");
    const draft = { name: B.bank.name, athleteEdits: B.bank.athleteEdits };
    return [
      title("Inställningar"),
      form(
        async () => {
          await request("PATCH", "", draft);
          $("app").querySelector("form [role=status]").textContent = "Sparat.";
        },
        nameField("Vem tränar?", draft, () => {}, 60),
        h(
          "label",
          { class: "check" },
          h("input", {
            type: "checkbox",
            checked: draft.athleteEdits,
            onchange: (e) => (draft.athleteEdits = e.target.checked),
          }),
          "Den som tränar får också göra övningar och program",
        ),
      ),
      athleteLinkBox(),
      linkBox(
        "Din föräldralänk",
        "Dela den bara med någon som ska få ändra allt, till exempel en annan förälder.",
        B.ownLink(),
      ),
      h(
        "section",
        { class: "box" },
        h("h2", null, "Om en länk har kommit fel"),
        h("p", null, "Gör en ny länk, så slutar den gamla att fungera."),
        h(
          "div",
          { class: "row" },
          button("Ny personlig länk", async () => {
            const question = `Göra en ny personlig länk? Den gamla slutar fungera, och ${B.bank.name} behöver få den nya.`;
            if (await ask(question, "Gör en ny länk"))
              await attempt(() => request("POST", "/new-athlete-link"));
          }),
          button("Ny föräldralänk", async () => {
            const question =
              "Göra en ny föräldralänk? Den gamla slutar fungera för alla som har den. Spara den nya direkt.";
            if (!(await ask(question, "Gör en ny länk"))) return;
            await attempt(async () => {
              const { key } = await request("POST", "/new-parent-link");
              Store.remember({ id: B.id, role: "parent", key, saved: false });
              globalThis.history.replaceState({ view: "home" }, "", B.link("parent", key));
              location.reload();
            });
          }),
        ),
      ),
      h(
        "section",
        { class: "box" },
        h("h2", null, "Radera övningsbanken"),
        h(
          "p",
          null,
          `Om ingen öppnar övningsbanken raderas den ${dayLong(B.bank.expires)}. Varje gång någon öppnar den flyttas dagen fram.`,
        ),
        button("Radera allt nu", async () => {
          const question = `Radera övningsbanken för ${B.bank.name} med alla program och pass? Det går inte att ångra.`;
          if (await ask(question, "Radera allt")) await attempt(() => request("DELETE", ""));
        }),
      ),
    ];
  },
};

const search = { search: "", category: "", sort: "category" };

// --- parts of the views -------------------------------------------------------------------

/** Drawn again when a message comes, whatever is being written. */
let drawThread = () => {};
/** What is being written, over a page drawn again: "chat" or the pass's ID -> the text. */
const drafts = new Map();
const PAGE = 100;

/** The messages about one pass, or the chat (null), and a field to write in. */
function thread(log, label) {
  const key = log ?? "chat";
  let shownCount = PAGE;
  const list = h("ol", { class: "thread", role: "log", "aria-label": label });
  const older = button("Visa äldre", () => {
    shownCount += PAGE;
    draw();
  });
  const one = (m) => {
    const mine = m.by === B.role;
    const who = mine ? "Du" : m.by === "parent" ? "Förälder" : B.bank.name;
    const refused = B.refused.get(m.id);
    return h(
      "li",
      { class: mine ? "mine" : null },
      h("p", { class: "pre" }, m.text),
      h(
        "p",
        { class: "meta" },
        h(
          "span",
          { class: refused && "warn" },
          m.n
            ? `${who}, ${day(dayOf(m.at))} ${clock(m.at)}`
            : refused
              ? "Inte skickat: " + refused
              : "Skickas …",
        ),
        mine &&
          button(
            "Ta bort",
            async () => {
              if (!m.n) return dropMessage(m.id);
              if (!(await ask("Ta bort det du skrev? Det försvinner för alla.", "Ta bort"))) return;
              if (await attempt(() => remove("messages", m.id))) draw();
            },
            { class: "plain", "aria-label": "Ta bort: " + m.text.slice(0, 40) },
          ),
      ),
    );
  };
  function draw() {
    const all = B.thread(log);
    older.hidden = all.length <= shownCount;
    list.replaceChildren(...all.slice(-shownCount).map(one));
    if (document.visibilityState === "visible") B.markRead(log);
  }
  draw();
  drawThread = draw;
  const area = h("textarea", {
    rows: 2,
    maxlength: 1000,
    value: drafts.get(key) ?? "",
    oninput: () => drafts.set(key, area.value),
  });
  return [
    older,
    list,
    h(
      "form",
      {
        class: "write",
        onsubmit: (e) => {
          e.preventDefault();
          const text = area.value.trim();
          if (!text) return area.focus();
          sendMessage(text, log);
          area.value = "";
          drafts.delete(key);
          area.focus();
          if (log === null) scrollTo(0, document.body.scrollHeight);
        },
      },
      h("label", { class: "grow" }, label, area),
      h("button", { class: "primary" }, "Skicka"),
    ),
  ];
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && B.bank) {
    drawThread();
    renderHead();
  }
});

// --- the icon on the home screen ---

// Only Apple's browsers have this. They keep the page's whole address, with the
// key, and give the app a storage of its own, so there the link must be in it.
const iPhone = "standalone" in navigator;
const installed = () =>
  navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
const installButton = () =>
  !installed() && button("Lägg Träning på hemskärmen", () => go("install"));
let installPrompt = null;
addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installPrompt = e;
  if (shown.view === "install" && B.bank) render();
});
if (B.role && !iPhone)
  document.head.append(
    h("link", {
      rel: "manifest",
      href: `/traning/${B.id}.webmanifest?as=${B.parent ? "p" : "u"}`,
    }),
  );

const missing = (text, view) => [back("Tillbaka", view), h("p", null, text)];

const planList = (p) =>
  h(
    "ol",
    { class: "items" },
    p.items.map((x, i) => {
      const e = B.exercise(x.exercise);
      if (!e) return null;
      return h(
        "li",
        { class: "item" },
        h("h2", null, `${i + 1}. ${e.name}`),
        h("p", null, amountOf(x)),
        x.note && h("p", { class: "muted" }, x.note),
        howTo(e, "how-" + i),
      );
    }),
  );

const setsField = (value, set) =>
  h(
    "label",
    { class: "small" },
    "Omgångar",
    h(
      "select",
      { onchange: (e) => set(Number(e.target.value)) },
      Array.from({ length: 20 }, (_, i) =>
        h("option", { value: i + 1, selected: i + 1 === value }, String(i + 1)),
      ),
    ),
  );

const weightField = (label, value, set) =>
  h(
    "label",
    { class: "small" },
    label,
    h("input", {
      inputmode: "decimal",
      autocomplete: "off",
      maxlength: 7,
      value: value === null ? "" : comma(value),
      oninput: (e) => {
        const s = e.target.value.trim().replace(",", ".");
        const ok = /^(\d{1,4}(\.\d{0,2})?)?$/.test(s) && Number(s) <= 1000;
        e.target.setAttribute("aria-invalid", String(!ok));
        if (ok) set(s ? Number(s) : null);
      },
    }),
  );

/** One exercise in a pass, for the athlete. */
function itemForm(l, x, i, change) {
  const said = B.said(x);
  const [last] = history(x.exercise, l.id);

  // One weight for the exercise, or one for each set.
  const single = h("div", { class: "small" });
  const each = h("div", { class: "persets", role: "group", "aria-label": "Vikt i kilo" });
  const box = h("input", {
    type: "checkbox",
    onchange: (e) => {
      const on = e.target.checked;
      change((n) => {
        const it = n.items[i];
        // The weight already written is where every set starts; back again the first one is kept.
        if (on) Object.assign(it, { weights: Array(it.sets).fill(it.weight), weight: null });
        else Object.assign(it, { weight: it.weights?.[0] ?? null, weights: null });
      });
      drawWeights();
    },
  });
  const perSet = h("label", { class: "check" }, box, "Olika vikt på omgångarna");
  const drawWeights = () => {
    const it = B.logs.get(l.id)?.items[i];
    if (!it) return;
    box.checked = !!it.weights;
    perSet.hidden = it.sets === 1;
    single.hidden = !!it.weights;
    each.hidden = !it.weights;
    single.replaceChildren(
      weightField("Vikt (kg)", it.weight, (w) => change((n) => (n.items[i].weight = w))),
    );
    each.replaceChildren(
      h("p", { class: "muted" }, "Vikt i kilo"),
      ...(it.weights ?? []).map((w, k) =>
        weightField(`Omgång ${k + 1}`, w, (v) => change((n) => (n.items[i].weights[k] = v))),
      ),
    );
  };
  drawWeights();

  const li = h(
    "li",
    { class: "item" + (x.done ? " done" : "") },
    h("h2", null, `${i + 1}. ${said.name}`),
    x.note && h("p", { class: "muted" }, x.note),
    last && h("p", { class: "muted" }, "Förra gången, " + doneText(last, false)),
    howTo(said, "how-" + i),
    h(
      "div",
      { class: "row" },
      setsField(x.sets, (v) => {
        change((n) => {
          const it = n.items[i];
          it.sets = v;
          if (it.weights && v === 1) Object.assign(it, { weight: it.weights[0], weights: null });
          else if (it.weights)
            it.weights = Array.from({ length: v }, (_, k) => it.weights[k] ?? null);
        });
        drawWeights();
      }),
      h(
        "label",
        { class: "small" },
        "Antal eller tid",
        h("input", {
          value: x.amount,
          maxlength: 40,
          oninput: (e) => change((n) => (n.items[i].amount = e.target.value)),
        }),
      ),
      single,
    ),
    perSet,
    each,
    h(
      "label",
      { class: "actions" },
      "Kommentar",
      h("textarea", {
        rows: 1,
        maxlength: 1000,
        value: x.comment,
        oninput: (e) => change((n) => (n.items[i].comment = e.target.value)),
      }),
    ),
    h(
      "label",
      { class: "check" },
      h("input", {
        type: "checkbox",
        checked: x.done,
        onchange: (e) => {
          li.classList.toggle("done", e.target.checked);
          change((n) => (n.items[i].done = e.target.checked));
        },
      }),
      "Klar",
    ),
  );
  return li;
}

/** One exercise in a pass, for the parent. */
function itemView(l, x, i) {
  const said = B.said(x);
  return h(
    "li",
    { class: "item" + (x.done ? " done" : "") },
    h("h2", null, `${i + 1}. ${said.name}`),
    h("p", null, amountOf(x), weightOf(x)),
    h("p", { class: "muted" }, x.done ? "✓ Klar" : l.finished ? "Inte gjord" : "Inte klar än"),
    x.comment && h("p", { class: "pre" }, x.comment),
    howTo(said, "how-" + i),
  );
}

function form(submit, ...fields) {
  const error = h("p", { class: "warn", role: "alert" });
  const send = h("button", { class: "primary" }, "Spara");
  return h(
    "form",
    {
      class: "fields",
      onsubmit: async (e) => {
        e.preventDefault();
        error.textContent = "";
        send.disabled = true;
        try {
          await submit();
        } catch (err) {
          error.textContent = err.message ?? "Det gick inte.";
        } finally {
          send.disabled = false;
        }
      },
    },
    fields,
    error,
    h("p", { class: "muted", role: "status" }),
    h("div", null, send),
  );
}
const nameField = (label, draft, touched, max = 80) =>
  h(
    "label",
    null,
    label,
    h("input", {
      required: true,
      maxlength: max,
      autocomplete: "off",
      value: draft.name,
      oninput: (e) => ((draft.name = e.target.value), touched()),
    }),
  );

/** A text in Laganda's Markdown: buttons for the common marks, and how it will look. */
function textField(label, draft, max, rows, touched) {
  const preview = h("div", { class: "preview" });
  const draw = () =>
    preview.replaceChildren(
      draft.text.trim() ? markdown(draft.text) : h("p", { class: "muted" }, "Här syns texten."),
    );
  const area = h("textarea", {
    rows,
    maxlength: max,
    value: draft.text,
    oninput: () => {
      draft.text = area.value;
      touched();
      draw();
    },
  });
  /** Puts marks around what is selected, or before each selected line. */
  const mark = (around, before) => () => {
    const { selectionStart: a, selectionEnd: b, value } = area;
    if (around) {
      area.setRangeText(around + (value.slice(a, b) || "text") + around, a, b, "select");
      area.setSelectionRange(
        area.selectionStart + around.length,
        area.selectionEnd - around.length,
      );
    } else {
      const from = value.lastIndexOf("\n", a - 1) + 1;
      const lines = value.slice(from, b).split("\n");
      area.setRangeText(lines.map((x, i) => before(i) + x).join("\n"), from, b, "end");
    }
    area.focus();
    area.dispatchEvent(new Event("input"));
  };
  /** A picture stands alone on its line. */
  const insert = (line) => {
    const { selectionEnd: at, value } = area;
    const before = value.slice(0, at).trimEnd();
    const after = value.slice(at).trimStart();
    const text = (before && before + "\n\n") + line + "\n\n" + after;
    if (text.length > max) return tell("Texten är full. Korta den och försök igen.");
    area.value = text;
    area.focus();
    area.dispatchEvent(new Event("input"));
  };
  draw();
  return h(
    "div",
    null,
    h(
      "div",
      { class: "row tools", role: "group", "aria-label": "Formatera texten" },
      button("Fet", mark("**")),
      button("Kursiv", mark("*")),
      button(
        "Rubrik",
        mark(null, () => "## "),
      ),
      button(
        "Lista",
        mark(null, () => "- "),
      ),
      button(
        "Numrerad lista",
        mark(null, (i) => `${i + 1}. `),
      ),
      B.parent && button("Bild", () => choosePicture(insert)),
    ),
    h("label", null, label, area),
    h(
      "details",
      { open: rows > 5, "data-key": "preview" },
      h("summary", null, "Så här blir det"),
      preview,
    ),
  );
}

/** Makes a picture small enough to send, and leaves out where and when it was taken. */
async function shrink(file) {
  const source = await createImageBitmap(file);
  for (const [side, quality] of [
    [1600, 0.82],
    [1280, 0.75],
    [1000, 0.65],
  ]) {
    const scale = Math.min(1, side / Math.max(source.width, source.height));
    const canvas = h("canvas", {
      width: Math.max(1, Math.round(source.width * scale)),
      height: Math.max(1, Math.round(source.height * scale)),
    });
    const ctx = canvas.getContext("2d");
    // A picture with see-through parts gets white behind it, not black.
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", quality));
    if (blob && blob.size < 950_000) return blob;
  }
  throw new Error("too large");
}

function choosePicture(insert) {
  let blob = null;
  const error = h("p", { class: "warn", role: "alert" });
  const preview = h("div", { class: "text" });
  const alt = h("input", { maxlength: 200, required: true, autocomplete: "off" });
  const add = h("button", { class: "primary", disabled: true }, "Lägg till bilden");
  const box = dialog(
    "Lägg till en bild",
    h("h2", null, "Lägg till en bild"),
    h(
      "form",
      {
        class: "fields",
        onsubmit: async (e) => {
          e.preventDefault();
          if (!blob) return;
          error.textContent = "";
          add.disabled = true;
          try {
            const id = newId().replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
            await addPicture(id, blob);
            box.close();
            insert(`![${alt.value.replace(/[[\]\n]/g, " ").trim()}](picture:${id})`);
          } catch (err) {
            error.textContent = err.message ?? "Det gick inte.";
            add.disabled = false;
          }
        },
      },
      h(
        "p",
        null,
        "Visa övningen, inte ansiktet. Ta inte med andra personer, och använd bara bilder som du har rätt till.",
      ),
      h(
        "label",
        null,
        "Välj bild",
        h("input", {
          type: "file",
          accept: "image/*",
          required: true,
          onchange: async (e) => {
            blob = null;
            add.disabled = true;
            error.textContent = "";
            preview.replaceChildren();
            const [file] = e.target.files;
            if (!file) return;
            try {
              blob = await shrink(file);
              const url = URL.createObjectURL(blob);
              box.addEventListener("close", () => URL.revokeObjectURL(url));
              preview.replaceChildren(h("img", { src: url, alt: "Bilden du valde" }));
              add.disabled = false;
            } catch {
              error.textContent =
                "Bilden går inte att läsa här. Prova en annan, eller en skärmbild av den.";
            }
          },
        }),
      ),
      preview,
      h(
        "label",
        null,
        "Vad visar bilden?",
        h("span", { class: "muted" }, "Läses upp för den som inte ser bilden."),
        alt,
      ),
      error,
      h(
        "div",
        { class: "row" },
        button("Avbryt", () => box.close()),
        add,
      ),
    ),
  );
}

function download() {
  const said = (m) =>
    `${dayOf(m.at)} ${clock(m.at)} ${m.by === "parent" ? "Förälder" : B.bank.name}: ` +
    m.text.replaceAll("\n", "\n  ");
  const text = logs()
    .map((l) =>
      [
        `${l.date} ${l.name}`,
        ...l.items.map(
          (x) =>
            `- ${B.said(x).name}: ${amountOf(x)}${weightOf(x)}` +
            (x.done ? "" : " (inte gjord)") +
            (x.comment ? "\n  " + x.comment.replaceAll("\n", "\n  ") : ""),
        ),
        ...B.thread(l.id).map(said),
      ].join("\n"),
    )
    .join("\n\n");
  const chat = B.thread(null);
  const talk = chat.length ? `\n\nChatt\n\n${chat.map(said).join("\n")}` : "";
  const url = URL.createObjectURL(
    new Blob(["\ufeff", `Träning: ${B.bank.name}\n\n${text}${talk}\n`], {
      type: "text/plain;charset=utf-8",
    }),
  );
  h("a", { href: url, download: `traning-${today()}.txt` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// --- drawing ---------------------------------------------------------------------------------

const TABS = [
  ["home", "Hem", []],
  ["history", "Historik", []],
  ["chat", "Chatt", []],
  ["programs", "Program", ["program", "ready", "edit-program"]],
  ["exercises", "Övningar", ["exercise", "edit-exercise"]],
  ["settings", "Inställningar", []],
];

function renderHead() {
  const under = (view, others) =>
    shown.view === "log"
      ? view === (B.logs.get(shown.id)?.finished ? "history" : "home")
      : shown.view === view || others.includes(shown.view);
  $("head").replaceChildren(
    h("p", { class: "muted" }, B.parent ? "Föräldralänk" : "Personlig länk"),
    h("p", null, h("strong", null, B.bank.name)),
    h(
      "nav",
      { "aria-label": "Övningsbanken" },
      TABS.filter(([view]) => view !== "settings" || B.parent).map(([view, text, others]) =>
        button(
          view === "chat" && B.unread(null) ? `${text} (${B.unread(null)})` : text,
          () => go(view),
          {
            "aria-current": under(view, others) && "page",
          },
        ),
      ),
    ),
  );
}

let stale = false;
const writing = () =>
  app.contains(document.activeElement) && document.activeElement.matches("input, textarea, select");
const focusable = () => [...app.querySelectorAll("button, summary, a, input, select, textarea")];

function render() {
  stale = false;
  drawThread = () => {};
  if (B.status === "gone" || B.status === "denied") {
    editing = null;
    $("head").replaceChildren();
    app.replaceChildren(
      h("h1", null, B.status === "gone" ? "Övningsbanken finns inte" : "Länken fungerar inte"),
      h(
        "p",
        null,
        B.status === "gone"
          ? "Den är raderad, eller så är adressen fel."
          : "Den är inte hel, eller så har föräldern gjort en ny. Be om länken igen.",
      ),
      h("p", null, h("a", { href: "/traning" }, "Till början")),
    );
    return;
  }
  if (!B.bank) return;
  document.title = `${B.bank.name} – Laganda Träning`;
  // What an iPhone suggests under the icon. It stays in the phone.
  if (!$("app-title"))
    document.head.append(h("meta", { id: "app-title", name: "apple-mobile-web-app-title" }));
  $("app-title").content = B.parent ? "Träning " + B.bank.name : "Träning";
  const view = Object.hasOwn(views, shown.view) ? shown.view : "home";
  app.replaceChildren(...[views[view](shown.id)].flat(Infinity).filter(Boolean));
  // After the view: opening the chat is reading it.
  renderHead();
}
/** Something came from the server: drawn again without losing where somebody is. */
function refresh() {
  if (editing) return;
  if (writing()) return void (stale = true);
  const open = [...app.querySelectorAll("details[open]")].map((x) => x.dataset.key);
  const focused = focusable().indexOf(document.activeElement);
  const y = scrollY;
  render();
  for (const x of app.querySelectorAll("details")) if (open.includes(x.dataset.key)) x.open = true;
  if (focused >= 0) focusable()[focused]?.focus({ preventScroll: true });
  scrollTo(0, y);
}
app.addEventListener("focusout", () => setTimeout(() => stale && !writing() && refresh()));

function renderStatus() {
  const text = B.refused.size
    ? "Något kunde inte sparas."
    : B.waiting()
      ? B.status !== "offline"
        ? "Sparar …"
        : "Ingen anslutning. Det du skrev finns i telefonen och skickas när du är uppkopplad."
      : B.status === "offline"
        ? "Ingen anslutning. Det du ser kan vara gammalt."
        : "";
  if ($("status").textContent !== text)
    $("status").replaceChildren(...(text ? [h("p", null, text)] : []));
}
let statusTimer;
let first = true;
B.onchange = (what) => {
  // "Saving …" only when it takes a while.
  clearTimeout(statusTimer);
  if (what === "saving" && B.waiting() && B.status === "online")
    statusTimer = setTimeout(renderStatus, 1500);
  else renderStatus();
  if (what === "message") {
    drawThread();
    if (B.bank) renderHead();
    // The lists say how many comments there are.
    if (["home", "history"].includes(shown.view)) refresh();
    return;
  }
  if (what === "saving" && !B.refused.size) return;
  if (first || B.status === "gone" || B.status === "denied") {
    first = !B.bank;
    render();
  } else refresh();
};
render();
void start();
worksOffline();
