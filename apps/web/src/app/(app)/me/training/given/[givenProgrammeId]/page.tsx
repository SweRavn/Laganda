// SPDX-License-Identifier: AGPL-3.0-only
// A programme that a leader has given (P3.38 part B), as the one it is for and
// a child's guardians read it: what it is, who wrote it, "Lägg till" and "Inte
// nu", and the newer version of one that is added. The notices lead here.
import { PERSON_PROGRAMME_TEXT_VERSION } from "@laganda/shared";
import { personLabel } from "@laganda/ui";
import { BackLink, Choices, LinkButton } from "@laganda/ui/links";
import { redirect } from "next/navigation";

import { ActionForm, buttonClass } from "../../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import {
  givenHref,
  givenLabels,
  givenListHref,
  givenMediaFrom,
  NotNow,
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
import { ProgrammeSessions } from "../../../../../../components/training-programmes.tsx";
import { resolveTimeZone } from "../../../../../../server/context.ts";
import { getGivenProgramme } from "../../../../../../server/data.ts";
import { trainingPerson } from "../../../../../../server/training-person.ts";

type Props = {
  params: Promise<{ givenProgrammeId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await programmeLabels()).t("givenProgrammes.title") };
}

export default async function GivenToMePage({ params, searchParams }: Props) {
  const [{ givenProgrammeId }, query, timeZone] = await Promise.all([
    params,
    searchParams,
    resolveTimeZone(),
  ]);
  const programme = await getGivenProgramme(givenProgrammeId);
  const { id, content, toOne, textVersion } = programme;
  // Not for oneself or one's child: it is a leader's, and theirs to see in the group.
  if (programme.people.length === 0) {
    redirect(`${givenListHref(programme.groupId, false)}/${id}`);
  }
  const mine =
    programme.people.find((p) => p.personId === query.person) ??
    programme.people.find((p) => p.canAnswer && p.state === "new") ??
    programme.people[0]!;
  const [{ t }, { person, people, home }] = await Promise.all([
    givenLabels(timeZone),
    trainingPerson(mine.personId),
  ]);
  const other = person.self ? null : person.person.id;
  const name = personLabel(person.person);
  const forThem = people.filter((p) => programme.people.some((o) => o.personId === p.person.id));
  const error = typeof query.error === "string" ? query.error : null;
  const training = new URLSearchParams({ given: id, ...(other ? { person: other } : {}) });
  const isAdded = mine.state === "added";
  const offered = !isAdded || mine.newer;
  const notNow =
    mine.state === "new" ? (
      <NotNow
        programmeId={id}
        personId={mine.personId}
        next={person.consentedAt ? programmesHref(other) : home}
        label={t("givenProgrammes.mine.notNow")}
      />
    ) : null;
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-2">
        <BackLink href={home}>{t("myTraining.title")}</BackLink>
        <PageHeading helpTopic="my-training.given" className="break-words text-2xl font-semibold">
          {content.title}
        </PageHeading>
        <p className="text-sm text-muted" data-testid="given-to">
          {[
            toOne
              ? other
                ? t("givenProgrammes.mine.toName", { name })
                : t("givenProgrammes.mine.toYou")
              : t("givenProgrammes.toGroup", { group: programme.groupName }),
            ...(other && !toOne ? [name] : []),
            t("trainingProgrammes.sessionCount", { count: content.sessions.length }),
          ].join(" · ")}
        </p>
        <Written programme={programme} timeZone={timeZone} />
      </div>
      {query.consented ? <Notice>{t("myTraining.consent.given")}</Notice> : null}
      {query.answered ? <Notice>{t("givenProgrammes.mine.putAside")}</Notice> : null}
      {error === "consent_needed" ? null : <FormError code={error ?? undefined} />}
      {forThem.length > 1 ? (
        <Choices aria-label={t("myTraining.people")} data-testid="training-people">
          {forThem.map((p) => (
            <a
              key={p.person.id}
              href={givenHref(id, p.person.id)}
              aria-current={p === person ? "page" : undefined}
            >
              {personLabel(p.person)}
            </a>
          ))}
        </Choices>
      ) : null}
      {isAdded ? (
        <div className="space-y-2" data-testid="given-added">
          <p>
            {mine.newer ? t("givenProgrammes.newer.this") : t("givenProgrammes.mine.alreadyAdded")}
          </p>
          {mine.programmeId ? (
            <LinkButton href={`${PROGRAMMES}/${mine.programmeId}`} data-testid="given-copy">
              {t(other ? "givenProgrammes.mine.openCopyWard" : "givenProgrammes.mine.openCopy")}
            </LinkButton>
          ) : null}
        </div>
      ) : null}
      {offered ? (
        <p className="max-w-prose text-sm" data-testid="given-free">
          {isAdded
            ? t(other ? "givenProgrammes.newer.textWard" : "givenProgrammes.newer.text")
            : other
              ? t("givenProgrammes.mine.freeWard", { name })
              : t("givenProgrammes.mine.free")}{" "}
          {toOne
            ? other
              ? t("givenProgrammes.mine.onlyTwoWard", { name })
              : t("givenProgrammes.mine.onlyTwo")
            : t("givenProgrammes.mine.countSeen")}
        </p>
      ) : null}
      {content.text ? (
        <div className="max-w-prose" data-testid="programme-text">
          <Markdown source={content.text} />
        </div>
      ) : null}
      <ProgrammeSessions
        programme={{ id, content, media: programme.media }}
        timeZone={timeZone}
        person={other}
        mediaFrom={givenMediaFrom(id)}
      />
      {!offered ? null : !mine.canAnswer ? (
        <p className="font-medium" data-testid="given-other-answers">
          {other
            ? t("givenProgrammes.mine.childAnswers", { name })
            : t("givenProgrammes.mine.guardianAnswers")}
        </p>
      ) : !person.consentedAt ? (
        <section className="max-w-prose space-y-3" data-testid="given-needs-training">
          <p>{t("givenProgrammes.mine.needsTraining")}</p>
          <div className="flex flex-wrap gap-2">
            <LinkButton look="primary" href={`/me/training?${training}`}>
              {t("givenProgrammes.mine.toTraining")}
            </LinkButton>
            {notNow}
          </div>
        </section>
      ) : (
        <div className="space-y-3">
          <ActionForm action="given-programme-add" className="max-w-prose space-y-3">
            <input type="hidden" name="programmeId" value={id} />
            <input type="hidden" name="personId" value={mine.personId} />
            <input type="hidden" name="revision" value={programme.revision} />
            {isAdded ? <input type="hidden" name="newer" value="1" /> : null}
            {isAdded ? <p className="text-sm">{t("givenProgrammes.newer.useText")}</p> : null}
            {textVersion === null ? null : (
              <section
                aria-labelledby="given-consent"
                className="space-y-3 rounded-lg border border-border bg-raised p-4"
                data-testid="given-consent"
              >
                <h2 id="given-consent" className="font-semibold">
                  {t("givenProgrammes.consent.title")}
                </h2>
                {/* The text that is shown: with another one now, the API asks again. */}
                <input type="hidden" name="textVersion" value={PERSON_PROGRAMME_TEXT_VERSION} />
                <p className="whitespace-pre-wrap text-sm">
                  {t(`consentTexts.person_programme.v${PERSON_PROGRAMME_TEXT_VERSION}`)}
                </p>
                <label className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    name="yes"
                    value="1"
                    required
                    className="mt-1 size-5 shrink-0"
                    data-testid="given-yes"
                  />
                  <span>{t("givenProgrammes.consent.yes")}</span>
                </label>
                {error === "consent_needed" ? (
                  <p role="alert" className="text-sm text-protected" data-testid="given-yes-needed">
                    {t("givenProgrammes.consent.needed")}
                  </p>
                ) : null}
              </section>
            )}
            <button type="submit" className={buttonClass} data-testid="given-add">
              {t(isAdded ? "givenProgrammes.newer.use" : "givenProgrammes.mine.add")}
            </button>
          </ActionForm>
          {notNow}
        </div>
      )}
      {programme.canReport ? <ReportProgramme about={{ programmeId: id }} next={home} /> : null}
    </div>
  );
}
