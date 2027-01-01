// SPDX-License-Identifier: AGPL-3.0-only
// "Ge till en vän" (P3.38 part C): a programme one has written oneself, to the
// friends one ticks. What they get and what stays behind is said before it is
// given; below, to whom it is given already. Whether anybody has added it is
// not known here, and the page says so.
import { FRIEND_PROGRAMMES_A_DAY, uuidv7 } from "@laganda/shared";
import { BackLink, LinkButton } from "@laganda/ui/links";
import { redirect } from "next/navigation";

import { ActionForm, buttonClass } from "../../../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../../../components/form-error.tsx";
import {
  friendProgrammeLabels,
  GivenNotice,
  GivenToFriends,
} from "../../../../../../../components/friend-programmes.tsx";
import { PageHeading } from "../../../../../../../components/page-heading.tsx";
import { programmeLabels, PROGRAMMES } from "../../../../../../../components/programme-labels.ts";
import {
  BeforeFriends,
  ConsentAgain,
  FRIENDS,
} from "../../../../../../../components/training-friends.tsx";
import { resolveTimeZone } from "../../../../../../../server/context.ts";
import { getGivenToFriends, getTrainingProgramme } from "../../../../../../../server/data.ts";
import { friendsPage } from "../../../../../../../server/training-friends-page.ts";

type Props = {
  params: Promise<{ programmeId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** The newest one has given, to find those of this programme in. */
const LOOKED_AT = 100;

export async function generateMetadata() {
  return { title: (await programmeLabels()).t("friendProgrammes.give.title") };
}

export default async function GiveProgrammePage({ params, searchParams }: Props) {
  const [{ programmeId }, query, timeZone] = await Promise.all([
    params,
    searchParams,
    resolveTimeZone(),
  ]);
  const [{ t, day }, { person, home, friends }, programme] = await Promise.all([
    friendProgrammeLabels(timeZone),
    friendsPage(undefined),
    getTrainingProgramme(programmeId),
  ]);
  const back = `${PROGRAMMES}/${programme.id}`;
  const own =
    programme.personId === person.person.id &&
    programme.canManage &&
    !programme.given &&
    !programme.fromFriend;
  if (!own) redirect(back);
  const { sharing, guardiansRead } = friends;
  const given = sharing ? await getGivenToFriends(null, LOOKED_AT, null) : null;
  const ofThis = given?.items.filter((g) => g.programmeId === programme.id) ?? [];
  const outdated = sharing ? await ConsentAgain({ sharing }) : null;
  const here = `${back}/give`;
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-2">
        <BackLink href={back}>{programme.content.title}</BackLink>
        <PageHeading helpTopic="my-training.friend-give">
          {t("friendProgrammes.give.title")}
        </PageHeading>
      </div>
      {query.saved ? (
        <Notice>
          {t(`trainingFriends.consent.${query.saved === "again" ? "agreed" : "given"}`)}
        </Notice>
      ) : null}
      <GivenNotice added={query.added} updated={query.updated} />
      {query.removed ? <Notice>{t("friendProgrammes.given.takenBack")}</Notice> : null}
      {query.error === "friend_needed" ? null : <FormError code={query.error} />}
      <BeforeFriends friends={friends} person={person} home={home} />
      {outdated}
      {!sharing || outdated ? null : friends.friends.length === 0 ? (
        <div className="space-y-3" data-testid="give-no-friends">
          <p>{t("friendProgrammes.give.noFriends")}</p>
          <LinkButton href={FRIENDS}>{t("friendProgrammes.give.toFriends")}</LinkButton>
        </div>
      ) : (
        <ActionForm action="friend-programme-give" className="max-w-prose space-y-4">
          <input type="hidden" name="programmeId" value={programme.id} />
          <input type="hidden" name="clientId" value={uuidv7()} />
          {guardiansRead ? (
            <p className="font-medium" data-testid="give-guardians">
              {t("friendProgrammes.give.guardians")}
            </p>
          ) : null}
          <ul className="list-disc space-y-1 pl-5 text-sm" data-testid="give-about">
            {(["copy", guardiansRead ? "mediaStays" : "media", "doneStays", "keeps"] as const).map(
              (key) => (
                <li key={key}>{t(`friendProgrammes.give.${key}`)}</li>
              ),
            )}
            <li>{t("friendProgrammes.give.notTold")}</li>
          </ul>
          <fieldset className="space-y-1">
            <legend className="font-medium">{t("friendProgrammes.give.whom")}</legend>
            <p className="text-sm text-muted">
              {t("friendProgrammes.give.limit", { count: FRIEND_PROGRAMMES_A_DAY })}
            </p>
            {friends.friends.map((f) => {
              const got = ofThis.find((g) => g.person.personId === f.personId);
              return (
                <label
                  key={f.personId}
                  className="flex items-start gap-3 py-2"
                  data-testid="give-friend"
                >
                  <input
                    type="checkbox"
                    name="friend"
                    value={f.personId}
                    className="mt-1 size-5 shrink-0"
                  />
                  <span className="min-w-0 break-words">
                    {f.name}
                    {got ? (
                      <span className="block text-sm text-muted">
                        {t("friendProgrammes.give.had", {
                          date: day(got.changedAt ?? got.givenAt),
                        })}
                      </span>
                    ) : null}
                  </span>
                </label>
              );
            })}
          </fieldset>
          {query.error === "friend_needed" ? (
            <p role="alert" className="text-sm text-protected" data-testid="give-nobody">
              {t("friendProgrammes.give.nobody")}
            </p>
          ) : null}
          <button type="submit" className={buttonClass} data-testid="friend-programme-give">
            {t("friendProgrammes.give.button")}
          </button>
        </ActionForm>
      )}
      {ofThis.length > 0 ? (
        <section className="space-y-3" aria-labelledby="give-given">
          <h2 id="give-given" className="text-xl font-semibold">
            {t("friendProgrammes.given.titleThis")}
          </h2>
          {ofThis.some((g) => g.newer) ? (
            <p className="text-sm text-muted">{t("friendProgrammes.given.newestText")}</p>
          ) : null}
          <GivenToFriends items={ofThis} canChange timeZone={timeZone} next={here} />
        </section>
      ) : null}
      {given && given.items.length > 0 ? (
        <LinkButton href={`${FRIENDS}/programmes`} data-testid="give-all">
          {t("friendProgrammes.given.all")}
        </LinkButton>
      ) : null}
    </div>
  );
}
