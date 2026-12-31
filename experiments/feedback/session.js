// SPDX-License-Identifier: AGPL-3.0-only
// The session page: for leaders a list of players and the open chat, the
// players' QR codes and the settings; for a player the chat with the leaders.
// What there is to show, and sending, is online.js; the report is report.js.
{
  const F = globalThis.Feedback;
  const Store = globalThis.FeedbackStore;
  const $ = (id) => document.getElementById(id);
  const app = $("app");
  const wide = matchMedia("(min-width: 800px)");
  const NAME_LENGTH = 60; // as the server (api.mjs)
  const TEXT_LENGTH = 1000;
  const PARENTS =
    "Länken fungerar på flera telefoner, så en förälder kan skanna samma kod och följa samtalet.";

  // --- small helpers -----------------------------------------------------------------

  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs ?? {})) {
      if (v === false || v === null || v === undefined) continue;
      if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "class") el.className = v;
      else if (k === "value") el.value = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const c of children.flat()) {
      if (c === null || c === undefined || c === false || c === "") continue;
      el.append(c);
    }
    return el;
  }

  /**
   * Makes `parent` hold one element per item, in order, and touches only what
   * changed: a new message must not take the focus or the scroll position.
   * Each item: { key, sig, make }; it is made again when `sig` changes.
   */
  function reconcile(parent, items) {
    const before = new Map([...parent.children].map((el) => [el.dataset.key, el]));
    let at = parent.firstElementChild;
    for (const { key, sig, make } of items) {
      let el = before.get(key);
      before.delete(key);
      if (!el || el.dataset.sig !== sig) {
        const fresh = make();
        fresh.dataset.key = key;
        fresh.dataset.sig = sig;
        if (el) {
          if (el === at) at = fresh;
          const focusable = (x) => [...x.querySelectorAll("button, input")];
          const focused = focusable(el).indexOf(document.activeElement);
          el.replaceWith(fresh);
          if (focused >= 0) focusable(fresh)[focused]?.focus({ preventScroll: true });
        }
        el = fresh;
      }
      if (el === at) at = at.nextElementSibling;
      else parent.insertBefore(el, at);
    }
    for (const el of before.values()) el.remove();
  }

  const format = (options) => {
    const f = new Intl.DateTimeFormat("sv-SE", options);
    return (ms) => f.format(ms);
  };
  const clock = format({ hour: "2-digit", minute: "2-digit" });
  const dayLong = format({ day: "numeric", month: "long", year: "numeric" });
  const dayShort = format({ day: "numeric", month: "short" });
  const weekday = format({ weekday: "long", day: "numeric", month: "long" });
  const weekdayYear = format({ weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const isToday = (ms) => new Date(ms).toDateString() === new Date().toDateString();
  /** The session's date is a day without a time zone. */
  const sessionDate = () => dayLong(new Date(F.session.date + "T12:00:00"));
  const expires = () => `${dayLong(F.session.expires)} kl. ${clock(F.session.expires)}`;

  const fold = (x) =>
    x
      .toLocaleLowerCase("sv")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "");

  const say = (text) => ($("live").textContent = text);

  function dialog(cls, ...children) {
    const el = h("dialog", { class: cls }, ...children);
    el.addEventListener("close", () => el.remove());
    document.body.append(el);
    el.showModal();
    return el;
  }
  /** Asks before something is deleted; resolves to true or false. */
  const ask = (question, yes) =>
    new Promise((resolve) => {
      let answer = false;
      const box = dialog(
        null,
        h("p", { id: "question" }, question),
        h(
          "div",
          { class: "row" },
          h("button", { type: "button", autofocus: true, onclick: () => box.close() }, "Avbryt"),
          h(
            "button",
            { type: "button", class: "danger", onclick: () => ((answer = true), box.close()) },
            yes,
          ),
        ),
      );
      box.setAttribute("aria-labelledby", "question");
      box.addEventListener("close", () => resolve(answer));
    });
  const tell = (text) => {
    const box = dialog(
      null,
      h("p", { role: "alert" }, text),
      h("button", { type: "button", onclick: () => box.close() }, "Stäng"),
    );
  };
  /** Runs a change on the server; says so when it did not work. */
  const attempt = async (work) => {
    try {
      await work();
      return true;
    } catch (e) {
      if (F.status !== "gone") tell(e.message ?? "Det gick inte.");
      return false;
    }
  };

  const leader = () => F.role === "leader";
  const players = () => [...F.players.values()];

  // --- where we are: kept in the browser's history, so that the phone's back button works ---

  const place = () => {
    const s = history.state ?? {};
    const view = ["chats", "codes", "settings"].includes(s.view) ? s.view : "chats";
    if (!leader()) return { view: "chats", player: players()[0]?.id };
    let player = F.players.has(s.player) ? s.player : undefined;
    if (!player && wide.matches) player = players()[0]?.id;
    return { view, player, overview: view === "codes" && s.overview === true };
  };
  function go(to, replace) {
    history[replace ? "replaceState" : "pushState"](to, "");
    draw();
    if (!replace) scrollTo(0, 0);
  }
  addEventListener("popstate", () => F.session && draw());

  // --- what has been read (in this browser) ------------------------------------------------

  const marks = Store.readMarks(F.id);
  /** Messages from the player that nobody has seen in this browser. */
  const unread = (p) =>
    p.messages.filter((m) => m.by === "player" && m.n > (marks[p.id] ?? 0)).length;
  function markRead(p) {
    const last = p?.messages.at(-1)?.n ?? 0;
    if (!p || document.visibilityState !== "visible" || last <= (marks[p.id] ?? 0)) return;
    marks[p.id] = last;
    Store.setReadMarks(F.id, marks);
  }

  /** Player ID -> what is written but not sent. */
  const drafts = new Map();

  // --- the chat -------------------------------------------------------------------------------------

  /** What the chat shows now: the player's ID. */
  const shown = { player: undefined };

  const log = h("ol", { class: "log", tabindex: 0, "aria-label": "Samtalet" });
  // Whoever is at the end of the chat stays there when a message comes, the
  // field grows or the keyboard opens; whoever reads further up is left alone.
  let following = true;
  const toEnd = () => {
    following = true;
    log.scrollTop = log.scrollHeight;
  };
  log.addEventListener("scroll", () => {
    following = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  });
  new ResizeObserver(() => following && toEnd()).observe(log);
  const nameField = h("input", {
    maxlength: NAME_LENGTH,
    autocomplete: "name",
    "aria-describedby": "composer-note",
  });
  const nameLabel = h("label", {}, "Ditt namn (spelaren ser det)", nameField);
  const field = h("textarea", {
    rows: 1,
    maxlength: TEXT_LENGTH,
    oninput: () => {
      if (shown.player) drafts.set(shown.player, field.value);
      grow();
    },
    onkeydown: (e) => {
      // With a keyboard Enter sends; on a phone it is a new line.
      if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
      if (!matchMedia("(hover: hover) and (pointer: fine)").matches) return;
      e.preventDefault();
      submit();
    },
  });
  const fieldLabel = h("span", { class: "sr" });
  const note = h("p", { id: "composer-note", role: "status" });
  const composer = h(
    "form",
    {
      class: "composer",
      onsubmit: (e) => {
        e.preventDefault();
        submit();
      },
    },
    note,
    nameLabel,
    h(
      "div",
      { class: "write" },
      h("label", {}, fieldLabel, field),
      h("button", { class: "primary" }, "Skicka"),
    ),
  );

  function composerNote(text, warn) {
    note.textContent = text;
    note.className = warn ? "warn" : "muted";
  }
  function grow() {
    field.style.height = "auto";
    field.style.height = field.scrollHeight + 2 + "px";
  }
  function drawDraft() {
    field.value = drafts.get(shown.player) ?? "";
    grow();
  }

  function submit() {
    const player = shown.player;
    if (!F.players.has(player)) return;
    const text = field.value.trim();
    if (!text) return field.focus();
    if (leader() && !Store.leaderName() && !nameField.value.trim()) {
      composerNote("Skriv ditt namn först, så att spelaren vet vem som skriver.", true);
      return nameField.focus();
    }
    if (leader() && !nameLabel.hidden) setLeaderName(nameField.value.trim());
    composerNote("");
    drafts.delete(player);
    F.send({ player, text, name: leader() ? leaderName : undefined });
    drawDraft();
    toEnd();
  }
  // Kept here too, for browsers that keep nothing.
  let leaderName = Store.leaderName();
  function setLeaderName(name) {
    leaderName = name;
    Store.setLeaderName(name);
    nameLabel.hidden = Boolean(name);
  }

  const previousButton = h(
    "button",
    { type: "button", "aria-label": "Föregående spelare", onclick: () => step(-1) },
    "‹",
  );
  const nextButton = h(
    "button",
    { type: "button", "aria-label": "Nästa spelare", onclick: () => step(1) },
    "›",
  );
  const backButton = h("button", { type: "button", class: "back", onclick: () => toList() });
  const chatName = h("h2", { tabindex: -1 });
  const chatHead = h(
    "div",
    { class: "chathead" },
    backButton,
    previousButton,
    chatName,
    nextButton,
  );
  const chat = h("section", { class: "chat", "aria-label": "Chatt" }, chatHead, log, composer);

  /** The next player in the list, around the end: standing by a court, one tap at a time. */
  function step(by) {
    const all = players().map((p) => p.id);
    const i = all.indexOf(shown.player);
    openChat(all[(i + by + all.length) % all.length], true);
  }
  function openChat(player, replace) {
    // From the list the way back is the list; between players it stays so.
    go({ ...(replace ? history.state : {}), view: "chats", player }, replace || wide.matches);
    if (!wide.matches) chatName.focus({ preventScroll: true });
  }
  const toList = () => {
    if (history.state?.fromList) history.back();
    else go({ view: "chats" }, true);
  };

  function messageItem(p, m) {
    const mine = m.by === F.role;
    const mayDelete = leader() || m.by === "player";
    return h(
      "li",
      { class: "msg" + (mine ? " mine" : "") },
      h(
        "div",
        { class: "meta" },
        h("strong", {}, m.by === "leader" ? m.name : p.name),
        h("time", { class: "muted", datetime: new Date(m.at).toISOString() }, clock(m.at)),
        mayDelete
          ? h(
              "button",
              {
                type: "button",
                onclick: async () => {
                  if (
                    await ask("Meddelandet tas bort för alla. Det går inte att ångra.", "Ta bort")
                  ) {
                    await attempt(() => F.request("DELETE", `/players/${p.id}/messages/${m.id}`));
                    log.focus({ preventScroll: true });
                  }
                },
              },
              "Ta bort",
            )
          : null,
      ),
      h("p", {}, m.text),
    );
  }

  /** A message that is not on the server yet, and says so. */
  function waitingItem(m) {
    const state = m.error
      ? "Inte skickat. " + m.error
      : F.status === "online"
        ? "Skickar …"
        : "Inte skickat än. Skickas när anslutningen är tillbaka.";
    return h(
      "li",
      { class: "msg mine" },
      h("p", {}, m.text),
      h("div", { class: "state" + (m.error ? " warn" : "") }, state),
      m.error
        ? h(
            "div",
            { class: "row" },
            h("button", { type: "button", onclick: () => F.retry(m.id) }, "Försök igen"),
            h("button", { type: "button", onclick: () => F.dropWaiting(m.id) }, "Ta bort"),
          )
        : null,
    );
  }

  function introItem() {
    return h(
      "li",
      { class: "intro muted" },
      leader()
        ? "Alla ledare i passet ser samtalet. Spelarens länk fungerar på flera telefoner, så en förälder kan följa det."
        : PARENTS,
    );
  }

  function drawLog() {
    const p = F.players.get(shown.player);
    if (!p) return log.replaceChildren();
    const items = [{ key: "intro", sig: F.role, make: introItem }];
    let day;
    for (const m of p.messages) {
      const d = isToday(m.at) ? "I dag" : weekday(m.at);
      if (d !== day)
        items.push({ key: "day " + d, sig: d, make: () => h("li", { class: "day muted" }, d) });
      day = d;
      items.push({ key: m.id, sig: "sent " + p.name, make: () => messageItem(p, m) });
    }
    for (const m of F.outbox.filter((x) => x.player === p.id))
      items.push({
        key: m.id,
        sig: `waiting ${m.error ?? ""} ${F.status}`,
        make: () => waitingItem(m),
      });
    reconcile(log, items);
    if (following) toEnd();
  }

  function drawChat(player) {
    const p = F.players.get(player);
    chat.hidden = !p;
    if (!p) return void (shown.player = undefined);
    const others = players().reduce((sum, x) => sum + (x.id === player ? 0 : unread(x)), 0);
    backButton.textContent = others ? `Alla (${others})` : "Alla";
    backButton.setAttribute(
      "aria-label",
      others ? `Alla spelare, ${others} olästa` : "Alla spelare",
    );
    chatHead.hidden = !leader();
    chatName.textContent = p.name;
    previousButton.disabled = nextButton.disabled = F.players.size < 2;
    nameLabel.hidden = !leader() || Boolean(leaderName);
    fieldLabel.textContent = leader() ? `Skriv till ${p.name}` : "Skriv till ledarna";
    field.placeholder = fieldLabel.textContent;
    if (shown.player !== player) {
      shown.player = player;
      composerNote("");
      log.replaceChildren();
      drawDraft();
      drawLog();
      toEnd();
    } else drawLog();
    markRead(p);
  }

  // --- the leaders' list of players -------------------------------------------------------------------

  let search = "";
  const list = h("ul", { class: "players" });
  const noMatch = h("p", { class: "muted" });
  const searchField = h("input", {
    type: "search",
    autocomplete: "off",
    oninput: () => {
      search = searchField.value;
      drawList();
    },
    onkeydown: (e) => {
      if (e.key !== "Escape" || !search) return;
      e.preventDefault();
      search = searchField.value = "";
      drawList();
    },
  });
  const listSide = h(
    "section",
    { class: "listside", "aria-label": "Spelare" },
    h("label", {}, "Sök spelare", searchField),
    noMatch,
    list,
  );

  function drawList() {
    const q = fold(search.trim());
    const matching = players().filter((p) => !q || fold(p.name).includes(q));
    noMatch.hidden = matching.length > 0;
    noMatch.textContent = F.players.size
      ? "Ingen spelare matchar."
      : "Inga spelare än. Lägg till dem under Inställningar.";
    const current = place().player;
    reconcile(
      list,
      matching.map((p) => {
        const last = p.messages.at(-1);
        const n = unread(p);
        const open = p.id === current;
        return {
          key: p.id,
          sig: [p.name, last?.id, p.messages.length, n, open, last && isToday(last.at)].join("|"),
          make: () =>
            h(
              "li",
              {},
              h(
                "button",
                {
                  type: "button",
                  "aria-current": open && wide.matches ? "page" : null,
                  onclick: () => {
                    openChat(p.id, wide.matches);
                    if (!wide.matches)
                      history.replaceState({ ...history.state, fromList: true }, "");
                  },
                },
                h("strong", {}, p.name),
                n
                  ? h("span", { class: "badge" }, n, h("span", { class: "sr" }, " olästa"))
                  : h("span"),
                h(
                  "span",
                  { class: "last muted" },
                  last
                    ? (last.by === "leader" ? last.name + ": " : "") +
                        last.text.replace(/\s+/g, " ").slice(0, 80)
                    : "Inget skrivet än",
                ),
                h(
                  "span",
                  { class: "when muted" },
                  last ? (isToday(last.at) ? clock(last.at) : dayShort(last.at)) : "",
                ),
              ),
            ),
        };
      }),
    );
  }

  // --- QR codes --------------------------------------------------------------------------------------------

  function copyButton(url, text = "Kopiera länk") {
    return h(
      "button",
      {
        type: "button",
        class: "noprint",
        onclick: async (e) => {
          const button = e.currentTarget;
          try {
            await navigator.clipboard.writeText(url);
            button.textContent = "Kopierad";
            setTimeout(() => (button.textContent = text), 2000);
          } catch {
            button.replaceWith(h("input", { readonly: true, value: url, "aria-label": "Länk" }));
          }
        },
      },
      text,
    );
  }
  function qr(url, label) {
    const svg = globalThis.qrSvg(url);
    svg.setAttribute("aria-label", label);
    return svg;
  }

  let codeSearch = "";
  const cards = h("div", { class: "qrs" });
  const codeSearchField = h("input", {
    type: "search",
    autocomplete: "off",
    placeholder: "Skriv några bokstäver i namnet",
    oninput: () => {
      codeSearch = codeSearchField.value;
      drawCodes();
    },
  });
  const codeTools = h(
    "div",
    { class: "row noprint" },
    h("label", { class: "grow" }, "Sök spelare", codeSearchField),
    h(
      "button",
      { type: "button", onclick: () => go({ view: "codes", overview: true }) },
      "Översikt för spelarna",
    ),
    h("button", { type: "button", onclick: () => print() }, "Skriv ut QR-koderna"),
  );
  const closeOverview = h(
    "button",
    { type: "button", class: "noprint", onclick: () => history.back() },
    "Stäng översikten",
  );
  const codesTitle = h("h2", { class: "grow" });
  const codes = h(
    "section",
    { class: "box" },
    h("div", { class: "row" }, codesTitle, closeOverview),
    h(
      "p",
      { class: "muted" },
      "Varje spelare skannar sin egen kod med telefonens kamera och får sin chatt med ledarna. " +
        PARENTS,
    ),
    codeTools,
    cards,
  );

  function drawCodes() {
    const { overview } = place();
    codesTitle.textContent = overview ? "Hitta ditt namn och skanna koden" : "QR-koder";
    codeTools.hidden = overview;
    closeOverview.hidden = !overview;
    const q = overview ? "" : fold(codeSearch.trim());
    reconcile(
      cards,
      players()
        .filter((p) => fold(p.name).includes(q))
        .map((p) => ({
          key: p.id,
          sig: `${p.name} ${overview}`,
          make: () =>
            h(
              "div",
              { class: "qrcard" },
              h("strong", {}, p.name),
              qr(F.playerLink(p), "QR-kod för " + p.name),
              // On every card: they are cut apart when printed.
              h("p", { class: "muted" }, "En förälder kan skanna samma kod och följa samtalet."),
              overview ? null : copyButton(F.playerLink(p)),
            ),
        })),
    );
  }

  // --- settings ----------------------------------------------------------------------------------------------

  const sessionName = h("input", { required: true, maxlength: NAME_LENGTH });
  const sessionDay = h("input", { type: "date", required: true });
  const saveSession = async () => {
    const name = sessionName.value.trim();
    const date = sessionDay.value;
    if (name && date && (name !== F.session.name || date !== F.session.date))
      await attempt(() => F.request("PATCH", "", { name, date }));
    drawSettings(true);
  };
  sessionName.addEventListener("change", saveSession);
  sessionDay.addEventListener("change", saveSession);
  const ownName = h("input", {
    maxlength: NAME_LENGTH,
    autocomplete: "name",
    onchange: () => {
      if (ownName.value.trim()) setLeaderName(ownName.value.trim());
      ownName.value = leaderName;
    },
  });
  const rows = h("div", { class: "fields" });
  const newPlayers = h("textarea", { rows: 3 });
  const addButton = h(
    "button",
    {
      type: "button",
      onclick: async () => {
        const names = newPlayers.value
          .split("\n")
          .map((x) => x.trim())
          .filter(Boolean);
        if (!names.length) return newPlayers.focus();
        if (names.some((x) => x.length > NAME_LENGTH))
          return tell("Ett namn är för långt. Skriv en spelare per rad.");
        if (names.length + F.players.size > 100) return tell("Det får vara högst 100 spelare.");
        addButton.disabled = true;
        if (await attempt(() => F.request("POST", "/players", { players: names })))
          newPlayers.value = "";
        addButton.disabled = false;
      },
    },
    "Lägg till",
  );
  const leaderCode = h("details", {}, h("summary", {}, "Visa som QR-kod"));
  leaderCode.addEventListener("toggle", () => {
    if (leaderCode.open && leaderCode.children.length === 1)
      leaderCode.append(
        h("div", { class: "leaderlink" }, qr(F.leaderLink(), "QR-kod till ledarnas länk")),
      );
  });
  // The address that the leaders' link can be sent to again.
  const recoveryText = h("p", {});
  const recoveryField = h("input", {
    type: "email",
    required: true,
    maxlength: 254,
    autocomplete: "email",
  });
  const recoveryButton = h("button", { class: "primary" }, "Skicka länken dit");
  const recoveryGone = h(
    "button",
    {
      type: "button",
      onclick: async () => {
        const question =
          "Ta bort återställningsadressen? Tappar du sedan bort länken går den inte att få tillbaka.";
        if (await ask(question, "Ta bort adressen"))
          await attempt(() => F.request("DELETE", "/recovery"));
      },
    },
    "Ta bort adressen",
  );
  const recovery = h(
    "section",
    { class: "box" },
    h("h2", {}, "Återställning med mejl"),
    recoveryText,
    h(
      "form",
      {
        class: "fields",
        onsubmit: async (e) => {
          e.preventDefault();
          recoveryButton.disabled = true;
          if (await attempt(() => F.request("PUT", "/recovery", { email: recoveryField.value }))) {
            recoveryField.value = "";
            tell("Mejlet är skickat. Kommer det inte fram: titta i skräpposten.");
          }
          recoveryButton.disabled = false;
        },
      },
      h("label", {}, "Din mejladress", recoveryField),
      h("div", { class: "row" }, recoveryButton, recoveryGone),
    ),
  );
  const settings = h(
    "div",
    {},
    h(
      "section",
      { class: "box fields" },
      h("h2", {}, "Passet"),
      h("label", {}, "Passets namn", sessionName),
      h("label", {}, "Datum", sessionDay),
      h("label", {}, "Ditt namn (spelarna ser det vid det du skriver)", ownName),
    ),
    h(
      "section",
      { class: "box" },
      h("h2", {}, "Ledarnas länk"),
      h(
        "p",
        {},
        "Till dig och andra ledare, aldrig till spelarna. Kan se alla samtal och ändra allt. Se till att minst två ledare har den. Spelarnas egna länkar finns under QR-koder.",
      ),
      F.status === "denied" ? null : copyButton(F.leaderLink(), "Kopiera ledarnas länk"),
      leaderCode,
    ),
    recovery,
    h(
      "section",
      { class: "box fields" },
      h("h2", {}, "Spelare"),
      rows,
      h("label", {}, "Lägg till spelare, en per rad", newPlayers),
      addButton,
    ),
    h(
      "section",
      { class: "box" },
      h("h2", {}, "Radera passet"),
      h("p", {}, "Alla samtal raderas för alla, med en gång."),
      h(
        "button",
        {
          type: "button",
          class: "danger",
          onclick: async () => {
            if (
              await ask(
                "Hela passet raderas, med alla samtal. Det går inte att ångra. Har du laddat ner rapporten?",
                "Radera passet",
              )
            )
              await attempt(() => F.request("DELETE", ""));
          },
        },
        "Radera passet nu",
      ),
    ),
  );

  function drawSettings(anyway) {
    // Never write over what someone is writing.
    const set = (el, value) => {
      if (anyway === true || document.activeElement !== el) el.value = value;
    };
    set(sessionName, F.session.name);
    set(sessionDay, F.session.date);
    recovery.hidden = !F.session.mail;
    recoveryGone.hidden = !F.session.recovery;
    recoveryText.textContent = F.session.recovery
      ? `Ledarnas länk kan skickas till ${F.session.recovery}. Du ber om den längst ner på appens startsida. En ny adress ersätter den.`
      : "Tappar du bort ledarnas länk kan du få den igen med mejl. Vi sparar inte adressen så att den går att läsa, bara så att vi känner igen den.";
    set(ownName, leaderName);
    reconcile(
      rows,
      players().map((p) => ({
        key: p.id,
        sig: p.name,
        make: () => {
          const input = h("input", {
            class: "grow",
            value: p.name,
            maxlength: NAME_LENGTH,
            "aria-label": "Namn på " + p.name,
            onchange: async () => {
              const name = input.value.trim();
              if (
                !name ||
                name === p.name ||
                !(await attempt(() => F.request("PATCH", "/players/" + p.id, { name })))
              )
                input.value = p.name;
            },
          });
          return h(
            "div",
            { class: "row" },
            input,
            h(
              "button",
              {
                type: "button",
                "aria-label": "Ta bort " + p.name,
                onclick: async () => {
                  if (
                    await ask(
                      `${p.name} tas bort, med hela samtalet. Det går inte att ångra.`,
                      "Ta bort",
                    )
                  )
                    await attempt(() => F.request("DELETE", "/players/" + p.id));
                },
              },
              "Ta bort",
            ),
          );
        },
      })),
    );
  }

  // --- the report ---------------------------------------------------------------------------------------------

  /** What report.js draws. `player`: only that player, or undefined for all. */
  function reportOf(player) {
    const chosen = players().filter((p) => !player || p.id === player);
    return {
      name: F.session.name,
      date: sessionDate(),
      made: `Rapporten skapades ${dayLong(Date.now())} kl. ${clock(Date.now())}.`,
      overview: !player,
      sections: chosen.map((p) => ({
        player: p.name,
        messages: p.messages.map((m) => ({
          who: m.by === "leader" ? m.name : p.name,
          leader: m.by === "leader",
          day: weekdayYear(m.at),
          time: clock(m.at),
          text: m.text,
        })),
      })),
    };
  }
  function openReport() {
    let stopped = false;
    const body = h("div", { class: "fields" });
    const box = dialog(null, h("h2", { id: "report-title" }, "Rapport"), body);
    box.setAttribute("aria-labelledby", "report-title");
    let url;
    box.addEventListener("close", () => {
      stopped = true;
      // Some phones read the file a while after the tap.
      if (url) setTimeout(() => URL.revokeObjectURL(url), 60_000);
    });
    const close = (text) => h("button", { type: "button", onclick: () => box.close() }, text);

    async function make(player) {
      const text = h("p", { role: "status" }, "Gör rapporten …");
      const bar = h("progress", {
        max: 1,
        value: 0,
        "aria-label": "Så långt har rapporten kommit",
      });
      body.replaceChildren(text, bar, close("Avbryt"));
      try {
        const blob = await globalThis.FeedbackReport.create(reportOf(player), {
          stopped: () => stopped,
          progress: (done, all) => {
            bar.max = all;
            bar.value = done;
            if (done < all) text.textContent = `Gör sida ${done + 1} av ${all} …`;
          },
        });
        if (!blob || stopped) return;
        const only = leader() && player ? " " + F.players.get(player)?.name : "";
        const name = `Feedback ${F.session.name}${only} ${F.session.date}.pdf`.replace(
          /[\\/:*?"<>|]/g,
          "-",
        );
        url = URL.createObjectURL(blob);
        const save = h(
          "a",
          { class: "button primary", href: url, download: name },
          "Spara rapporten",
        );
        const file = new File([blob], name, { type: "application/pdf" });
        const share = navigator.canShare?.({ files: [file] })
          ? h(
              "button",
              {
                type: "button",
                onclick: () => navigator.share({ files: [file], title: name }).catch(() => {}),
              },
              "Dela eller skicka",
            )
          : null;
        text.textContent = `Rapporten är klar (${Math.max(0.1, blob.size / 1e6)
          .toFixed(1)
          .replace(".", ",")} MB).`;
        body.replaceChildren(
          ...[
            text,
            F.outbox.length
              ? h("p", { class: "warn" }, "Det som inte har skickats än är inte med.")
              : null,
            save,
            share,
            close("Stäng"),
          ].filter(Boolean),
        );
        save.focus();
      } catch (e) {
        if (stopped) return;
        body.replaceChildren(
          h(
            "p",
            { role: "alert", class: "warn" },
            "Rapporten blev inte klar. " + (typeof e.status === "number" ? e.message : ""),
          ),
          h("button", { type: "button", onclick: () => make(player) }, "Försök igen"),
          close("Stäng"),
        );
      }
    }

    if (!leader()) return void make(players()[0]?.id);
    const choice = h(
      "select",
      {},
      h("option", { value: "" }, "Alla spelare"),
      players().map((p) => h("option", { value: p.id }, p.name)),
    );
    body.replaceChildren(
      h("label", {}, "Vilka ska vara med?", choice),
      h("p", { class: "muted" }, "Rapporten är en PDF med alla meddelanden."),
      h(
        "button",
        { type: "button", class: "primary", onclick: () => make(choice.value || undefined) },
        "Skapa rapport",
      ),
      close("Avbryt"),
    );
  }

  // --- the page ---------------------------------------------------------------------------------------------------

  function drawHead(view) {
    const p = players()[0];
    const soon = F.session.expires - Date.now() < 2 * 86400_000;
    const tab = (to, text) =>
      h(
        "button",
        {
          type: "button",
          "data-tab": to,
          "aria-current": view === to ? "page" : null,
          onclick: () => go({ view: to }),
        },
        text,
      );
    const focused = $("head").contains(document.activeElement)
      ? document.activeElement.dataset.tab
      : null;
    const report = h("button", { type: "button", "data-tab": "report", onclick: openReport });
    report.textContent = leader() ? "Rapport" : "Ladda ner som PDF";
    $("head").replaceChildren(
      h("h1", {}, leader() ? F.session.name : p.name),
      h("p", {}, (leader() ? "" : F.session.name + " · ") + sessionDate()),
      leader()
        ? h(
            "p",
            { class: soon ? "warn" : "muted" },
            `Allt raderas ${expires()}. Ladda ner rapporten innan dess.`,
          )
        : h(
            "p",
            { class: "muted" },
            `Alla ledare i passet läser det du skriver. Allt raderas ${expires()}.`,
          ),
      h(
        "nav",
        { class: "row", "aria-label": "Passet" },
        leader()
          ? [tab("chats", "Samtal"), tab("codes", "QR-koder"), tab("settings", "Inställningar")]
          : null,
        report,
      ),
    );
    if (focused) $("head").querySelector(`[data-tab="${focused}"]`)?.focus();
  }

  const chats = h("div", { id: "chats" }, listSide, chat);

  function drawStatus() {
    const text =
      F.status === "offline" ? "Ingen anslutning. Det du skriver skickas när den är tillbaka." : "";
    if ($("status").textContent !== text)
      $("status").replaceChildren(...(text ? [h("div", { class: "pad" }, text)] : []));
  }

  function drawEnd() {
    // Nothing of the session stays on the screen or in memory.
    drafts.clear();
    document.body.className = "";
    document.title = "Laganda Feedback";
    $("head").replaceChildren(h("h1", {}, "Feedback"));
    $("status").replaceChildren();
    app.replaceChildren(
      h(
        "section",
        { class: "box" },
        F.status === "gone"
          ? [
              h("h2", {}, "Finns inte längre"),
              h(
                "p",
                {},
                "Samtalen är raderade. Allt raderas efter 10 dagar, eller tidigare om en ledare väljer det.",
              ),
            ]
          : [
              h("h2", {}, "Länken öppnar inget"),
              h("p", {}, "Skanna din QR-kod igen, eller be en ledare om en ny länk."),
            ],
      ),
    );
  }

  function draw() {
    if (F.status === "gone" || F.status === "denied") return drawEnd();
    drawStatus();
    if (!F.session) {
      if (F.status === "offline")
        app.replaceChildren(h("p", { class: "muted" }, "Försöker ansluta …"));
      return;
    }
    const { view, player, overview } = place();
    document.body.classList.toggle("leader", leader());
    document.body.classList.toggle("overview", overview === true);
    document.body.classList.toggle("fill", view === "chats" && (wide.matches || Boolean(player)));
    drawHead(view);
    const current = { chats, codes, settings }[view];
    if (app.firstElementChild !== current || app.children.length !== 1)
      app.replaceChildren(current);
    listSide.hidden = !leader();
    if (view === "chats") {
      drawChat(player);
      if (leader()) drawList();
    } else {
      shown.player = undefined;
      if (view === "codes") drawCodes();
      else drawSettings();
    }
    drawTitle();
  }
  function drawTitle() {
    const n = leader() ? players().reduce((sum, p) => sum + unread(p), 0) : 0;
    document.title = (n ? `(${n}) ` : "") + F.session.name + " · Laganda Feedback";
  }

  F.onchange = (e) => {
    if (e.type === "message" && e.message.by !== F.role) {
      const p = F.players.get(e.player);
      say(`Nytt meddelande från ${e.message.by === "leader" ? e.message.name : p.name}`);
    }
    draw();
  };
  wide.addEventListener("change", () => F.session && draw());
  document.addEventListener("visibilitychange", () => F.session && draw());

  // A phone's keyboard covers the page without making it smaller in some
  // browsers: the chat gets the height that is really seen.
  const view = globalThis.visualViewport;
  const fitHeight = () => {
    // Zoomed in with two fingers the visible part is small for another reason.
    if (view.scale > 1.01) return;
    document.documentElement.style.setProperty("--vh", Math.round(view.height) + "px");
  };
  if (view) {
    view.addEventListener("resize", fitHeight);
    fitHeight();
  }

  draw();
  void F.start();
}
