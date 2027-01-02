// SPDX-License-Identifier: AGPL-3.0-only
// The texts of our own pages in Zitadel's login UI (patch.mjs copies them in).
// Here and not among the messages in locales/: these are for when the messages
// may be out of reach. ${PRODUCT_NAME} becomes the product's name.

/** Caddy leads from here to the web app, which starts the login again (infra/docker/caddy). */
export const START_AGAIN = "/ui/v2/login/again";

export const TEXTS = {
  sv: {
    stuck: "Kommer du inte vidare?",
    again: "Börja om inloggningen",
    title: "Inloggningen kom av sig",
    text: "Den kan ha avslutats eller fått vänta för länge, eller så svarar något hos oss inte just nu. Ett konto du har skapat finns kvar. Börja om, så kommer du vidare till ${PRODUCT_NAME}.",
    retry: "Försök igen",
  },
  nb: {
    stuck: "Kommer du ikke videre?",
    again: "Start innloggingen på nytt",
    title: "Innloggingen stoppet opp",
    text: "Den kan ha blitt avsluttet eller måttet vente for lenge, eller så svarer noe hos oss ikke akkurat nå. En konto du har opprettet, finnes fortsatt. Start på nytt, så kommer du videre til ${PRODUCT_NAME}.",
    retry: "Prøv igjen",
  },
  en: {
    stuck: "Not getting any further?",
    again: "Start the login again",
    title: "The login was interrupted",
    text: "It may have ended or had to wait for too long, or something on our side is not answering right now. An account you have created is still there. Start again to go on to ${PRODUCT_NAME}.",
    retry: "Try again",
  },
} as const;

/** Our three languages; English for the others the login UI has. */
export const textsFor = (language: string) => {
  const asked = language.toLowerCase();
  if (asked.startsWith("sv")) return TEXTS.sv;
  return /^(nb|nn|no)\b/.test(asked) ? TEXTS.nb : TEXTS.en;
};
