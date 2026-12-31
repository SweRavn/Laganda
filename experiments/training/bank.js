// SPDX-License-Identifier: AGPL-3.0-only
// The bank page: the athlete starts and logs passes; the parent (and the
// athlete, when the parent says so) writes exercises and puts programmes
// together. What there is to show, and saving, is online.js.
import { CATEGORIES, PROGRAMS } from "./catalogue.js";
import { readExercises } from "./import.js";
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

const amountOf = (x) => (x.sets > 1 ? `${x.sets} × ${x.amount || "–"}` : x.amount || "1 set");

const setText = (r) =>
  [r.amount || "–", r.weight !== null && kg(r.weight)].filter(Boolean).join(", ");
/** "3 × 10, 40 kg" when the sets are alike, or one after the other: "10, 40 kg / 8, 42,5 kg". */
function rowsText(rows) {
  const all = rows.map(setText);
  if (rows.length > 1 && all.every((x) => x === all[0])) return `${rows.length} × ${all[0]}`;
  return all.join(" / ");
}
const doneIn = (x) => x.rows.filter((r) => r.done);
const isDone = (x) => x.rows.every((r) => r.done);
/** "2 av 6 set klara" in a whole pass. */
const progress = (l) => {
  const all = l.items.flatMap((x) => x.rows);
  return `${all.filter((r) => r.done).length} av ${all.length} set klara`;
};

const logs = () =>
  [...B.logs.values()].sort((a, b) => b.date.localeCompare(a.date) || b.created - a.created);
/** What was done of an exercise, newest first, except in the pass `not`. */
const history = (exercise, not) =>
  logs()
    .filter((l) => l.id !== not)
    .flatMap((l) =>
      l.items
        .filter((x) => x.exercise === exercise && doneIn(x).length)
        .map((x) => ({ date: l.date, x })),
    );
const doneText = ({ date, x }, first = true) =>
  `${first ? upper(day(date)) : day(date)}: ${rowsText(doneIn(x))}`;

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
          `${upper(day(l.date))} · ${progress(l)}`,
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
  note: plan?.note ?? "",
  rows: Array.from({ length: plan?.sets ?? 3 }, () => ({
    amount: plan?.amount ?? "",
    weight: null,
    done: false,
  })),
  comment: "",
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

/** What a link is for, the same way for every link: who gets it, and what it opens. */
const LINKS = {
  parent: () => ({
    heading: "Förälderns länk",
    who: "Dig och andra vuxna i familjen. Aldrig den som tränar.",
    can: "Göra program och övningar, se alla pass, kommentera och chatta, och radera allt.",
    not: "Logga pass.",
  }),
  athlete: () => ({
    heading: `Länken till ${B.bank.name}`,
    who: `${B.bank.name}, som tränar.`,
    can:
      "Logga pass, kommentera och chatta." +
      (B.bank.athleteEdits ? " Också göra program och övningar." : ""),
    not: B.bank.athleteEdits
      ? "Se förälderns länk eller radera övningsbanken."
      : "Ändra program och övningar.",
  }),
};
function linkBox(which, url, ...more) {
  const { heading, who, can, not } = LINKS[which]();
  const fact = (name, text) => [h("dt", null, name), h("dd", null, text)];
  return h(
    "section",
    { class: "box" },
    h("h2", null, heading),
    h("dl", { class: "facts" }, fact("Till", who), fact("Kan", can), fact("Kan inte", not)),
    h(
      "div",
      { class: "row" },
      copyButton("Kopiera länken", url),
      navigator.share &&
        button("Skicka", () =>
          navigator.share({ title: "Laganda Egen träning", url }).catch(() => {}),
        ),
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
const athleteLinkBox = () => linkBox("athlete", B.link("athlete", B.bank.athleteKey));

/** The address that both links can be sent to again. */
function recoveryBox() {
  if (!B.bank.mail) return null;
  const { recovery } = B.bank;
  const draft = { email: "" };
  return h(
    "section",
    { class: "box", id: "recovery" },
    h("h2", null, "Återställning med mejl"),
    h(
      "p",
      null,
      recovery
        ? ["Länkarna kan skickas till ", h("strong", null, recovery), "."]
        : "Tappar du bort länkarna kan du få dem igen med mejl. Skriv in din adress, så skickar vi dem dit direkt.",
    ),
    h(
      "p",
      { class: "muted" },
      recovery
        ? "Du ber om dem längst ner på appens startsida."
        : "Skriv en vuxens adress, eftersom förälderns länk följer med. Vi sparar inte adressen så att den går att läsa, bara så att vi känner igen den.",
    ),
    form(
      async () => {
        await request("PUT", "/recovery", draft);
        tell(
          "Mejlet är skickat. Kommer det inte fram: titta i skräpposten och kontrollera adressen.",
        );
      },
      h(
        "label",
        null,
        recovery ? "Byt till en annan adress" : "Din mejladress",
        h("input", {
          type: "email",
          required: true,
          maxlength: 254,
          autocomplete: "email",
          oninput: (e) => (draft.email = e.target.value),
        }),
      ),
    ),
    recovery &&
      h(
        "div",
        { class: "actions" },
        button("Ta bort adressen", async () => {
          const question =
            "Ta bort återställningsadressen? Tappar du sedan bort länkarna går de inte att få tillbaka.";
          if (await ask(question, "Ta bort adressen"))
            await attempt(() => request("DELETE", "/recovery"));
        }),
      ),
  );
}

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
          h(
            "p",
            null,
            h("strong", null, "Spara förälderns länk nu."),
            " Den är din nyckel hit. Lägg den som bokmärke eller skicka den till dig själv.",
          ),
        !Store.linkOf(B.id, "parent")?.saved &&
          linkBox(
            "parent",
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
        !B.bank.recovery && recoveryBox(),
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
      title("Egen träning som app i telefonen"),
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
          ? `Mellan ${B.bank.name} och alla som har förälderns länk.`
          : "Alla som har förälderns länk läser det du skriver.",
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
          h(
            "div",
            { class: "row" },
            button("Sätt ihop ett program", () => go("edit-program", newId()), {
              class: "primary",
            }),
            button("Importera från en fil", () => go("import")),
          ),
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
          h(
            "div",
            { class: "row" },
            button("Skriv en egen övning", () => go("edit-exercise", newId()), {
              class: "primary",
            }),
            button("Importera övningar", () => go("import")),
          ),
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

  import() {
    if (!B.mayEdit()) return missing("Den här länken får inte göra övningar.", "home");
    editing = { dirty: false };
    const state = {
      read: { exercises: [], problems: [] },
      replace: false,
      program: false,
      name: "",
    };
    const own = new Map([...B.exercises.values()].map((x) => [fold(x.name), x]));
    const out = h("div", { role: "status" });
    const error = h("p", { class: "warn", role: "alert" });
    const send = button("Importera", run, { class: "primary" });
    /** The exercises that will be written, and what a programme of them all would hold. */
    const chosen = () =>
      state.read.exercises.filter((x) => state.replace || !own.has(fold(x.name)));
    const area = h("textarea", {
      rows: 8,
      oninput: () => {
        editing.dirty = area.value.trim() !== "";
        state.read = readExercises(area.value);
        state.program = state.read.exercises.some((x) => x.sets || x.amount);
        draw();
      },
    });
    const check = (label, name, disabled) =>
      h(
        "label",
        { class: "check" },
        h("input", {
          type: "checkbox",
          checked: state[name],
          disabled,
          onchange: (e) => {
            state[name] = e.target.checked;
            draw();
          },
        }),
        label,
      );
    const draw = () => {
      const { exercises, problems } = state.read;
      const known = exercises.filter((x) => own.has(fold(x.name)));
      const tooMany = exercises.length > 40;
      if (tooMany) state.program = false;
      const count = chosen().length;
      send.disabled = !count && !(state.program && exercises.length);
      send.textContent =
        count === 1 ? "Importera 1 övning" : count ? `Importera ${count} övningar` : "Importera";
      if (!area.value.trim()) return out.replaceChildren();
      out.replaceChildren(
        ...[
          h(
            "h2",
            null,
            exercises.length === 1 ? "1 övning i filen" : `${exercises.length} övningar i filen`,
          ),
          !exercises.length &&
            h("p", null, "Ingen rubrik hittades. Varje övning ska börja med en rad som ”# Namn”."),
          problems.length > 0 &&
            h(
              "ul",
              { class: "warn" },
              problems.map((x) => h("li", null, x)),
            ),
          h(
            "ul",
            { class: "rows" },
            exercises.map((x) =>
              h(
                "li",
                { class: "item" },
                h("strong", null, x.name),
                h(
                  "p",
                  { class: "muted" },
                  [
                    x.category || "Övrigt",
                    (x.sets || x.amount) && amountOf({ sets: x.sets ?? 3, amount: x.amount }),
                    own.has(fold(x.name)) &&
                      (state.replace ? "byts ut" : "finns redan, hoppas över"),
                  ]
                    .filter(Boolean)
                    .join(" · "),
                ),
                howTo(x, "import-" + x.name),
              ),
            ),
          ),
          known.length > 0 && check("Byt ut egna övningar som har samma namn", "replace"),
          exercises.length > 0 &&
            check(
              tooMany
                ? "Gör också ett program av övningarna (går med högst 40)"
                : "Gör också ett program av övningarna",
              "program",
              tooMany,
            ),
          state.program && nameField("Programmets namn", state, () => {}),
        ].filter(Boolean),
      );
    };
    async function run() {
      const names = out.querySelector("input[required]");
      if (names && !names.reportValidity()) return;
      error.textContent = "";
      send.disabled = area.disabled = true;
      const known = categories();
      try {
        for (const x of chosen()) {
          const category =
            known.find((c) => fold(c) === fold(x.category)) ?? (x.category || "Övrigt");
          const id = own.get(fold(x.name))?.id ?? newId();
          await save("exercises", { id, name: x.name, category, text: x.text });
          // Known from now on: trying again after an error goes on from here.
          own.set(fold(x.name), { id });
        }
        const program = {
          id: newId(),
          name: state.name,
          text: "",
          items: state.read.exercises.map((x) => ({
            exercise: own.get(fold(x.name)).id,
            sets: x.sets ?? 3,
            amount: x.amount || "10",
            note: "",
          })),
        };
        if (state.program) await save("programs", program);
        editing = null;
        void go(state.program ? "program" : "exercises", state.program ? program.id : undefined, {
          replace: true,
        });
      } catch (e) {
        error.textContent = e.message ?? "Det gick inte.";
        area.disabled = false;
        draw();
      }
    }
    draw();
    return [
      back("Övningar", "exercises"),
      title("Importera övningar"),
      h(
        "p",
        null,
        "Välj en textfil i formatet Markdown (.md). Varje rubrik blir en övning, och texten under blir beskrivningen.",
      ),
      h(
        "p",
        null,
        h("a", { href: "/traning/mall.md", download: "mall-ovningar.md" }, "Ladda ner en mall"),
      ),
      h(
        "div",
        { class: "fields" },
        h(
          "label",
          null,
          "Välj fil",
          h("input", {
            type: "file",
            accept: ".md,.markdown,.txt,text/markdown,text/plain",
            onchange: async (e) => {
              const [file] = e.target.files;
              if (!file) return;
              if (file.size > 1e6) return tell("Filen är för stor.");
              state.name = file.name.replace(/\.[^.]*$/, "").slice(0, 80);
              area.value = await file.text();
              area.dispatchEvent(new Event("input"));
            },
          }),
        ),
        h("label", null, "Eller klistra in texten här", area),
        out,
        error,
        h("div", null, send),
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
    if (!B.parent) return missing("Finns bara med förälderns länk.", "home");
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
      linkBox("parent", B.ownLink()),
      recoveryBox(),
      h(
        "section",
        { class: "box" },
        h("h2", null, "Om en länk har kommit fel"),
        h("p", null, "Gör en ny länk, så slutar den gamla att fungera."),
        B.bank.recovery &&
          h(
            "p",
            { class: "muted" },
            `Den nya länken går att få på ${B.bank.recovery}. Byt adressen ovan om det inte är din.`,
          ),
        h(
          "div",
          { class: "row" },
          button(`Ny länk till ${B.bank.name}`, async () => {
            const question = `Göra en ny länk till ${B.bank.name}? Den gamla slutar fungera, och ${B.bank.name} behöver få den nya.`;
            if (await ask(question, "Gör en ny länk"))
              await attempt(() => request("POST", "/new-athlete-link"));
          }),
          button("Ny länk för föräldern", async () => {
            const question =
              "Göra en ny länk för föräldern? Den gamla slutar fungera för alla som har den. Spara den nya direkt.";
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
  !installed() && button("Lägg Egen träning på hemskärmen", () => go("install"));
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
    "Set",
    h(
      "select",
      { onchange: (e) => set(Number(e.target.value)) },
      Array.from({ length: 20 }, (_, i) =>
        h("option", { value: i + 1, selected: i + 1 === value }, String(i + 1)),
      ),
    ),
  );

const weightField = (label, value, set) =>
  h("input", {
    "aria-label": label,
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
  });

/**
 * One exercise in a pass, for the athlete: a row per set, each done by itself,
 * so that sets of different exercises can be done in turn.
 */
function itemForm(l, x, i, change) {
  const said = B.said(x);
  const [last] = history(x.exercise, l.id);
  const li = h("li", { class: "item" });
  const table = h("div", { class: "setrows", role: "group", "aria-label": "Set, " + said.name });
  const fewer = button("Ta bort set", () => {
    change((n) => n.items[i].rows.pop());
    draw();
  });
  const more = button("Lägg till set", () => {
    change((n) => {
      const { rows } = n.items[i];
      rows.push({ ...rows.at(-1), done: false });
    });
    draw();
  });
  const mark = () => {
    const now = B.logs.get(l.id)?.items[i];
    if (now) li.classList.toggle("done", isDone(now));
  };
  const draw = () => {
    const rows = B.logs.get(l.id)?.items[i]?.rows ?? [];
    fewer.disabled = rows.length <= 1;
    more.disabled = rows.length >= 20;
    const heads = ["Set", "Antal eller tid", "Vikt (kg)", "Klart"];
    table.replaceChildren(
      ...heads.map((text) => h("span", { class: "muted", "aria-hidden": "true" }, text)),
      ...rows.flatMap((r, k) => {
        const set = (work) => change((n) => work(n.items[i].rows[k]));
        return [
          h("span", { "aria-hidden": "true" }, String(k + 1)),
          h("input", {
            "aria-label": `Antal eller tid, set ${k + 1}`,
            value: r.amount,
            maxlength: 40,
            autocomplete: "off",
            // Digits only so far: the phone shows the keyboard with digits.
            inputmode: /^\d+$/.test(r.amount) && "decimal",
            oninput: (e) => set((n) => (n.amount = e.target.value)),
          }),
          weightField(`Vikt i kilo, set ${k + 1}`, r.weight, (w) => set((n) => (n.weight = w))),
          h(
            "label",
            { class: "tick" },
            h("input", {
              type: "checkbox",
              "aria-label": `Set ${k + 1} klart`,
              checked: r.done,
              onchange: (e) => {
                set((n) => (n.done = e.target.checked));
                mark();
              },
            }),
          ),
        ];
      }),
    );
    mark();
  };
  draw();
  li.append(
    h("h2", null, `${i + 1}. ${said.name}`),
    ...[
      x.note && h("p", { class: "muted" }, x.note),
      last && h("p", { class: "muted" }, "Förra gången, " + doneText(last, false)),
      howTo(said, "how-" + i),
    ].filter(Boolean),
    table,
    h("div", { class: "row actions" }, more, fewer),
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
  );
  return li;
}

/** One exercise in a pass, for the parent. */
function itemView(l, x, i) {
  const said = B.said(x);
  return h(
    "li",
    { class: "item" + (isDone(x) ? " done" : "") },
    h("h2", null, `${i + 1}. ${said.name}`),
    h(
      "ol",
      { class: "sets" },
      x.rows.map((r) =>
        h(
          "li",
          { class: r.done ? null : "muted" },
          setText(r),
          r.done ? " ✓ klart" : l.finished ? " · inte gjort" : "",
        ),
      ),
    ),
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
            `- ${B.said(x).name}: ` +
            (doneIn(x).length ? rowsText(doneIn(x)) : "inte gjord") +
            (doneIn(x).length && !isDone(x)
              ? ` (${doneIn(x).length} av ${x.rows.length} set)`
              : "") +
            (x.comment ? "\n  " + x.comment.replaceAll("\n", "\n  ") : ""),
        ),
        ...B.thread(l.id).map(said),
      ].join("\n"),
    )
    .join("\n\n");
  const chat = B.thread(null);
  const talk = chat.length ? `\n\nChatt\n\n${chat.map(said).join("\n")}` : "";
  const url = URL.createObjectURL(
    new Blob(["\ufeff", `Egen träning: ${B.bank.name}\n\n${text}${talk}\n`], {
      type: "text/plain;charset=utf-8",
    }),
  );
  h("a", { href: url, download: `egen-traning-${today()}.txt` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// --- drawing ---------------------------------------------------------------------------------

const TABS = [
  ["home", "Hem", []],
  ["history", "Historik", []],
  ["chat", "Chatt", []],
  ["programs", "Program", ["program", "ready", "edit-program"]],
  ["exercises", "Övningar", ["exercise", "edit-exercise", "import"]],
  ["settings", "Inställningar", []],
];

function renderHead() {
  const under = (view, others) =>
    shown.view === "log"
      ? view === (B.logs.get(shown.id)?.finished ? "history" : "home")
      : shown.view === view || others.includes(shown.view);
  $("head").replaceChildren(
    h("p", null, h("strong", null, B.bank.name)),
    h(
      "p",
      { class: "muted" },
      B.parent
        ? "Du är här med förälderns länk: du gör program och följer passen."
        : "Du är här med länken för den som tränar: du loggar passen.",
    ),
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
  document.title = `${B.bank.name} – Laganda Egen träning`;
  // What an iPhone suggests under the icon. It stays in the phone.
  if (!$("app-title"))
    document.head.append(h("meta", { id: "app-title", name: "apple-mobile-web-app-title" }));
  $("app-title").content = B.parent ? "Träning " + B.bank.name : "Egen träning";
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
