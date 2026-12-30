// SPDX-License-Identifier: AGPL-3.0-only
// A workout written by hand (P3.25): first what one did, then what that form
// of training has. From a club's session it is one's own result of it, which
// changes nothing at the club.
import { isUuid, localDate, localTime, uuidv7, zonedTime } from "@laganda/shared";
import { TRAINING_FORM_KEYS, trainingForm } from "@laganda/shared/training-forms";
import { BackLink, LinkRows } from "@laganda/ui/links";
import { redirect } from "next/navigation";

import { ActionForm, buttonClass } from "../../../../../components/action-form.tsx";
import { FormError } from "../../../../../components/form-error.tsx";
import { WorkoutFields } from "../../../../../components/my-training.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { PROGRAMMES } from "../../../../../components/programme-labels.ts";
import { trainingLabels } from "../../../../../components/training-labels.ts";
import { resolveTimeZone } from "../../../../../server/context.ts";
import {
  getMyTraining,
  getMyTrainingTip,
  getTrainingProgramme,
} from "../../../../../server/data.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await trainingLabels()).t("myTraining.form.new") };
}

export default async function NewWorkoutPage({ searchParams }: Props) {
  const [query, { t, formName }, timeZone] = await Promise.all([
    searchParams,
    trainingLabels(),
    resolveTimeZone(),
  ]);
  const one = (name: string) => (typeof query[name] === "string" ? query[name] : "");
  const now = new Date();
  const day = /^\d{4}-\d{2}-\d{2}$/.test(one("day")) ? one("day") : localDate(now, timeZone);
  const midnight = zonedTime(day, "00:00", timeZone)!;
  // The day itself: whether one may add, and the session it is a result of.
  const training = await getMyTraining(
    midnight.toISOString(),
    new Date(midnight.getTime() + 86_400_000).toISOString(),
    isUuid(one("person")) ? one("person") : null,
  );
  const person = training.people.find((p) => p.person.id === training.personId);
  const home = `/me/training${person?.self === false ? `?person=${person.person.id}` : ""}`;
  if (!person?.consentedAt || !person.canManage) redirect(home);
  // Begun from a training programme (P3.38): what it says is filled in.
  const programme = isUuid(one("programme")) ? await getTrainingProgramme(one("programme")) : null;
  const planned =
    (programme?.personId === person.person.id &&
      programme.content.sessions.find((s) => s.id === one("session"))) ||
    null;
  // Begun from a leader's tip (part D): it is called what they called it.
  const tip = isUuid(one("tip"))
    ? await getMyTrainingTip(one("tip"), person.self ? null : person.person.id)
    : null;
  const session = training.sessions.find((s) => s.activityId === one("activity")) ?? null;
  const form = planned?.form ?? (trainingForm(one("form")) ? one("form") : null);
  const again = (changes: Record<string, string>) => {
    const next = new URLSearchParams({ day });
    if (!person.self) next.set("person", person.person.id);
    if (session) next.set("activity", session.activityId);
    if (tip) next.set("tip", tip.id);
    for (const [key, value] of Object.entries(changes)) next.set(key, value);
    return `/me/training/new?${next}`;
  };
  const back = new URL(home, "https://internal.invalid");
  back.searchParams.set("day", day);
  // To the programme it was begun from, which then says when it was done.
  const from = programme && planned ? `${PROGRAMMES}/${programme.id}` : null;
  const leads = from ?? `${back.pathname}${back.search}`;
  return (
    <div className="max-w-xl space-y-6">
      <div className="space-y-2">
        <BackLink href={leads}>{from ? programme!.content.title : t("myTraining.title")}</BackLink>
        <PageHeading helpTopic="my-training.add">
          {planned?.title ?? tip?.title ?? (form ? formName(form) : t("myTraining.form.title"))}
        </PageHeading>
        {session ? (
          <p className="text-sm text-muted" data-testid="workout-session">
            {t("myTraining.resultOf", { title: session.title })}
          </p>
        ) : null}
        {tip ? (
          <p className="text-sm text-muted" data-testid="workout-tip">
            {t("workoutSharing.myTips.from", { group: tip.groupName })}
          </p>
        ) : null}
      </div>
      <FormError code={query.error} />
      {form ? (
        <ActionForm action="workout-add" className="space-y-4" guard testId="workout-form">
          <input type="hidden" name="clientId" value={uuidv7()} />
          <input type="hidden" name="personId" value={person.person.id} />
          <input type="hidden" name="next" value={from ? `${from}?done=1` : leads} />
          {from ? (
            <>
              <input type="hidden" name="programmeId" value={programme!.id} />
              <input type="hidden" name="sessionId" value={planned!.id} />
            </>
          ) : null}
          {tip ? <input type="hidden" name="tipId" value={tip.id} /> : null}
          {session ? <input type="hidden" name="activityId" value={session.activityId} /> : null}
          <WorkoutFields
            form={form}
            personId={person.person.id}
            timeZone={timeZone}
            day={day}
            time={localTime(session ? new Date(session.startsAt) : now, timeZone)}
            planned={planned ?? undefined}
            title={tip?.title}
          />
          <button type="submit" className={buttonClass} data-testid="workout-save">
            {t("myTraining.form.save")}
          </button>
        </ActionForm>
      ) : (
        <LinkRows
          testId="workout-forms"
          items={TRAINING_FORM_KEYS.map((key) => ({
            key,
            href: again({ form: key }),
            label: formName(key),
            testId: `workout-form-${key}`,
          }))}
        />
      )}
    </div>
  );
}
