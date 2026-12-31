// SPDX-License-Identifier: AGPL-3.0-only
// The training app's start page: a new bank, and those opened in this browser.
import { banks, forgetLink } from "./store.js";
import { ask, dayLong, h, tell, worksOffline } from "./view.js";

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
    const email = $("email")?.value.trim();
    if (email) {
      const sent = await fetch(`/api/traning/${id}/recovery`, {
        method: "PUT",
        headers: { authorization: "Parent " + key },
        body: JSON.stringify({ email }),
      }).catch(() => null);
      // The bank is there all the same, and asks for the address again.
      if (!sent?.ok)
        await tell(
          "Övningsbanken är skapad, men mejlet gick inte att skicka. Spara länken på nästa sida, och skriv in adressen igen där.",
        );
    }
    location.href = address(id, "parent", key);
  } catch (err) {
    $("error").textContent = err.message;
  } finally {
    $("create").disabled = false;
  }
});

$("recover")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const button = e.target.querySelector("button");
  const said = $("recover-said");
  said.textContent = "";
  button.disabled = true;
  const res = await fetch("/api/traning/recover", {
    method: "POST",
    body: JSON.stringify({ email: $("recover-email").value }),
  }).catch(() => null);
  button.disabled = false;
  said.textContent = res?.ok
    ? "Finns adressen hos oss kommer länkarna snart i ett mejl. Titta också i skräpposten."
    : res?.status === 429
      ? "För många försök. Vänta en timme."
      : res?.status === 400
        ? "Adressen ser inte rätt ut."
        : "Det gick inte. Försök igen om en stund.";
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
          h(
            "span",
            { class: "muted" },
            x.role === "parent" ? "Förälderns länk" : "Länken för den som tränar",
          ),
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
// Opened again after an update (sw.js).
if (location.search) history.replaceState(null, "", location.pathname);
worksOffline();
// Back from a bank: the page may be shown again as it was left.
addEventListener("pageshow", (e) => e.persisted && showMine());
