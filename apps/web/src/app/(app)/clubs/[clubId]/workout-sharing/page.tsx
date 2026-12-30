// SPDX-License-Identifier: AGPL-3.0-only
// Whether the club's members may share their workouts with their teams'
// leaders (P3.25 part D). Turning it on shares nothing: every member chooses.
// The first time an assessment is asked for (ADR 0091), as for film.
import { TextLink } from "@laganda/ui/links";
import { forbidden, notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { AssessmentGate } from "../../../../../components/data-protection.tsx";
import { FormError } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { cardClass } from "../../../../../components/workout-sharing.tsx";
import {
  getClubTrainingSettings,
  getMe,
  getMyPermissions,
  isAssessed,
} from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("workoutSharing.club.title") };
}

export default async function ClubWorkoutSharingPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, me] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getMe(),
  ]);
  if (!me.myTraining) notFound();
  const mine = await getMyPermissions(clubId);
  if (!mine.permissions.some((p) => p === "club.settings.update")) forbidden();
  const [{ sharingOn, personProgrammesOn }, assessed, assessedOne] = await Promise.all([
    getClubTrainingSettings(clubId),
    isAssessed(clubId, "workout_sharing"),
    isAssessed(clubId, "person_programmes"),
  ]);
  const club = <input type="hidden" name="clubId" value={clubId} />;
  return (
    <div className="max-w-3xl space-y-6" data-testid="club-workout-sharing">
      <div className="space-y-2">
        <PageHeading helpTopic="my-training.club">{t("workoutSharing.club.title")}</PageHeading>
        <p className="max-w-prose text-muted">{t("workoutSharing.club.intro")}</p>
        <FormError code={query.error} />
      </div>
      <section aria-labelledby="sharing-on" className={cardClass}>
        <h2 id="sharing-on" className="text-lg font-semibold" data-testid="club-sharing-state">
          {t("workoutSharing.club.onTitle", { on: String(sharingOn) })}
        </h2>
        <p className="text-sm">
          {t(sharingOn ? "workoutSharing.club.offText" : "workoutSharing.club.onText")}
        </p>
        {!sharingOn && !assessed ? (
          <AssessmentGate
            clubId={clubId}
            fn="workout_sharing"
            action="workout-sharing-on"
            name="on"
            value="true"
            label={t("workoutSharing.club.turnOn")}
          >
            {club}
          </AssessmentGate>
        ) : (
          <ActionForm action="workout-sharing-on">
            {club}
            <button
              type="submit"
              name="on"
              value={String(!sharingOn)}
              data-now=""
              className={sharingOn ? secondaryButtonClass : buttonClass}
              data-testid="club-sharing-turn"
            >
              {t(sharingOn ? "workoutSharing.club.turnOff" : "workoutSharing.club.turnOn")}
            </button>
          </ActionForm>
        )}
      </section>
      <section aria-labelledby="sharing-who" className={cardClass}>
        <h2 id="sharing-who" className="text-lg font-semibold">
          {t("workoutSharing.club.whoTitle")}
        </h2>
        <p className="text-sm">{t("workoutSharing.club.who")}</p>
        <p className="text-sm">{t("workoutSharing.club.selection")}</p>
      </section>
      {/* Programmes to one person (P3.38 part B): no role may write them from the start. */}
      <section aria-labelledby="person-programmes" className={cardClass}>
        <h2 id="person-programmes" className="text-lg font-semibold">
          {t("givenProgrammes.club.title")}
        </h2>
        <p className="font-medium" data-testid="club-person-programmes-state">
          {t("givenProgrammes.club.state", { on: String(personProgrammesOn) })}
        </p>
        <p className="text-sm">{t("givenProgrammes.club.intro")}</p>
        <p className="text-sm" data-testid="club-person-programmes-role">
          {t("givenProgrammes.club.permission", {
            permission: t("permissionCatalogue.permissions.group_person_programmes_write.name"),
          })}{" "}
          {mine.permissions.some((p) => p === "club.roles.read") ? (
            <TextLink href={`/clubs/${clubId}/roles`}>{t("givenProgrammes.club.roles")}</TextLink>
          ) : null}
        </p>
        {personProgrammesOn ? <p className="text-sm">{t("givenProgrammes.club.off")}</p> : null}
        {!personProgrammesOn && !assessedOne ? (
          <AssessmentGate
            clubId={clubId}
            fn="person_programmes"
            action="person-programmes-on"
            name="on"
            value="true"
            label={t("givenProgrammes.club.turnOn")}
          >
            {club}
          </AssessmentGate>
        ) : (
          <ActionForm action="person-programmes-on">
            {club}
            <button
              type="submit"
              name="on"
              value={String(!personProgrammesOn)}
              data-now=""
              className={personProgrammesOn ? secondaryButtonClass : buttonClass}
              data-testid="club-person-programmes-turn"
            >
              {t(
                personProgrammesOn ? "givenProgrammes.club.turnOff" : "givenProgrammes.club.turnOn",
              )}
            </button>
          </ActionForm>
        )}
      </section>
    </div>
  );
}
