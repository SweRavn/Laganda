// SPDX-License-Identifier: AGPL-3.0-only
// One programme between friends (P3.38 part C). Whoever got it reads all of
// it before "Lägg till" and "Inte nu", also a newer version of one they have;
// whoever gave it reads what they gave, and is told nothing of what became of
// it. A guardian of either reads, and reports what the child got. The notices
// lead here.
import { FRIEND_PROGRAMME_DAYS, type FriendProgramme } from "@laganda/shared";
import { personLabel } from "@laganda/ui";
import { BackLink, LinkButton } from "@laganda/ui/links";
import { notFound } from "next/navigation";

import { ActionForm, buttonClass } from "../../../../../../../components/action-form.tsx";
import { FormError } from "../../../../../../../components/form-error.tsx";
import {
  friendProgrammeLabels,
  friendProgrammeMediaFrom,
  NotNow,
  ReportFriendProgramme,
  TakeBack,
} from "../../../../../../../components/friend-programmes.tsx";
import { Markdown } from "../../../../../../../components/markdown.tsx";
import { PageHeading } from "../../../../../../../components/page-heading.tsx";
import { programmeLabels, PROGRAMMES } from "../../../../../../../components/programme-labels.ts";
import { friendsHref } from "../../../../../../../components/training-friends.tsx";
import { ProgrammeSessions } from "../../../../../../../components/training-programmes.tsx";
import { resolveTimeZone } from "../../../../../../../server/context.ts";
import { getFriendProgramme, getMe } from "../../../../../../../server/data.ts";
import { friendsPage } from "../../../../../../../server/training-friends-page.ts";

type Props = {
  params: Promise<{ friendProgrammeId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await programmeLabels()).t("friendProgrammes.title") };
}

export default async function FriendProgrammePage({ params, searchParams }: Props) {
  const [{ friendProgrammeId }, query, timeZone, me] = await Promise.all([
    params,
    searchParams,
    resolveTimeZone(),
    getMe(),
  ]);
  if (me.trainingFriends !== true) notFound();
  const programme = await getFriendProgramme(friendProgrammeId);
  const { id, content, given, friend } = programme;
  const [{ t, day, from }, { person, other, friends }] = await Promise.all([
    friendProgrammeLabels(timeZone),
    friendsPage(programme.personId),
  ]);
  const name = other ? personLabel(person.person) : "";
  const list = friendsHref(other, "/programmes");
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-2">
        <BackLink href={list}>{t("friendProgrammes.title")}</BackLink>
        <PageHeading
          helpTopic="my-training.friend-programmes"
          className="break-words text-2xl font-semibold"
        >
          {programme.title}
        </PageHeading>
        <p className="text-sm text-muted" data-testid="friend-programme-facts">
          {[
            given
              ? other
                ? t("friendProgrammes.given.ward", { name, friend: friend.name })
                : t("friendProgrammes.given.you", { name: friend.name })
              : from({ person: friend }),
            ...(other && !given ? [t("friendProgrammes.given.to", { name })] : []),
            t("trainingProgrammes.sessionCount", { count: programme.sessions }),
            t("givenProgrammes.givenOn", { date: day(programme.givenAt) }),
          ].join(" · ")}
        </p>
        {given ? null : (
          <p className="text-sm font-medium" data-testid="friend-programme-not-care">
            {t("givenProgrammes.notCare")}
          </p>
        )}
      </div>
      <FormError code={query.error} />
      {given ? (
        <p className="max-w-prose text-sm" data-testid="friend-programme-given">
          {content
            ? t(other ? "friendProgrammes.given.copyIsWard" : "friendProgrammes.given.copyIs")
            : t("friendProgrammes.given.textGone", { days: FRIEND_PROGRAMME_DAYS })}
        </p>
      ) : (
        <Offered programme={programme} name={name} />
      )}
      {content?.text ? (
        <div className="max-w-prose" data-testid="programme-text">
          <Markdown source={content.text} />
        </div>
      ) : null}
      {content ? (
        <ProgrammeSessions
          programme={{ id, content, media: programme.media }}
          timeZone={timeZone}
          person={other}
          mediaFrom={friendProgrammeMediaFrom(id)}
        />
      ) : null}
      {programme.canAnswer ? <Answer programme={programme} next={list} /> : null}
      {programme.canChange ? <TakeBack id={id} name={friend.name} next={list} /> : null}
      {programme.canReport ? (
        <ReportFriendProgramme id={id} young={friends.guardiansRead} next={list} />
      ) : null}
    </div>
  );
}

/** Above it: whether it is added, and that nobody else learns what is chosen. */
async function Offered({ programme, name }: { programme: FriendProgramme; name: string }) {
  const { t } = await programmeLabels();
  const { state, newer, programmeId, friend } = programme;
  const isAdded = state === "added";
  return (
    <>
      {isAdded ? (
        <div className="space-y-2" data-testid="friend-programme-added">
          <p>{newer ? t("givenProgrammes.newer.this") : t("givenProgrammes.mine.alreadyAdded")}</p>
          {programmeId ? (
            <LinkButton href={`${PROGRAMMES}/${programmeId}`} data-testid="friend-programme-copy">
              {t(name ? "givenProgrammes.mine.openCopyWard" : "givenProgrammes.mine.openCopy")}
            </LinkButton>
          ) : null}
        </div>
      ) : null}
      {!isAdded || newer ? (
        <p className="max-w-prose text-sm" data-testid="friend-programme-free">
          {[
            ...(isAdded
              ? [t(name ? "givenProgrammes.newer.textWard" : "givenProgrammes.newer.text")]
              : []),
            name
              ? t("friendProgrammes.offers.freeWard", { name, friend: friend.name })
              : t("friendProgrammes.offers.free", { friend: friend.name }),
          ].join(" ")}
        </p>
      ) : null}
    </>
  );
}

/** Below it, once it has been read. */
async function Answer({ programme, next }: { programme: FriendProgramme; next: string }) {
  const { id, revision, state, newer } = programme;
  const isAdded = state === "added";
  if (isAdded && !newer) return null;
  const { t } = await programmeLabels();
  return (
    <div className="space-y-3">
      <ActionForm action="friend-programme-add" className="max-w-prose space-y-3">
        <input type="hidden" name="friendProgrammeId" value={id} />
        <input type="hidden" name="revision" value={revision} />
        {isAdded ? <input type="hidden" name="newer" value="1" /> : null}
        {isAdded ? <p className="text-sm">{t("givenProgrammes.newer.useText")}</p> : null}
        <button type="submit" className={buttonClass} data-testid="friend-programme-add">
          {t(isAdded ? "givenProgrammes.newer.use" : "givenProgrammes.mine.add")}
        </button>
      </ActionForm>
      {state === "new" ? (
        <NotNow id={id} next={next} label={t("givenProgrammes.mine.notNow")} />
      ) : null}
    </div>
  );
}
