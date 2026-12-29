// SPDX-License-Identifier: AGPL-3.0-only
// Tips from a team's leaders (P3.25 part D), as the one who got them sees
// them: a suggestion to begin from, never something one has to do.
import type { MyTrainingTip } from "@laganda/shared";
import { LinkButton, RowLink } from "@laganda/ui/links";

import { ActionForm, buttonClass, secondaryButtonClass } from "./action-form.tsx";
import { sharingLabels } from "./workout-sharing.tsx";

/** "Löpning · 30 min · 5 km" */
export async function tipFacts(tip: {
  form: string;
  durationS: number | null;
  distanceM: number | null;
}): Promise<string[]> {
  const { formName, facts, hours } = await sharingLabels();
  const { form, durationS, distanceM } = tip;
  return [
    formName(form),
    ...(durationS ? [hours(durationS)] : []),
    ...(distanceM ? [facts({ form, distanceM, durationS: null })[0]!.value] : []),
  ];
}

export const tipHref = (tipId: string, person: string | null) =>
  `/me/training/tips/${tipId}${person ? `?person=${person}` : ""}`;

/** Begin the workout, or put the tip aside. `next`: where that leads. */
export async function TipActions({
  tip,
  personId,
  person,
  next,
  main = false,
}: {
  tip: MyTrainingTip;
  personId: string;
  /** In the addresses, when it is a child's. */
  person: string | null;
  next: string;
  main?: boolean;
}) {
  const { t } = await sharingLabels();
  const start = new URLSearchParams({ form: tip.form, tip: tip.id });
  if (person) start.set("person", person);
  return (
    <div className="flex flex-wrap gap-2">
      <LinkButton
        href={`/me/training/new?${start}`}
        className={main ? buttonClass : secondaryButtonClass}
        data-testid="tip-start"
      >
        {t(tip.done ? "workoutSharing.myTips.again" : "workoutSharing.myTips.start")}
      </LinkButton>
      <ActionForm action="training-tip-not-now">
        <input type="hidden" name="tipId" value={tip.id} />
        <input type="hidden" name="personId" value={personId} />
        <input type="hidden" name="next" value={next} />
        <button
          type="submit"
          data-now=""
          className={secondaryButtonClass}
          data-testid="tip-not-now"
        >
          {t("workoutSharing.myTips.notNow")}
        </button>
      </ActionForm>
    </div>
  );
}

export async function MyTips({
  tips,
  personId,
  person,
  name,
  canStart,
}: {
  tips: readonly MyTrainingTip[];
  personId: string;
  person: string | null;
  /** The child's, when they are not one's own. */
  name: string;
  canStart: boolean;
}) {
  if (tips.length === 0) return null;
  const { t, day } = await sharingLabels();
  const facts = await Promise.all(tips.map((tip) => tipFacts(tip)));
  return (
    <section className="space-y-3" aria-labelledby="my-tips" data-testid="my-tips">
      <div>
        <h2 id="my-tips" className="text-xl font-semibold">
          {t("workoutSharing.myTips.title")}
        </h2>
        <p className="text-sm text-muted">
          {name ? t("workoutSharing.myTips.freeWard", { name }) : t("workoutSharing.myTips.free")}
        </p>
      </div>
      <ul className="space-y-3">
        {tips.map((tip, i) => (
          <li
            key={tip.id}
            className="space-y-2 rounded-lg border border-border bg-raised p-3"
            data-testid="my-tip"
          >
            <div>
              <RowLink href={tipHref(tip.id, person)}>{tip.title}</RowLink>
              <span className="block text-sm text-muted">
                {[
                  ...(tip.done ? [t("workoutSharing.myTips.done")] : []),
                  ...facts[i]!,
                  tip.groupName,
                  t("workoutSharing.tips.fromDay", { date: day(tip.fromDay) }),
                ].join(" · ")}
              </span>
            </div>
            {canStart ? (
              <TipActions
                {...{ tip, personId, person }}
                next={`/me/training${person ? `?person=${person}` : ""}`}
              />
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
