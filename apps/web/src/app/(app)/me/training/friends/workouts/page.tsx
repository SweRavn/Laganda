// SPDX-License-Identifier: AGPL-3.0-only
// What one's friends show, newest first (P3.25 part E), or one friend's
// (`?friend=`). That somebody is not here is not said, and nothing is summed,
// ordered by result or compared.
import { isUuid } from "@laganda/shared";
import { personLabel } from "@laganda/ui";
import { BackLink, LinkButton, RowLink } from "@laganda/ui/links";

import { PageHeading } from "../../../../../../components/page-heading.tsx";
import {
  BeforeFriends,
  friendsHref,
  FriendsOf,
  FriendsTabs,
} from "../../../../../../components/training-friends.tsx";
import { sharingLabels } from "../../../../../../components/workout-sharing.tsx";
import { getFriendWorkouts } from "../../../../../../server/data.ts";
import { friendsPage } from "../../../../../../server/training-friends-page.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await sharingLabels()).t("trainingFriends.feed.title") };
}

export default async function FriendWorkoutsPage({ searchParams }: Props) {
  const [query, { t, formName, rowFacts, day }] = await Promise.all([
    searchParams,
    sharingLabels(),
  ]);
  const { person, people, home, other, friends } = await friendsPage(query.person);
  const friendId = typeof query.friend === "string" && isUuid(query.friend) ? query.friend : null;
  const friend = friends.friends.find((f) => f.personId === friendId);
  const cursor = typeof query.cursor === "string" ? query.cursor : null;
  const feed = friends.sharing ? await getFriendWorkouts(other, friendId, cursor) : null;
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-2">
        <BackLink href={home}>{t("myTraining.title")}</BackLink>
        <PageHeading helpTopic="my-training.friend-workouts">
          {t("trainingFriends.feed.title")}
        </PageHeading>
        <p className="text-sm text-muted">
          {other
            ? t("trainingFriends.feed.introWard", { name: personLabel(person.person) })
            : t("trainingFriends.feed.intro")}
        </p>
      </div>
      <FriendsOf people={people} person={person} path="/workouts" />
      {feed ? <FriendsTabs other={other} open="workouts" /> : null}
      <BeforeFriends friends={friends} person={person} home={home} />
      {feed && friend ? (
        <div className="space-y-2">
          <p>{t("trainingFriends.feed.only", { name: friend.name })}</p>
          <LinkButton href={friendsHref(other, "/workouts")} data-testid="friend-feed-everyone">
            {t("trainingFriends.feed.everyone")}
          </LinkButton>
        </div>
      ) : null}
      {feed?.items.length === 0 ? (
        <p className="text-muted" data-testid="friend-feed-empty">
          {t("trainingFriends.feed.none")}
        </p>
      ) : null}
      {feed && feed.items.length > 0 ? (
        <ul data-testid="friend-feed">
          {feed.items.map((w) => (
            <li key={w.id} className="py-1" data-testid="friend-feed-workout">
              <RowLink href={friendsHref(other, `/workouts/${w.id}`)}>
                {`${w.person.name} · ${formName(w.form)}`}
              </RowLink>
              <span className="block text-sm text-muted">
                {[day(w.day), ...rowFacts(w)].join(" · ")}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {feed?.nextCursor ? (
        <LinkButton
          href={friendsHref(other, "/workouts", {
            ...(friendId ? { friend: friendId } : {}),
            cursor: feed.nextCursor,
          })}
          data-testid="friend-feed-more"
        >
          {t("workoutSharing.leader.more")}
        </LinkButton>
      ) : null}
    </div>
  );
}
