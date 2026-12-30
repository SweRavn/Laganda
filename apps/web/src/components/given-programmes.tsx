// SPDX-License-Identifier: AGPL-3.0-only
// Programmes that a leader gives a group or one person (P3.38 part B, ADR
// 0100): who wrote one, what leaders have given somebody, and "Anmäl". Nothing
// here says who has not added a programme or done a session of it.
import { GIVEN_REPORT_REASONS, type MyGivenProgrammes, type PersonSummary } from "@laganda/shared";
import { formatDateTime, personLabel } from "@laganda/ui";
import { foldClass, LinkButton, RowLink } from "@laganda/ui/links";

import { ActionForm, buttonClass, inputClass, secondaryButtonClass } from "./action-form.tsx";
import { programmeLabels } from "./programme-labels.ts";

/** "Something else" last. */
const REASONS = [...GIVEN_REPORT_REASONS.filter((r) => r !== "other"), "other"] as const;
const cardClass = "space-y-3 rounded-lg border border-border bg-raised p-4";

/** `person`: whose, when it is not one's own. */
export const givenHref = (id: string, person: string | null) =>
  `/me/training/given/${id}${person ? `?person=${person}` : ""}`;
export const givenListHref = (groupId: string, one: boolean) =>
  `/groups/${groupId}/given-programmes${one ? "?to=one" : ""}`;
/** Where a page asks for new addresses of the pictures in it. */
export const givenMediaFrom = (id: string) => `/api/v1/given-programmes/${id}`;
export const copyMediaFrom = (id: string) => `/api/v1/me/training-programmes/${id}`;

interface Origin {
  author: PersonSummary | null;
  clubName?: string | null;
}

/** What the programmes say in the reader's language. */
export async function givenLabels(timeZone: string) {
  const labels = await programmeLabels();
  const { t, locale } = labels;
  const day = (value: string) => formatDateTime(value, { locale, timeZone, dateStyle: "medium" });
  return {
    ...labels,
    day,
    /** "Skrivet av Ahmed Yilmaz": without a name when the reader may not see it. */
    author: ({ author, clubName }: Origin) =>
      author
        ? t("givenProgrammes.author", { name: personLabel(author) })
        : clubName
          ? t("givenProgrammes.authorClub", { club: clubName })
          : t("givenProgrammes.authorSomebody"),
    /** "Program från Ahmed Yilmaz" */
    from: ({ author, clubName }: Origin) =>
      author
        ? t("givenProgrammes.from", { name: personLabel(author) })
        : clubName
          ? t("givenProgrammes.fromClub", { club: clubName })
          : t("givenProgrammes.fromSomebody"),
    dates: ({ givenAt, changedAt }: { givenAt: string; changedAt?: string | null }) => [
      t("givenProgrammes.givenOn", { date: day(givenAt) }),
      ...(changedAt ? [t("givenProgrammes.changedOn", { date: day(changedAt) })] : []),
    ],
  };
}

/** Who wrote it and when, and that it is not health care: above every such programme. */
export async function Written({
  programme,
  timeZone,
}: {
  programme: Origin & { givenAt: string; changedAt?: string | null };
  timeZone: string;
}) {
  const { t, author, dates } = await givenLabels(timeZone);
  return (
    <div className="space-y-1 text-sm">
      <p data-testid="given-author">{[author(programme), ...dates(programme)].join(" · ")}</p>
      <p className="font-medium" data-testid="given-not-care">
        {t("givenProgrammes.notCare")}
      </p>
    </div>
  );
}

/** What leaders have given somebody: new, or what they answered "Inte nu" to. */
export async function MyGiven({
  given,
  state,
  person,
  name,
  timeZone,
  next,
}: {
  given: MyGivenProgrammes;
  state: "new" | "put_aside";
  /** In the addresses, when it is a child's. */
  person: string | null;
  /** The child's, when they are not one's own. */
  name: string;
  timeZone: string;
  /** Where "Inte nu" leads. */
  next: string;
}) {
  const later = state === "put_aside";
  const items = given.items.filter((g) => (g.state === "put_aside") === later);
  if (items.length === 0) return null;
  const { t, from, day } = await givenLabels(timeZone);
  const title = `given-${state}`;
  return (
    <section className="space-y-3" aria-labelledby={title} data-testid={title}>
      <div>
        <h2 id={title} className="text-xl font-semibold">
          {t(later ? "givenProgrammes.mine.laterTitle" : "givenProgrammes.mine.newTitle")}
        </h2>
        {later && name ? null : (
          <p className="text-sm text-muted">
            {later
              ? t("givenProgrammes.mine.laterText")
              : name
                ? t("givenProgrammes.mine.freeWard", { name })
                : t("givenProgrammes.mine.free")}
          </p>
        )}
      </div>
      <ul className="space-y-3">
        {items.map((g) => (
          <li key={g.id} className={cardClass} data-testid="given-to-me">
            <div className="break-words">
              <RowLink href={givenHref(g.id, person)}>{g.title}</RowLink>
              <span className="block text-sm text-muted">
                {[
                  from(g),
                  g.toOne
                    ? name
                      ? t("givenProgrammes.mine.toName", { name })
                      : t("givenProgrammes.mine.toYou")
                    : t("givenProgrammes.toGroup", { group: g.groupName }),
                  t("trainingProgrammes.sessionCount", { count: g.sessions }),
                  day(g.changedAt ?? g.givenAt),
                ].join(" · ")}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <LinkButton
                href={givenHref(g.id, person)}
                aria-label={`${t("givenProgrammes.open")}: ${g.title}`}
                data-testid="given-open"
              >
                {t("givenProgrammes.open")}
              </LinkButton>
              {g.canAnswer && !later ? (
                <NotNow
                  {...{ next }}
                  programmeId={g.id}
                  personId={given.personId}
                  label={t("givenProgrammes.mine.notNow")}
                />
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function NotNow({
  programmeId,
  personId,
  next,
  label,
}: {
  programmeId: string;
  personId: string;
  next: string;
  label: string;
}) {
  return (
    <ActionForm action="given-programme-not-now">
      <input type="hidden" name="programmeId" value={programmeId} />
      <input type="hidden" name="personId" value={personId} />
      <input type="hidden" name="next" value={next} />
      <button
        type="submit"
        data-now=""
        className={secondaryButtonClass}
        data-testid="given-not-now"
      >
        {label}
      </button>
    </ActionForm>
  );
}

/** "Anmäl": the leader's own, or a copy whose leader's is gone. `next`: it may be hidden here now. */
export async function ReportProgramme({
  about,
  next,
}: {
  about: { programmeId: string } | { copyId: string };
  next: string;
}) {
  const { t } = await programmeLabels();
  const [[name, value]] = Object.entries(about) as [[string, string]];
  return (
    <details>
      <summary className={foldClass} data-testid="given-report-open">
        {t("givenProgrammes.report.open")}
      </summary>
      <ActionForm action="given-programme-report" className="mt-3 max-w-prose space-y-3">
        <input type="hidden" name={name} value={value} />
        <input type="hidden" name="next" value={next} />
        <p className="text-sm">{t("givenProgrammes.report.about")}</p>
        <p className="text-sm">{t("givenProgrammes.report.again")}</p>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t("givenProgrammes.report.title")}</legend>
          {REASONS.map((reason) => (
            <label key={reason} className="flex items-start gap-3">
              <input
                type="radio"
                name="reason"
                value={reason}
                required
                className="mt-1 size-5 shrink-0"
              />
              <span>{t(`givenProgrammes.report.reasons.${reason}`)}</span>
            </label>
          ))}
        </fieldset>
        <label className="block space-y-1 text-sm">
          <span>{t("givenProgrammes.report.note")}</span>
          <textarea name="note" rows={2} maxLength={1000} className={inputClass} />
        </label>
        <button type="submit" className={buttonClass} data-testid="given-report">
          {t("givenProgrammes.report.send")}
        </button>
      </ActionForm>
    </details>
  );
}
