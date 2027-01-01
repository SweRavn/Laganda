// SPDX-License-Identifier: AGPL-3.0-only
// Programmes between friends (P3.38 part C): what friends have given and is
// not added, and what one has given them. A guardian of somebody aged 13–17
// (`?person=`) reads both. What is added is among one's programmes.
import { isUuid } from "@laganda/shared";
import { personLabel } from "@laganda/ui";
import { BackLink, LinkButton } from "@laganda/ui/links";

import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import {
  GivenNotice,
  GivenToFriends,
  OffersFromFriends,
} from "../../../../../../components/friend-programmes.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { programmeLabels, programmesHref } from "../../../../../../components/programme-labels.ts";
import {
  BeforeFriends,
  friendsHref,
  FriendsOf,
  FriendsTabs,
} from "../../../../../../components/training-friends.tsx";
import { resolveTimeZone } from "../../../../../../server/context.ts";
import { getFriendProgrammeOffers, getGivenToFriends } from "../../../../../../server/data.ts";
import { friendsPage } from "../../../../../../server/training-friends-page.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** At a time: each has a form of its own, and the page has a budget. */
const SHOWN = 10;

export async function generateMetadata() {
  return { title: (await programmeLabels()).t("friendProgrammes.title") };
}

export default async function FriendProgrammesPage({ searchParams }: Props) {
  const [query, { t }, timeZone] = await Promise.all([
    searchParams,
    programmeLabels(),
    resolveTimeZone(),
  ]);
  const { person, people, home, other, friends } = await friendsPage(query.person);
  const cursor = typeof query.cursor === "string" && isUuid(query.cursor) ? query.cursor : null;
  const [offers, given] = friends.sharing
    ? await Promise.all([getFriendProgrammeOffers(other), getGivenToFriends(other, SHOWN, cursor)])
    : [null, null];
  const name = personLabel(person.person);
  const here = friendsHref(other, "/programmes");
  const parts = { name: other ? name : "", timeZone, next: here };
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-2">
        <BackLink href={home}>{t("myTraining.title")}</BackLink>
        <PageHeading helpTopic="my-training.friend-programmes">
          {t("friendProgrammes.title")}
        </PageHeading>
        <p className="max-w-prose text-sm text-muted" data-testid="friend-programmes-intro">
          {other ? t("friendProgrammes.introWard", { name }) : t("friendProgrammes.intro")}
        </p>
      </div>
      {query.saved ? <Notice>{t("trainingFriends.consent.given")}</Notice> : null}
      {query.answered ? <Notice>{t("friendProgrammes.offers.putAside")}</Notice> : null}
      {query.told ? <Notice>{t("friendProgrammes.report.sent")}</Notice> : null}
      {query.removed ? <Notice>{t("friendProgrammes.given.takenBack")}</Notice> : null}
      <GivenNotice updated={query.updated} />
      <FormError code={query.error} />
      <FriendsOf people={people} person={person} path="/programmes" />
      {friends.sharing ? <FriendsTabs other={other} open="programmes" /> : null}
      <BeforeFriends friends={friends} person={person} home={home} />
      {offers && given ? (
        <>
          {offers.items.length === 0 && given.items.length === 0 ? (
            <p className="text-muted" data-testid="friend-programmes-none">
              {t("friendProgrammes.nothing")}
            </p>
          ) : null}
          <OffersFromFriends {...parts} offers={offers} state="new" />
          <OffersFromFriends {...parts} offers={offers} state="put_aside" />
          {given.items.length > 0 ? (
            <section className="space-y-3" aria-labelledby="friends-given">
              <h2 id="friends-given" className="text-xl font-semibold">
                {other
                  ? t("friendProgrammes.given.titleWard", { name })
                  : t("friendProgrammes.given.title")}
              </h2>
              {given.items.some((g) => g.newer) ? (
                <p className="text-sm text-muted">{t("friendProgrammes.given.newestText")}</p>
              ) : null}
              <GivenToFriends
                items={given.items}
                canChange={given.canChange}
                titled
                timeZone={timeZone}
                next={here}
              />
              {given.nextCursor ? (
                <LinkButton href={friendsHref(other, "/programmes", { cursor: given.nextCursor })}>
                  {t("givenProgrammes.more")}
                </LinkButton>
              ) : null}
            </section>
          ) : null}
          {other ? null : (
            <LinkButton href={programmesHref(null)} data-testid="friend-programmes-mine">
              {t("friendProgrammes.mine")}
            </LinkButton>
          )}
        </>
      ) : null}
    </div>
  );
}
