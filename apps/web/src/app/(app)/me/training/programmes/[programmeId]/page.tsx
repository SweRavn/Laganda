// SPDX-License-Identifier: AGPL-3.0-only
// One training programme (P3.38 part A): its sessions by week and day, what to
// do in each, when it was done last, and a button that starts it.
import { programmeMediaIds } from "@laganda/shared";
import { formatDateTime, personLabel } from "@laganda/ui";
import { BackLink, foldClass, LinkButton } from "@laganda/ui/links";

import { ActionForm, secondaryButtonClass } from "../../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import {
  friendProgrammeHref,
  friendProgrammeLabels,
  ReportFriendProgramme,
} from "../../../../../../components/friend-programmes.tsx";
import {
  copyMediaFrom,
  givenHref,
  ReportProgramme,
  Written,
} from "../../../../../../components/given-programmes.tsx";
import { Markdown } from "../../../../../../components/markdown.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import {
  programmeLabels,
  PROGRAMMES,
  programmesHref,
} from "../../../../../../components/programme-labels.ts";
import {
  ProgrammeSessions,
  withoutPictures,
} from "../../../../../../components/training-programmes.tsx";
import { resolveTimeZone } from "../../../../../../server/context.ts";
import { getMe, getMyWards, getTrainingProgramme } from "../../../../../../server/data.ts";
import { trainingPerson } from "../../../../../../server/training-person.ts";

type Props = {
  params: Promise<{ programmeId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await programmeLabels()).t("trainingProgrammes.title") };
}

export default async function ProgrammePage({ params, searchParams }: Props) {
  const [{ programmeId }, query, { t, locale }, timeZone, me] = await Promise.all([
    params,
    searchParams,
    programmeLabels(),
    resolveTimeZone(),
    getMe(),
  ]);
  const programme = await getTrainingProgramme(programmeId);
  const { canManage, given, fromFriend } = programme;
  // Without the friend's name there are no pictures or films: said once, and not why.
  const withoutMedia =
    fromFriend !== null &&
    fromFriend.person === null &&
    programmeMediaIds(programme.content).length > 0;
  const content = withoutMedia ? withoutPictures(programme.content) : programme.content;
  const { from, day } = await friendProgrammeLabels(timeZone);
  const other = programme.personId === me.personId ? null : programme.personId;
  const ward = other ? (await getMyWards()).wards.find((w) => w.person.id === other)?.person : null;
  const last = programme.done
    .map((d) => d.startedAt)
    .sort((a, b) => Date.parse(b) - Date.parse(a))[0];
  const list = programmesHref(other);
  const newerHref =
    given?.newer && given.givenProgrammeId
      ? givenHref(given.givenProgrammeId, other)
      : fromFriend?.newer && fromFriend.friendProgrammeId
        ? friendProgrammeHref(fromFriend.friendProgrammeId)
        : null;
  // The guardian of somebody from 13 is told neither when it was done nor that it was not.
  const tellsDone = canManage;
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-1">
        <BackLink href={list}>{t("trainingProgrammes.title")}</BackLink>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <PageHeading
            helpTopic="my-training.programmes"
            className="break-words text-2xl font-semibold"
          >
            {content.title}
          </PageHeading>
          {canManage && !given && !fromFriend ? (
            <div className="flex flex-wrap gap-2">
              <LinkButton href={`${PROGRAMMES}/${programme.id}/edit`} data-testid="programme-edit">
                {t("trainingProgrammes.edit")}
              </LinkButton>
              {/* One's own, from 13 years, where the server has friends (part C). */}
              {me.trainingFriends === true && !other && programme.audience !== "guardians" ? (
                <LinkButton
                  href={`${PROGRAMMES}/${programme.id}/give`}
                  data-testid="programme-give"
                >
                  {t("friendProgrammes.give.title")}
                </LinkButton>
              ) : null}
            </div>
          ) : null}
        </div>
        <p className="text-sm text-muted" data-testid="programme-facts">
          {[
            ...(ward ? [personLabel(ward)] : []),
            t("trainingProgrammes.sessionCount", { count: content.sessions.length }),
            ...(tellsDone
              ? [
                  last
                    ? t("trainingProgrammes.lastDone", {
                        date: formatDateTime(last, { locale, timeZone, dateStyle: "medium" }),
                      })
                    : t("trainingProgrammes.notDone"),
                ]
              : []),
          ].join(" · ")}
        </p>
        {given ? (
          <>
            <Written programme={given} timeZone={timeZone} />
            <p className="text-sm text-muted" data-testid="programme-fixed">
              {t("givenProgrammes.copy.fixed")}
            </p>
          </>
        ) : null}
        {fromFriend ? (
          <div className="space-y-1 text-sm">
            <p data-testid="programme-from-friend">
              {[
                from(fromFriend),
                t("givenProgrammes.givenOn", { date: day(fromFriend.givenAt) }),
              ].join(" · ")}
            </p>
            <p className="font-medium">{t("givenProgrammes.notCare")}</p>
            <p className="text-muted" data-testid="programme-fixed">
              {t("friendProgrammes.copy.fixed")}
            </p>
            {withoutMedia ? (
              <p className="text-muted" data-testid="programme-no-media">
                {t("friendProgrammes.copy.noMedia")}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
      {query.done ? (
        <Notice>{t("myTraining.form.saved")}</Notice>
      ) : query.saved ? (
        <Notice>{t("trainingProgrammes.web.saved")}</Notice>
      ) : query.added ? (
        <Notice>
          {t(other ? "givenProgrammes.mine.addedWard" : "givenProgrammes.mine.added")}
        </Notice>
      ) : query.updated ? (
        <Notice>{t("givenProgrammes.newer.done")}</Notice>
      ) : null}
      <FormError code={query.error} />
      {newerHref ? (
        <section
          className="space-y-2 rounded-lg border border-border bg-raised p-4"
          aria-labelledby="programme-newer"
          data-testid="programme-newer"
        >
          <h2 id="programme-newer" className="font-semibold">
            {t("givenProgrammes.newer.title")}
          </h2>
          <p className="text-sm">
            {t(other ? "givenProgrammes.newer.textWard" : "givenProgrammes.newer.text")}
          </p>
          <LinkButton href={newerHref} data-testid="programme-newer-show">
            {t("givenProgrammes.newer.show")}
          </LinkButton>
        </section>
      ) : null}
      {content.text ? (
        <div className="max-w-prose" data-testid="programme-text">
          <Markdown source={content.text} />
        </div>
      ) : null}
      <ProgrammeSessions
        programme={{
          id: programme.id,
          content,
          media: programme.media,
          canManage,
          ...(tellsDone ? { done: programme.done } : {}),
        }}
        timeZone={timeZone}
        person={other}
        {...(given || fromFriend ? { mediaFrom: copyMediaFrom(programme.id) } : {})}
      />
      {canManage ? (
        <details>
          <summary className={foldClass} data-testid="programme-delete-open">
            {t("trainingProgrammes.remove")}
          </summary>
          <ActionForm action="training-programme-delete" className="mt-3 space-y-3">
            <input type="hidden" name="programmeId" value={programme.id} />
            <input type="hidden" name="next" value={list} />
            <p className="text-sm">
              {t(
                fromFriend
                  ? "friendProgrammes.copy.remove"
                  : !given
                    ? "trainingProgrammes.removeQuestion"
                    : given.toOne
                      ? "givenProgrammes.copy.removeOne"
                      : "givenProgrammes.copy.removeGroup",
              )}
            </p>
            <button
              type="submit"
              className={secondaryButtonClass}
              data-testid="programme-delete-confirm"
            >
              {t("trainingProgrammes.remove")}
            </button>
          </ActionForm>
        </details>
      ) : null}
      {given ? (
        <ReportProgramme
          about={
            given.givenProgrammeId
              ? { programmeId: given.givenProgrammeId }
              : { copyId: programme.id }
          }
          next={list}
        />
      ) : null}
      {fromFriend?.friendProgrammeId ? (
        <ReportFriendProgramme
          id={fromFriend.friendProgrammeId}
          copy
          young={other !== null || (await trainingPerson(undefined)).person.audience !== "self"}
          next={list}
        />
      ) : null}
    </div>
  );
}
