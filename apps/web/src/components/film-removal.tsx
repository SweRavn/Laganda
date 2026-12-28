// SPDX-License-Identifier: AGPL-3.0-only
// Asking for a film to be taken away without an account (P4.1): on the page
// behind the sign, and on the other club's link, where the match is known.
// Server-rendered, no script.
import { getTranslations } from "next-intl/server";

import { buttonClass, inputClass } from "./action-form.tsx";

const FAILURES = ["many", "invalid", "failed"] as const;
const isFailure = (value: unknown): value is (typeof FAILURES)[number] =>
  (FAILURES as readonly unknown[]).includes(value);

export async function FilmRemoval({
  action,
  match,
  query,
}: {
  action: string;
  /** The link names the match: nobody has to write which. */
  match: boolean;
  query: Record<string, string | string[] | undefined>;
}) {
  const [t, own] = await Promise.all([
    getTranslations("film.info.remove"),
    getTranslations("film.answer.remove"),
  ]);
  const { reference, answer } = query;
  const sent = typeof reference === "string" && /^[0-9A-F]{8}$/.test(reference) ? reference : null;
  return (
    <section
      aria-labelledby="remove"
      className="space-y-3 rounded-lg border border-border bg-raised p-4"
    >
      <h2 id="remove" className="text-lg font-semibold">
        {t("title")}
      </h2>
      {sent ? (
        <p role="status" className="rounded-md bg-accent-soft px-3 py-2" data-testid="film-sent">
          {t("sent", { reference: sent })}
        </p>
      ) : (
        <>
          <p>{match ? own("text") : t("text")}</p>
          {isFailure(answer) ? (
            <p role="alert" className="rounded-md bg-protected-soft px-3 py-2">
              {match && answer === "invalid" ? own("invalid") : t(answer)}
            </p>
          ) : null}
          <form method="post" action={action} className="space-y-4" data-testid="film-removal-form">
            <label className="block space-y-1">
              <span className="block font-medium">{match ? own("about") : t("about")}</span>
              {match ? null : <span className="block text-sm text-muted">{t("aboutHint")}</span>}
              <textarea
                name="about"
                rows={4}
                required={!match}
                maxLength={1000}
                className={inputClass}
              />
            </label>
            <label className="block space-y-1">
              <span className="block font-medium">{t("contact")}</span>
              <span className="block text-sm text-muted">{t("contactHint")}</span>
              <input name="contact" required maxLength={200} className={inputClass} />
            </label>
            <button type="submit" className={buttonClass} data-testid="film-removal-send">
              {t("send")}
            </button>
          </form>
        </>
      )}
    </section>
  );
}
