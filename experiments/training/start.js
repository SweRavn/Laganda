// SPDX-License-Identifier: AGPL-3.0-only
// The training app's start page: a new bank, and those opened in this browser.
import { banks, forgetLink } from "./store.js";
import { ask, dayLong, h, worksOffline } from "./view.js";

const $ = (id) => document.getElementById(id);
const address = (id, role, key) =>
  `/traning/${encodeURIComponent(id)}#${role === "parent" ? "p" : "u"}=${key}`;

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("error").textContent = "";
  $("create").disabled = true;
  try {
    const res = await fetch("/api/traning", {
      method: "POST",
      body: JSON.stringify({ name: $("name").value }),
    }).catch(() => {
      throw new Error("Ingen anslutning. Försök igen.");
    });
    if (!res.ok)
      throw new Error(
        {
          400: "Skriv ett namn.",
          429: "För många nya övningsbanker just nu, försök om en stund.",
          507: "Servern är full just nu.",
        }[res.status] ?? "Servern svarade " + res.status,
      );
    const { id, key } = await res.json();
    location.href = address(id, "parent", key);
  } catch (err) {
    $("error").textContent = err.message;
  } finally {
    $("create").disabled = false;
  }
});

const SOON = 60 * 86400_000;
function showMine() {
  const mine = banks();
  $("mine").replaceChildren(
    ...mine.map((x) =>
      h(
        "li",
        { class: "withbutton" },
        h(
          "a",
          { href: address(x.id, x.role, x.key) },
          h("strong", null, x.name),
          h("span", { class: "muted" }, x.role === "parent" ? "Föräldralänk" : "Personlig länk"),
          x.expires - Date.now() < SOON &&
            h("span", { class: "warn" }, `Raderas ${dayLong(x.expires)} om ingen öppnar den`),
        ),
        h(
          "button",
          {
            type: "button",
            "aria-label": `Ta bort ${x.name} från listan`,
            onclick: async () => {
              const question = `Ta bort ${x.name} från listan? Övningsbanken finns kvar, men du behöver länken för att öppna den igen.`;
              if (!(await ask(question, "Ta bort från listan"))) return;
              forgetLink(x);
              showMine();
            },
          },
          "Ta bort",
        ),
      ),
    ),
  );
  $("mine-box").hidden = !mine.length;
}
showMine();
worksOffline();
// Back from a bank: the page may be shown again as it was left.
addEventListener("pageshow", (e) => e.persisted && showMine());
