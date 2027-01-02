// SPDX-License-Identifier: AGPL-3.0-only
// "Min träning" (P3.25 part A, ADR 0082): a week or a month of one's own
// workouts and the clubs' sessions beside them, mine or my child's. The first
// time: what it is, what is kept and the consent. The clubs' sessions are
// counted on their own, so that nothing counts twice.
import {
  isUuid,
  localDate,
  type MyTraining,
  TRAINING_CONSENT_TEXT_VERSION,
  type TrainingPerson,
  zonedTime,
} from "@laganda/shared";
import { dayBefore, trainingPeriod } from "@laganda/shared/training-forms";
import { formatDateTime, personLabel } from "@laganda/ui";
import { Choices, foldClass, LinkButton, LinkRows, RowLink } from "@laganda/ui/links";

import {
  ActionForm,
  buttonClass,
  secondaryButtonClass,
} from "../../../../components/action-form.tsx";
import { exercisesHref } from "../../../../components/exercises.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { givenHref, MyGiven } from "../../../../components/given-programmes.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { programmesHref } from "../../../../components/programme-labels.ts";
import { DEVELOPMENT } from "../../../../components/training-development.tsx";
import { friendsHref } from "../../../../components/training-friends.tsx";
import { trainingLabels } from "../../../../components/training-labels.ts";
import { MyTips } from "../../../../components/training-tips.tsx";
import { sharingHref } from "../../../../components/workout-sharing.tsx";
import { resolveTimeZone } from "../../../../server/context.ts";
import {
  getMe,
  getMyGivenProgrammes,
  getMyTraining,
  getMyTrainingTips,
} from "../../../../server/data.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await trainingLabels()).t("myTraining.title") };
}

export default async function MyTrainingPage({ searchParams }: Props) {
  const [query, labels, timeZone, me] = await Promise.all([
    searchParams,
    trainingLabels(),
    resolveTimeZone(),
    getMe(),
  ]);
  const { t } = labels;
  const unit = query.unit === "month" ? "month" : "week";
  const today = localDate(new Date(), timeZone);
  const day =
    typeof query.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(query.day) ? query.day : today;
  const asked = typeof query.person === "string" && isUuid(query.person) ? query.person : null;
  const period = trainingPeriod(unit, day);
  const at = (date: string) => zonedTime(date, "00:00", timeZone)!.toISOString();
  const training = await getMyTraining(at(period.from), at(period.to), asked);
  const person = training.people.find((p) => p.person.id === training.personId);
  if (!person) return null;
  /** A leader's programme one came from, to say yes first. */
  const waiting = typeof query.given === "string" && isUuid(query.given) ? query.given : null;
  const link = (changes: { unit?: string; day?: string | null; person?: string }) => {
    const next = new URLSearchParams();
    const who = changes.person ?? person.person.id;
    if (who !== training.people.find((p) => p.self)?.person.id) next.set("person", who);
    if ((changes.unit ?? unit) === "month") next.set("unit", "month");
    const when = changes.day === undefined ? (query.day ? day : null) : changes.day;
    if (when) next.set("day", when);
    const qs = next.toString();
    return `/me/training${qs ? `?${qs}` : ""}`;
  };
  return (
    <div className="space-y-6">
      <div>
        <PageHeading helpTopic="my-training.mine">{t("myTraining.title")}</PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("myTraining.intro")}</p>
      </div>
      {query.consented ? <Notice>{t("myTraining.consent.given")}</Notice> : null}
      {query.stopped ? <Notice>{t("myTraining.stop.done")}</Notice> : null}
      {query.saved ? <Notice>{t("myTraining.form.saved")}</Notice> : null}
      {query.deleted ? <Notice>{t("myTraining.deleted")}</Notice> : null}
      {query.done ? <Notice>{t("workoutSharing.myTips.dismissed")}</Notice> : null}
      {query.answered ? <Notice>{t("givenProgrammes.mine.putAside")}</Notice> : null}
      {query.told ? <Notice>{t("givenProgrammes.report.sent")}</Notice> : null}
      <FormError code={query.error} />
      {training.people.length > 1 ? (
        <Choices aria-label={t("myTraining.people")} data-testid="training-people">
          {training.people.map((p) => (
            <a
              key={p.person.id}
              href={link({ person: p.person.id })}
              aria-current={p === person ? "page" : undefined}
            >
              {personLabel(p.person)}
            </a>
          ))}
        </Choices>
      ) : null}
      {person.consentedAt ? (
        <>
          {/* What was just put aside is shown where it lies; else it is among the programmes. */}
          <Given person={person} timeZone={timeZone} later={Boolean(query.answered)} />
          <Tips person={person} />
          <Overview
            {...{ training, person, labels, timeZone, unit, period, link, today }}
            atNow={today >= period.from && today < period.to}
            friends={me.trainingFriends === true}
          />
        </>
      ) : (
        <>
          {waiting ? null : <Given person={person} timeZone={timeZone} later />}
          <Consent
            person={person}
            next={waiting ? givenHref(waiting, person.self ? null : person.person.id) : null}
          />
        </>
      )}
    </div>
  );
}

/** What leaders have given (P3.38 part B); `later`: also what was put aside. */
async function Given({
  person,
  timeZone,
  later,
}: {
  person: TrainingPerson;
  timeZone: string;
  later: boolean;
}) {
  const other = person.self ? null : person.person.id;
  const given = await getMyGivenProgrammes(other);
  const shown = {
    given,
    timeZone,
    person: other,
    name: other ? personLabel(person.person) : "",
    next: `/me/training${other ? `?person=${other}` : ""}`,
  };
  return (
    <>
      <MyGiven {...shown} state="new" />
      {later ? <MyGiven {...shown} state="put_aside" /> : null}
    </>
  );
}

async function Tips({ person }: { person: TrainingPerson }) {
  const { items } = await getMyTrainingTips(person.self ? null : person.person.id);
  return (
    <MyTips
      tips={items}
      personId={person.person.id}
      person={person.self ? null : person.person.id}
      name={person.self ? "" : personLabel(person.person)}
      canStart={person.canManage}
    />
  );
}

/** The first time: what it is, what is kept, who sees it, and one button. */
async function Consent({ person, next }: { person: TrainingPerson; next: string | null }) {
  const { t } = await trainingLabels();
  const name = personLabel(person.person);
  const who = person.self
    ? t(person.audience === "self" ? "myTraining.consent.who" : "myTraining.consent.whoChild")
    : t("myTraining.consent.whoWard", { name });
  return (
    <section
      className="max-w-prose space-y-3 rounded-lg border border-border bg-raised p-4"
      data-testid="training-consent"
    >
      <p>{t("myTraining.consent.what")}</p>
      <p>{t("myTraining.consent.stored")}</p>
      <p>{who}</p>
      {person.birthDateMissing ? (
        <>
          <p className="font-medium" data-testid="training-birth-date">
            {t("myTraining.consent.birthDate")}
          </p>
          <LinkButton href="/me/profile">{t("userMenu.profile")}</LinkButton>
        </>
      ) : person.canConsent ? (
        <ActionForm action="training-consent" className="space-y-3">
          <input type="hidden" name="personId" value={person.person.id} />
          {next ? <input type="hidden" name="next" value={next} /> : null}
          <input type="hidden" name="textVersion" value={TRAINING_CONSENT_TEXT_VERSION} />
          <p className="rounded-md border border-border bg-bg p-3 text-sm">
            {t(`consentTexts.my_training.v${TRAINING_CONSENT_TEXT_VERSION}`)}
          </p>
          <button type="submit" className={buttonClass} data-testid="training-consent-give">
            {t(person.self ? "myTraining.consent.give" : "myTraining.consent.giveWard")}
          </button>
          <p className="text-sm text-muted">{t("myTraining.consent.back")}</p>
        </ActionForm>
      ) : (
        <p className="font-medium" data-testid="training-consent-other">
          {person.self
            ? t("myTraining.consent.guardianDecides")
            : t("myTraining.consent.personDecides", { name })}
        </p>
      )}
    </section>
  );
}

function Overview({
  training,
  person,
  labels,
  timeZone,
  unit,
  period,
  link,
  today,
  atNow,
  friends,
}: {
  training: MyTraining;
  person: TrainingPerson;
  labels: Awaited<ReturnType<typeof trainingLabels>>;
  timeZone: string;
  unit: "week" | "month";
  period: { from: string; to: string };
  link: (changes: { unit?: string; day?: string | null; person?: string }) => string;
  today: string;
  atNow: boolean;
  friends: boolean;
}) {
  const { t, locale, formName, facts, rowFacts, hours } = labels;
  const date = (day: string, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(
      new Date(`${day}T00:00:00Z`),
    );
  const title =
    unit === "month"
      ? date(period.from, { month: "long", year: "numeric" })
      : t("myTraining.weekTitle", {
          from: date(period.from, { dateStyle: "medium" }),
          to: date(dayBefore(period.to), { dateStyle: "medium" }),
        });
  const clock = (value: string) => formatDateTime(value, { locale, timeZone, timeStyle: "short" });
  const suffix = person.self ? "" : `&person=${person.person.id}`;
  const results = new Set(training.workouts.map((w) => w.activityId));
  const rows = [
    ...training.workouts.map((w) => ({
      at: w.startedAt,
      day: localDate(new Date(w.startedAt), w.timeZone),
      node: (
        <li key={w.id} data-testid="training-workout">
          <RowLink href={`/me/training/${w.id}`}>{w.title ?? formName(w.form)}</RowLink>
          <span className="block text-sm text-muted">
            {[
              formatDateTime(w.startedAt, { locale, timeZone: w.timeZone, timeStyle: "short" }),
              ...(w.title ? [formName(w.form)] : []),
              ...rowFacts(w),
            ].join(" · ")}
          </span>
        </li>
      ),
    })),
    ...training.sessions.map((s) => ({
      at: s.startsAt,
      day: localDate(new Date(s.startsAt), timeZone),
      node: (
        <li
          key={s.activityId}
          className="flex flex-col items-start gap-1 sm:flex-row sm:items-center sm:gap-3"
          data-testid="training-session"
        >
          <span className="min-w-0 flex-1">
            <RowLink href={`/activities/${s.activityId}`}>{s.title}</RowLink>
            <span className="block text-sm text-muted">
              {[
                ...(s.allDay ? [] : [`${clock(s.startsAt)}–${clock(s.endsAt)}`]),
                s.clubName,
                ...(s.place ? [s.place] : []),
                s.state === "attended"
                  ? t("myTraining.state.attended")
                  : s.state === "said_yes"
                    ? t("myTraining.state.said_yes")
                    : t("myTraining.state.coming"),
              ].join(" · ")}
            </span>
          </span>
          {person.canManage && s.state !== "coming" && !results.has(s.activityId) ? (
            <LinkButton
              look="quiet"
              href={`/me/training/new?day=${localDate(new Date(s.startsAt), timeZone)}&activity=${s.activityId}${suffix}`}
              data-testid="training-add-result"
            >
              {t("myTraining.addResult")}
            </LinkButton>
          ) : null}
        </li>
      ),
    })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const days = [...new Set(rows.map((r) => r.day))].sort().reverse();
  const { forms, sessions } = training.sums;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Choices aria-label={t("myTraining.period")} data-testid="training-unit">
          {(["week", "month"] as const).map((u) => (
            <a key={u} href={link({ unit: u })} aria-current={u === unit ? "page" : undefined}>
              {t(`myTraining.${u}`)}
            </a>
          ))}
        </Choices>
        {person.canManage ? (
          <LinkButton
            look="primary"
            href={`/me/training/new?day=${atNow ? today : period.from}${suffix}`}
            data-testid="training-add"
          >
            {t("myTraining.add")}
          </LinkButton>
        ) : null}
      </div>
      <section className="space-y-4" aria-labelledby="training-period">
        <h2
          id="training-period"
          className="text-xl font-semibold first-letter:uppercase"
          data-testid="training-title"
        >
          {title}
        </h2>
        {forms.length > 0 || sessions.count > 0 ? (
          <dl
            aria-label={t("myTraining.sums.title")}
            className="grid grid-cols-2 gap-3 lg:grid-cols-4"
            data-testid="training-sums"
          >
            {forms.map((f) => (
              <div key={f.form} className="rounded-lg border border-border bg-raised p-3">
                <dt className="text-sm text-muted">{formName(f.form)}</dt>
                <dd>
                  <span className="font-semibold">
                    {f.distanceM > 0
                      ? facts({ form: f.form, distanceM: f.distanceM, durationS: null })[0]!.value
                      : f.durationS > 0
                        ? hours(f.durationS)
                        : t("myTraining.sums.workouts", { count: f.count })}
                  </span>
                  <span className="block text-sm text-muted">
                    {[
                      ...(f.distanceM > 0 || f.durationS > 0
                        ? [t("myTraining.sums.workouts", { count: f.count })]
                        : []),
                      ...(f.distanceM > 0 && f.durationS > 0 ? [hours(f.durationS)] : []),
                    ].join(" · ")}
                  </span>
                </dd>
              </div>
            ))}
            {sessions.count > 0 ? (
              <div
                className="rounded-lg border border-border bg-raised p-3"
                data-testid="training-sum-sessions"
              >
                <dt className="text-sm text-muted">{t("myTraining.sums.sessions")}</dt>
                <dd>
                  <span className="font-semibold">
                    {t("myTraining.sums.sessionCount", { count: sessions.count })}
                  </span>
                  {sessions.durationS > 0 ? (
                    <span className="block text-sm text-muted">{hours(sessions.durationS)}</span>
                  ) : null}
                </dd>
              </div>
            ) : null}
          </dl>
        ) : null}
        {days.length === 0 ? (
          <p className="text-muted" data-testid="training-empty">
            {t(person.canManage ? "myTraining.empty" : "myTraining.emptyWard")}
          </p>
        ) : null}
        {days.map((d) => (
          <section key={d} className="space-y-1">
            <h3 className="font-semibold first-letter:uppercase">
              {date(d, { dateStyle: "full" })}
            </h3>
            <ul>{rows.filter((r) => r.day === d).map((r) => r.node)}</ul>
          </section>
        ))}
        {training.more ? <p className="text-sm text-muted">{t("myTraining.more")}</p> : null}
      </section>
      <nav className="flex justify-between gap-2 text-sm" aria-label={t("myTraining.browse")}>
        <LinkButton href={link({ day: dayBefore(period.from) })} data-testid="training-earlier">
          {t("myTraining.earlier")}
        </LinkButton>
        {atNow ? null : <LinkButton href={link({ day: null })}>{t("myTraining.now")}</LinkButton>}
        <LinkButton href={link({ day: period.to })} data-testid="training-later">
          {t("myTraining.later")}
        </LinkButton>
      </nav>
      <LinkRows
        items={[
          {
            key: "programmes",
            href: programmesHref(person.self ? null : person.person.id),
            label: t("trainingProgrammes.title"),
            hint: t("trainingProgrammes.web.hint"),
            testId: "training-programmes",
          },
          {
            key: "exercises",
            href: exercisesHref(person.self ? null : person.person.id),
            label: t("myTraining.exercises.mine"),
            testId: "training-exercises",
          },
          {
            key: "sharing",
            href: sharingHref(person.self ? null : person.person.id),
            label: t("workoutSharing.title"),
            hint: t("workoutSharing.hint"),
            testId: "training-sharing",
          },
          // Once it is on; while it is off it is a row among the settings below (P3.38 part D).
          ...(training.development?.on
            ? [
                {
                  key: "development",
                  href: DEVELOPMENT,
                  label: t("trainingDevelopment.title"),
                  testId: "training-development",
                },
              ]
            : []),
          // From 13 years, where the server has it (P3.25 part E).
          ...(friends && person.audience !== "guardians"
            ? [
                {
                  key: "friends",
                  href: friendsHref(person.self ? null : person.person.id),
                  label: t("trainingFriends.title"),
                  hint: t(person.self ? "trainingFriends.hint" : "trainingFriends.hintWard"),
                  testId: "training-friends",
                },
              ]
            : []),
        ]}
      />
      {training.development?.on === false ? (
        <section className="space-y-2" aria-labelledby="training-settings">
          <h2 id="training-settings" className="text-xl font-semibold">
            {t("myTraining.settings")}
          </h2>
          <LinkRows
            items={[
              {
                key: "development",
                href: DEVELOPMENT,
                label: t("trainingDevelopment.title"),
                testId: "training-development",
              },
            ]}
          />
        </section>
      ) : null}
      {person.canConsent ? (
        <details className="max-w-prose">
          <summary className={foldClass} data-testid="training-stop-open">
            {t("myTraining.stop.title")}
          </summary>
          <div className="mt-3 space-y-3">
            <p className="text-sm">{t("myTraining.stop.body")}</p>
            <LinkButton href="/me/privacy#exports-title">
              {t("myTraining.stop.download")}
            </LinkButton>
            <ActionForm action="training-stop">
              <input type="hidden" name="personId" value={person.person.id} />
              <button
                type="submit"
                className={secondaryButtonClass}
                data-testid="training-stop-confirm"
              >
                {t("myTraining.stop.confirm")}
              </button>
            </ActionForm>
          </div>
        </details>
      ) : null}
    </>
  );
}
