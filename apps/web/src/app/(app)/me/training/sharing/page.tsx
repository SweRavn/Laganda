// SPDX-License-Identifier: AGPL-3.0-only
// What I share with the leaders of my teams, or my child does (P3.25 part D):
// team by team what they see and who they are, and how to change or stop it.
// Nothing here asks anybody to share.
import { formatDateTime, personLabel } from "@laganda/ui";
import { BackLink, Choices, foldClass, LinkButton } from "@laganda/ui/links";

import { ActionForm, secondaryButtonClass } from "../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import {
  cardClass,
  ShareLeaders,
  sharingHref,
  sharingLabels,
} from "../../../../../components/workout-sharing.tsx";
import { resolveTimeZone } from "../../../../../server/context.ts";
import { getTrainingShares } from "../../../../../server/data.ts";
import { trainingPerson } from "../../../../../server/training-person.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await sharingLabels()).t("workoutSharing.title") };
}

export default async function SharingPage({ searchParams }: Props) {
  const [query, { t, locale, kinds }, timeZone] = await Promise.all([
    searchParams,
    sharingLabels(),
    resolveTimeZone(),
  ]);
  const { person, people, home } = await trainingPerson(query.person);
  const shares = await getTrainingShares(person.self ? null : person.person.id);
  const { canChoose } = shares;
  const name = personLabel(person.person);
  const other = person.self ? null : person.person.id;
  // One's own from 13 to 17: what the guardians see of it is said.
  const young = person.self && person.audience !== "self";
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-2">
        <BackLink href={home}>{t("myTraining.title")}</BackLink>
        <PageHeading helpTopic="my-training.sharing">{t("workoutSharing.title")}</PageHeading>
        {canChoose ? (
          <>
            <p className="font-medium" data-testid="sharing-free">
              {t(person.self ? "workoutSharing.free" : "workoutSharing.freeWard")}
            </p>
            <p className="text-sm text-muted">{t("workoutSharing.intro")}</p>
          </>
        ) : (
          <p className="text-sm" data-testid="sharing-read-only">
            {person.self
              ? t("workoutSharing.guardianChooses")
              : t("workoutSharing.readOnly", { name })}
          </p>
        )}
        {young && canChoose ? (
          <p className="text-sm text-muted">{t("workoutSharing.guardiansSee")}</p>
        ) : null}
      </div>
      {query.saved ? <Notice>{t("workoutSharing.saved")}</Notice> : null}
      {query.ended ? <Notice>{t("workoutSharing.stop.done")}</Notice> : null}
      <FormError code={query.error} />
      {people.length > 1 ? (
        <Choices aria-label={t("myTraining.people")} data-testid="training-people">
          {people.map((p) => (
            <a
              key={p.person.id}
              href={sharingHref(p.self ? null : p.person.id)}
              aria-current={p === person ? "page" : undefined}
            >
              {personLabel(p.person)}
            </a>
          ))}
        </Choices>
      ) : null}
      {!person.consentedAt && canChoose ? (
        <div className="space-y-3" data-testid="sharing-needs-consent">
          <p>{t("workoutSharing.needConsent")}</p>
          <LinkButton href={home}>{t("myTraining.title")}</LinkButton>
        </div>
      ) : shares.items.length === 0 ? (
        <p className="text-muted" data-testid="sharing-none">
          {t(canChoose ? "workoutSharing.noTeams" : "workoutSharing.noTeamsRead")}
        </p>
      ) : (
        <ul className="space-y-4">
          {shares.items.map((s) => {
            const shared = s.scope !== "none";
            const all = s.scope === "all";
            const date = s.since
              ? formatDateTime(s.since, { locale, timeZone, dateStyle: "medium" })
              : null;
            return (
              <li key={s.groupId} className={cardClass} data-testid="sharing-team">
                <div>
                  <h2 className="text-lg font-semibold">{s.groupName}</h2>
                  <p className="text-sm text-muted">{s.clubName}</p>
                </div>
                {s.endedAtThirteen ? (
                  <p className="text-sm" data-testid="sharing-thirteen">
                    {person.self
                      ? t("workoutSharing.endedAtThirteen.self")
                      : t("workoutSharing.endedAtThirteen.ward", { name })}
                  </p>
                ) : null}
                <div data-testid="sharing-state">
                  <p className="font-medium">
                    {!shared
                      ? t("workoutSharing.state.none")
                      : !all
                        ? t("workoutSharing.state.chosen")
                        : date
                          ? t("workoutSharing.state.allSince", { date })
                          : t("workoutSharing.state.all")}
                  </p>
                  {shared ? (
                    <p className="text-sm">
                      {t(all ? "workoutSharing.see" : "workoutSharing.seeChosen", {
                        kinds: kinds(s.kinds),
                      })}
                    </p>
                  ) : null}
                </div>
                {s.open ? null : (
                  <p className="text-sm" data-testid="sharing-club-off">
                    {t("workoutSharing.clubOff")}
                  </p>
                )}
                {shared ? <ShareLeaders share={s} told={canChoose} /> : null}
                {canChoose ? (
                  <div className="space-y-3">
                    {s.open ? (
                      <LinkButton
                        href={sharingHref(other, s.groupId)}
                        data-testid="sharing-choose"
                        aria-label={`${t(shared ? "workoutSharing.choose.change" : "workoutSharing.choose.open")}: ${s.groupName}`}
                      >
                        {t(shared ? "workoutSharing.choose.change" : "workoutSharing.choose.open")}
                      </LinkButton>
                    ) : null}
                    {shared ? (
                      <details>
                        <summary className={foldClass} data-testid="sharing-stop-open">
                          {t("workoutSharing.stop.open")}
                        </summary>
                        <ActionForm action="team-sharing-stop" className="mt-3 space-y-3">
                          <input type="hidden" name="groupId" value={s.groupId} />
                          <input type="hidden" name="personId" value={person.person.id} />
                          <input type="hidden" name="next" value={sharingHref(other)} />
                          <p className="text-sm">
                            {t("workoutSharing.stop.text", { group: s.groupName })}
                          </p>
                          <p className="text-sm">{t("workoutSharing.taken")}</p>
                          <button
                            type="submit"
                            className={secondaryButtonClass}
                            data-testid="sharing-stop"
                          >
                            {t("workoutSharing.stop.confirm", { group: s.groupName })}
                          </button>
                        </ActionForm>
                      </details>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
