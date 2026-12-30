// SPDX-License-Identifier: AGPL-3.0-only
// The "?" (P3.14): a short text on the spot and a link to the help page's
// section. The browser's own popover does all of it (opening, Escape,
// closing by a tap beside it, focus), so it costs no JavaScript and works
// without any. A browser without popovers shows the text and the link
// where they stand. Position: globals.css, ".ca-help".
//
// Below the text the problems that are common here (P3.45), at most three;
// nothing at all where a topic has none.
//
// Beside a heading through PageHeading; for a field or a notice, put it
// after the label, never inside it (a tap on a label chooses the field).
import { HELP_TOPICS, helpAddress, type HelpTopic, PROBLEMS, solutionPlace } from "@laganda/help";
import { secondaryButtonClass, TextLink } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";

import { solutionsAtTopic } from "../server/solutions.ts";

export async function HelpButton({
  topic,
  about,
}: {
  topic: HelpTopic;
  /** What it explains, for a field (a translated text); without it: the page. */
  about?: string;
}) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  const { page, section } = HELP_TOPICS[topic];
  const problems = solutionsAtTopic(locale, topic);
  const id = `help-${topic.replace(".", "-")}`;
  const name = about ? t("help.button.about", { about }) : t("help.button.page");
  return (
    <span className="ca-help print:hidden" data-testid="help">
      <button
        type="button"
        popoverTarget={id}
        aria-label={name}
        className="ca-help-button -my-1.5 inline-flex h-11 w-11 shrink-0 items-center justify-center"
        data-testid="help-button"
        data-help-topic={topic}
      >
        <span
          aria-hidden="true"
          className="flex h-6 w-6 items-center justify-center rounded-full border border-muted text-sm font-semibold text-muted"
        >
          ?
        </span>
      </button>
      <span
        id={id}
        popover="auto"
        role="dialog"
        aria-label={name}
        className="ca-help-text border-border bg-raised text-base font-normal text-fg"
        data-testid="help-text"
      >
        <span className="block">{t(`helpTopics.${topic}`)}</span>
        <span className="mt-3 flex items-center justify-between gap-4">
          <TextLink
            href={helpAddress(locale, page, section)}
            className="inline-flex min-h-11 items-center"
            data-testid="help-more"
          >
            {t("help.more")}
          </TextLink>
          <button
            type="button"
            popoverTarget={id}
            popoverTargetAction="hide"
            className={secondaryButtonClass}
            data-testid="help-close"
          >
            {t("help.close")}
          </button>
        </span>
        {problems.length > 0 ? (
          <span className="mt-3 block border-t border-border pt-3" data-testid="help-problems">
            <span id={`${id}-problems`} className="block font-semibold">
              {t("help.problems.here")}
            </span>
            {/* Spans: the "?" may stand inside a paragraph or a heading. */}
            <span role="list" aria-labelledby={`${id}-problems`} className="block">
              {problems.map((problem) => (
                <span key={problem.id} role="listitem" className="block">
                  <TextLink
                    href={helpAddress(locale, solutionPlace(problem.id))}
                    className="inline-flex min-h-11 items-center"
                    data-testid="help-problem"
                  >
                    {problem.title}
                  </TextLink>
                </span>
              ))}
            </span>
            <TextLink
              href={helpAddress(locale, PROBLEMS)}
              className="inline-flex min-h-11 items-center text-sm"
              data-testid="help-all-problems"
            >
              {t("help.problems.all")}
            </TextLink>
          </span>
        ) : null}
      </span>
    </span>
  );
}
