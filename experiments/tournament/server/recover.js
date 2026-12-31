// SPDX-License-Identifier: AGPL-3.0-only
// "Tappat bort en länk?" at the bottom of every start page (recover.html).
document.getElementById("recover").addEventListener("submit", async (e) => {
  e.preventDefault();
  const button = e.target.querySelector("button");
  const said = document.getElementById("recover-said");
  said.textContent = "";
  button.disabled = true;
  const res = await fetch("/api/recover", {
    method: "POST",
    body: JSON.stringify({ email: document.getElementById("recover-email").value }),
  }).catch(() => null);
  button.disabled = false;
  said.textContent = res?.ok
    ? "Finns adressen hos oss kommer länkarna snart i ett mejl. Titta också i skräpposten."
    : ({
        400: "Adressen ser inte rätt ut.",
        429: "För många försök. Vänta en timme.",
      }[res?.status] ?? "Det gick inte. Försök igen om en stund.");
});
