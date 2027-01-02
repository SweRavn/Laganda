// SPDX-License-Identifier: AGPL-3.0-only
// The texts of the last error page (app/global-error.tsx), which has no
// server to ask for them. The same as in the catalogues
// (global-error-texts.test.ts).
import type { Locale } from "@laganda/i18n";

export const GLOBAL_ERROR_TEXTS: Record<
  Locale,
  { title: string; text: string; reference: string; retry: string }
> = {
  sv: {
    title: "Något gick fel",
    text: "Försök igen om en stund. Om det fortsätter, berätta referensen nedan för oss.",
    reference: "Referens: {id}",
    retry: "Försök igen",
  },
  nb: {
    title: "Noe gikk galt",
    text: "Prøv igjen om litt. Hvis det fortsetter, oppgi referansen nedenfor.",
    reference: "Referanse: {id}",
    retry: "Prøv igjen",
  },
  en: {
    title: "Something went wrong",
    text: "Try again in a moment. If it keeps happening, tell us the reference below.",
    reference: "Reference: {id}",
    retry: "Try again",
  },
};
