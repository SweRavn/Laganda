// SPDX-License-Identifier: AGPL-3.0-only
// Training programmes between friends (P3.38 part C, ADR 0100): what friends
// have given, what one has given them, and "Anmäl". Whoever gave one is told
// neither here nor anywhere else what became of it, and nothing says why a
// copy has no name.
import { enumKey } from "@laganda/i18n";
import {
  CHAT_REPORT_REASONS,
  type FriendProgrammeOffers,
  type FriendProgrammeOrigin,
  type GivenToFriend,
} from "@laganda/shared";
import { formatDateTime } from "@laganda/ui";
import { foldClass, LinkButton, RowLink } from "@laganda/ui/links";

import { ActionForm, buttonClass, inputClass, secondaryButtonClass } from "./action-form.tsx";
import { Notice } from "./form-error.tsx";
import { programmeLabels } from "./programme-labels.ts";
import { FRIENDS } from "./training-friends.tsx";
import { cardClass } from "./workout-sharing.tsx";

/** One of them, for the two and their guardians alike: the API knows whose it is. */
export const friendProgrammeHref = (id: string) => `${FRIENDS}/programmes/${id}`;
export const friendProgrammeMediaFrom = (id: string) => `/api/v1/friend-programmes/${id}`;

/** What they say in the reader's language. */
export async function friendProgrammeLabels(timeZone: string) {
  const labels = await programmeLabels();
  const { t, locale } = labels;
  const day = (value: string) => formatDateTime(value, { locale, timeZone, dateStyle: "medium" });
  return {
    ...labels,
    day,
    /** "Program från Liam Yilmaz", or from a friend, when the name is no longer given. */
    from: ({ person }: Pick<FriendProgrammeOrigin, "person">) =>
      person ? t("friendProgrammes.from", { name: person.name }) : t("friendProgrammes.fromFriend"),
  };
}

/** What friends have given somebody: new, or what they answered "Inte nu" to. */
export async function OffersFromFriends({
  offers,
  state,
  name,
  timeZone,
  next,
}: {
  offers: FriendProgrammeOffers;
  state: "new" | "put_aside";
  /** The child's, when they are not one's own. */
  name: string;
  timeZone: string;
  /** Where "Inte nu" leads. */
  next: string;
}) {
  const later = state === "put_aside";
  const items = offers.items.filter((o) => (o.state === "put_aside") === later);
  if (items.length === 0) return null;
  const { t, from, day } = await friendProgrammeLabels(timeZone);
  const title = `from-friends-${state}`;
  return (
    <section className="space-y-3" aria-labelledby={title} data-testid={title}>
      <div>
        <h2 id={title} className="text-xl font-semibold">
          {t(later ? "friendProgrammes.offers.laterTitle" : "friendProgrammes.offers.title")}
        </h2>
        {later && name ? null : (
          <p className="text-sm text-muted">
            {later
              ? t("friendProgrammes.offers.laterText")
              : name
                ? t("friendProgrammes.offers.textWard", { name })
                : t("friendProgrammes.offers.text")}
          </p>
        )}
      </div>
      <ul className="space-y-3">
        {items.map((o) => (
          <li key={o.id} className={cardClass} data-testid="from-friend">
            <div className="break-words">
              <RowLink href={friendProgrammeHref(o.id)}>{o.title}</RowLink>
              <span className="block text-sm text-muted">
                {[
                  from(o),
                  t("trainingProgrammes.sessionCount", { count: o.sessions }),
                  day(o.givenAt),
                ].join(" · ")}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <LinkButton
                href={friendProgrammeHref(o.id)}
                aria-label={`${t("givenProgrammes.open")}: ${o.title}`}
                data-testid="from-friend-open"
              >
                {t("givenProgrammes.open")}
              </LinkButton>
              {offers.canAnswer && !later ? (
                <NotNow id={o.id} next={next} label={t("givenProgrammes.mine.notNow")} />
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function NotNow({ id, next, label }: { id: string; next: string; label: string }) {
  return (
    <ActionForm action="friend-programme-not-now">
      <input type="hidden" name="friendProgrammeId" value={id} />
      <input type="hidden" name="next" value={next} />
      <button
        type="submit"
        data-now=""
        className={secondaryButtonClass}
        data-testid="friend-programme-not-now"
      >
        {label}
      </button>
    </ActionForm>
  );
}

/** After "Ge programmet" (`added`) or the newest version (`updated`): what stayed behind too. */
export async function GivenNotice({
  added,
  updated,
}: {
  added?: string | string[] | undefined;
  updated?: string | string[] | undefined;
}) {
  if (!added && !updated) return null;
  const { t } = await programmeLabels();
  return (
    <Notice>
      {[
        t(added ? "friendProgrammes.give.given" : "friendProgrammes.given.newestDone"),
        ...((added ?? updated) === "left" ? [t("friendProgrammes.give.leftOut")] : []),
      ].join(" ")}
    </Notice>
  );
}

/** To whom one has given what, each to renew and take back. Never what they did with it. */
export async function GivenToFriends({
  items,
  canChange,
  titled = false,
  timeZone,
  next,
}: {
  items: readonly GivenToFriend[];
  /** One's own; a guardian reads. */
  canChange: boolean;
  /** All of one's own: each says which programme. Else they are all of the same. */
  titled?: boolean;
  timeZone: string;
  /** Where "Ta tillbaka" leads. */
  next: string;
}) {
  const { t, day } = await friendProgrammeLabels(timeZone);
  return (
    <ul className="space-y-3" data-testid="given-to-friends">
      {items.map((g) => (
        <li key={g.id} className={cardClass} data-testid="given-to-friend">
          <div className="break-words">
            <RowLink href={friendProgrammeHref(g.id)}>{titled ? g.title : g.person.name}</RowLink>
            <span className="block text-sm text-muted">
              {[
                ...(titled ? [t("friendProgrammes.given.to", { name: g.person.name })] : []),
                t("givenProgrammes.givenOn", { date: day(g.givenAt) }),
                ...(g.changedAt
                  ? [t("friendProgrammes.given.newestOn", { date: day(g.changedAt) })]
                  : []),
              ].join(" · ")}
            </span>
          </div>
          {canChange && g.newer ? (
            <ActionForm action="friend-programme-newest" className="space-y-2">
              <input type="hidden" name="friendProgrammeId" value={g.id} />
              <p className="text-sm">{t("friendProgrammes.given.changed")}</p>
              <button
                type="submit"
                data-now=""
                aria-label={t("friendProgrammes.given.newestTo", { name: g.person.name })}
                className={secondaryButtonClass}
                data-testid="friend-programme-newest"
              >
                {t("friendProgrammes.given.newest")}
              </button>
            </ActionForm>
          ) : null}
          {canChange ? <TakeBack id={g.id} name={g.person.name} next={next} /> : null}
        </li>
      ))}
    </ul>
  );
}

/** What happens to it stands before the button, and not whether anything has. */
export async function TakeBack({ id, name, next }: { id: string; name: string; next: string }) {
  const { t } = await programmeLabels();
  return (
    <details>
      <summary className={foldClass} data-testid="friend-programme-take-back-open">
        {t("friendProgrammes.given.takeBack")}
      </summary>
      <ActionForm action="friend-programme-take-back" className="mt-3 max-w-prose space-y-3">
        <input type="hidden" name="friendProgrammeId" value={id} />
        <input type="hidden" name="next" value={next} />
        <p className="text-sm">{t("friendProgrammes.given.takeBackText", { name })}</p>
        <button
          type="submit"
          className={secondaryButtonClass}
          data-testid="friend-programme-take-back"
        >
          {t("friendProgrammes.given.takeBackConfirm", { name })}
        </button>
      </ActionForm>
    </details>
  );
}

/** "Anmäl", as for a friend's comment. `next`: the programme is hidden here afterwards. */
export async function ReportFriendProgramme({
  id,
  copy = false,
  young,
  next,
}: {
  id: string;
  /** What stands above is the copy, which may be older than what is offered. */
  copy?: boolean;
  /** The two are under 18: the report goes to their club. */
  young: boolean;
  next: string;
}) {
  const { t } = await programmeLabels();
  return (
    <details>
      <summary className={foldClass} data-testid="friend-programme-report-open">
        {t("givenProgrammes.report.open")}
      </summary>
      <ActionForm action="friend-programme-report" className="mt-3 max-w-prose space-y-3">
        <input type="hidden" name="friendProgrammeId" value={id} />
        {copy ? <input type="hidden" name="copy" value="1" /> : null}
        <input type="hidden" name="next" value={next} />
        <p className="text-sm">{t(`friendProgrammes.report.${young ? "club" : "operators"}`)}</p>
        <p className="text-sm">{t("friendProgrammes.report.hidden")}</p>
        <p className="text-sm">{t("friendProgrammes.report.again")}</p>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t("givenProgrammes.report.title")}</legend>
          {CHAT_REPORT_REASONS.map((reason) => (
            <label key={reason} className="flex items-start gap-3">
              <input
                type="radio"
                name="reason"
                value={reason}
                required
                className="mt-1 size-5 shrink-0"
              />
              <span>{t(enumKey("chat.reportReasons", reason))}</span>
            </label>
          ))}
        </fieldset>
        <label className="block space-y-1 text-sm">
          <span>{t("givenProgrammes.report.note")}</span>
          <textarea name="note" rows={2} maxLength={1000} className={inputClass} />
        </label>
        <button type="submit" className={buttonClass} data-testid="friend-programme-report">
          {t("givenProgrammes.report.send")}
        </button>
      </ActionForm>
    </details>
  );
}
