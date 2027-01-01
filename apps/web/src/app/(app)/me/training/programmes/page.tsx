// SPDX-License-Identifier: AGPL-3.0-only
// One's own training programmes, or a child's (P3.38 part A, ADR 0100). A
// guardian of somebody from 13 sees that there is one, and nothing about it.
import { formatDateTime, personLabel } from "@laganda/ui";
import { BackLink, Choices, LinkButton, LinkRows, RowLink } from "@laganda/ui/links";

import { FormError, Notice } from "../../../../../components/form-error.tsx";
import {
  friendProgrammeLabels,
  OffersFromFriends,
} from "../../../../../components/friend-programmes.tsx";
import { givenLabels, MyGiven } from "../../../../../components/given-programmes.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import {
  programmeLabels,
  PROGRAMMES,
  programmesHref,
} from "../../../../../components/programme-labels.ts";
import { resolveTimeZone } from "../../../../../server/context.ts";
import {
  getFriendProgrammeOffers,
  getGivenMedia,
  getMe,
  getMyGivenProgrammes,
  getTrainingProgrammes,
} from "../../../../../server/data.ts";
import { keepsTraining } from "../../../../../server/training-person.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await programmeLabels()).t("trainingProgrammes.title") };
}

export default async function ProgrammesPage({ searchParams }: Props) {
  const [query, timeZone, me] = await Promise.all([searchParams, resolveTimeZone(), getMe()]);
  const [{ t, locale, author }, { from }] = await Promise.all([
    givenLabels(timeZone),
    friendProgrammeLabels(timeZone),
  ]);
  const { person, people, home } = await keepsTraining(query.person);
  const other = person.self ? null : person.person.id;
  const [{ items, canManage, underReview }, given, others, offers] = await Promise.all([
    getTrainingProgrammes(other),
    getMyGivenProgrammes(other),
    // A leader's pictures that others have; below 13 there are none.
    person.self && person.canConsent ? getGivenMedia(null) : null,
    // Friends are for those from 13 (P3.38 part C).
    me.trainingFriends === true && person.audience !== "guardians"
      ? getFriendProgrammeOffers(other)
      : null,
  ]);
  const leaders = {
    given,
    timeZone,
    person: other,
    name: other ? personLabel(person.person) : "",
    next: programmesHref(other),
  };
  const { name, next } = leaders;
  const limited = person.audience === "guardians_limited";
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-1">
        <BackLink href={home}>{t("myTraining.title")}</BackLink>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <PageHeading helpTopic="my-training.programmes">
            {t("trainingProgrammes.title")}
          </PageHeading>
          {canManage ? (
            <LinkButton
              look="primary"
              href={`${PROGRAMMES}/new${other ? `?person=${other}` : ""}`}
              data-testid="programme-new"
            >
              {t("trainingProgrammes.new")}
            </LinkButton>
          ) : null}
        </div>
        <p className="max-w-prose text-sm text-muted" data-testid="programmes-intro">
          {[
            ...(limited && !person.self
              ? []
              : [
                  t(
                    person.audience === "guardians"
                      ? "trainingProgrammes.introGuardians"
                      : "trainingProgrammes.intro",
                  ),
                ]),
            ...(limited ? [t("trainingProgrammes.introLimited")] : []),
          ].join(" ")}
        </p>
      </div>
      {query.deleted ? <Notice>{t("trainingProgrammes.web.deleted")}</Notice> : null}
      {query.answered ? (
        <Notice>
          {t(
            query.answered === "friend"
              ? "friendProgrammes.offers.putAside"
              : "givenProgrammes.mine.putAside",
          )}
        </Notice>
      ) : null}
      {query.told ? (
        <Notice>
          {t(
            query.told === "friend"
              ? "friendProgrammes.report.sent"
              : "givenProgrammes.report.sent",
          )}
        </Notice>
      ) : null}
      <FormError code={query.error} />
      {people.length > 1 ? (
        <Choices aria-label={t("myTraining.people")} data-testid="training-people">
          {people.map((p) => (
            <a
              key={p.person.id}
              href={programmesHref(p.self ? null : p.person.id)}
              aria-current={p === person ? "page" : undefined}
            >
              {personLabel(p.person)}
            </a>
          ))}
        </Choices>
      ) : null}
      {underReview > 0 ? (
        <p className="text-sm" data-testid="programmes-under-review">
          {t("givenProgrammes.mine.underReview", { count: underReview })}
        </p>
      ) : null}
      <MyGiven {...leaders} state="new" />
      {offers ? <OffersFromFriends {...{ offers, name, timeZone, next }} state="new" /> : null}
      {items.length === 0 ? (
        <p className="text-muted" data-testid="programmes-empty">
          {t("trainingProgrammes.empty")}
        </p>
      ) : (
        <ul className="space-y-3" data-testid="programmes">
          {items.map((p) => (
            <li key={p.id} className="break-words">
              {p.canOpen ? (
                <RowLink href={`${PROGRAMMES}/${p.id}`}>
                  {p.title ?? t("trainingProgrammes.own")}
                </RowLink>
              ) : (
                <span className="font-medium">{t("trainingProgrammes.own")}</span>
              )}
              {p.canOpen ? (
                <span className="block text-sm text-muted">
                  {[
                    ...(p.given ? [author(p.given)] : []),
                    ...(p.fromFriend ? [from(p.fromFriend)] : []),
                    t("trainingProgrammes.sessionCount", { count: p.sessions ?? 0 }),
                    // The guardian of somebody from 13 is told neither when nor that it was not.
                    ...(limited && other
                      ? []
                      : [
                          p.lastDoneAt
                            ? t("trainingProgrammes.lastDone", {
                                date: formatDateTime(p.lastDoneAt, {
                                  locale,
                                  timeZone,
                                  dateStyle: "medium",
                                }),
                              })
                            : t("trainingProgrammes.notDone"),
                        ]),
                  ].join(" · ")}
                  {p.given?.newer || p.fromFriend?.newer ? (
                    <span className="block font-medium text-text" data-testid="programme-newer">
                      {t("givenProgrammes.newer.title")}
                    </span>
                  ) : null}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <MyGiven {...leaders} state="put_aside" />
      {offers ? (
        <OffersFromFriends {...{ offers, name, timeZone, next }} state="put_aside" />
      ) : null}
      {others && others.items.length > 0 ? (
        <LinkRows
          items={[
            {
              key: "given-media",
              href: "/me/training/given-media",
              label: t("givenProgrammes.media.title"),
              hint: t("givenProgrammes.media.hint"),
              testId: "given-media-link",
            },
          ]}
        />
      ) : null}
    </div>
  );
}
