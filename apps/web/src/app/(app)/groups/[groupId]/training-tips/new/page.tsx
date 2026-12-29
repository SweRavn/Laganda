// SPDX-License-Identifier: AGPL-3.0-only
// A new tip (P3.25 part D): first what kind of training, then what that kind
// has, something from the training library and to whom.
import { TRAINING_FORM_KEYS, trainingForm } from "@laganda/shared/training-forms";
import { personLabel } from "@laganda/ui";
import { LinkRows } from "@laganda/ui/links";
import { redirect } from "next/navigation";

import { ActionForm, buttonClass, inputClass } from "../../../../../../components/action-form.tsx";
import { FormError } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { sharingLabels } from "../../../../../../components/workout-sharing.tsx";
import {
  getGroup,
  getGroupMembers,
  getMyPermissions,
  getTrainingItems,
  getTrainingTips,
} from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const labelClass = "block space-y-1 text-sm";
const PEOPLE = 200;

export async function generateMetadata() {
  return { title: (await sharingLabels()).t("workoutSharing.tips.write") };
}

export default async function NewTipPage({ params, searchParams }: Props) {
  const [{ groupId }, query, { t, formName }] = await Promise.all([
    params,
    searchParams,
    sharingLabels(),
  ]);
  const base = `/groups/${groupId}/training-tips`;
  // Whether one may, and whether the club has it on.
  const [{ open }, group] = await Promise.all([getTrainingTips(groupId, null), getGroup(groupId)]);
  if (!open) redirect(base);
  const form = typeof query.form === "string" && trainingForm(query.form) ? query.form : null;
  const heading = (
    <div className="space-y-2">
      <PageHeading helpTopic="my-training.send-tips">
        {form ? formName(form) : t("workoutSharing.tips.form")}
      </PageHeading>
    </div>
  );
  if (!form) {
    return (
      <div className="max-w-xl space-y-6">
        {heading}
        <LinkRows
          testId="tip-forms"
          items={TRAINING_FORM_KEYS.map((key) => ({
            key,
            href: `${base}/new?form=${key}`,
            label: formName(key),
            testId: `tip-form-${key}`,
          }))}
        />
      </div>
    );
  }
  const [members, mine] = await Promise.all([
    getGroupMembers(groupId, PEOPLE),
    getMyPermissions(group.clubId),
  ]);
  const library = mine.permissions.includes("club.training_library.read")
    ? (await getTrainingItems(group.clubId, "limit=100")).items
    : [];
  // Those who take part: a leader who also plays is one of them.
  const people = (members?.items ?? []).filter((m) => m.functions.includes("member"));
  const measures = new Set<string>(trainingForm(form)?.measures);
  return (
    <div className="max-w-xl space-y-6">
      {heading}
      <FormError code={query.error} />
      <ActionForm action="training-tip-send" className="space-y-4" guard testId="tip-form">
        <input type="hidden" name="groupId" value={groupId} />
        <input type="hidden" name="form" value={form} />
        <label className={labelClass}>
          <span className="block font-medium">{t("workoutSharing.tips.name")}</span>
          <input name="title" maxLength={120} className={inputClass} data-testid="tip-title" />
          <span className="block text-muted">{t("workoutSharing.tips.nameHint")}</span>
        </label>
        <label className={labelClass}>
          <span className="block font-medium">{t("workoutSharing.tips.text")}</span>
          <textarea
            name="text"
            rows={4}
            maxLength={4000}
            className={inputClass}
            data-testid="tip-text"
          />
          <span className="block text-muted">{t("workoutSharing.tips.textHint")}</span>
        </label>
        <label className={labelClass}>
          <span className="block font-medium">{t("workoutSharing.tips.minutes")}</span>
          <input
            name="minutes"
            inputMode="numeric"
            maxLength={5}
            className={inputClass}
            data-testid="tip-minutes"
          />
        </label>
        {measures.has("distance") ? (
          <label className={labelClass}>
            <span className="block font-medium">
              {t(form === "swim" ? "workoutSharing.tips.metres" : "workoutSharing.tips.km")}
            </span>
            <input
              name={form === "swim" ? "distanceM" : "distanceKm"}
              inputMode={form === "swim" ? "numeric" : "decimal"}
              maxLength={8}
              className={inputClass}
              data-testid="tip-distance"
            />
          </label>
        ) : null}
        {library.length > 0 ? (
          <label className={labelClass}>
            <span className="block font-medium">{t("workoutSharing.tips.library")}</span>
            <select
              name="trainingVersionId"
              defaultValue=""
              className={inputClass}
              data-testid="tip-library"
            >
              <option value="">{t("workoutSharing.tips.libraryNone")}</option>
              {library.map((i) => (
                <option key={i.id} value={i.versionId}>
                  {i.title}
                </option>
              ))}
            </select>
            <span className="block text-muted">{t("workoutSharing.tips.libraryHint")}</span>
          </label>
        ) : null}
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t("workoutSharing.tips.to")}</legend>
          <label className="flex items-start gap-3">
            <input
              type="radio"
              name="to"
              value="all"
              defaultChecked
              className="mt-1 size-5 shrink-0"
            />
            <span>{t("workoutSharing.tips.everyone")}</span>
          </label>
          {people.length > 0 ? (
            <>
              <label className="flex items-start gap-3">
                <input
                  type="radio"
                  name="to"
                  value="some"
                  className="mt-1 size-5 shrink-0"
                  data-testid="tip-some"
                />
                <span>{t("workoutSharing.tips.some")}</span>
              </label>
              <ul
                className="max-h-72 space-y-2 overflow-y-auto rounded-md border border-border p-3"
                aria-label={t("workoutSharing.tips.chooseSome")}
              >
                {people.map(({ person }) => (
                  <li key={person.id}>
                    <label className="flex items-start gap-3">
                      <input
                        type="checkbox"
                        name="person"
                        value={person.id}
                        className="mt-1 size-5 shrink-0"
                      />
                      <span>{personLabel(person)}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className={labelClass}>
            <span className="block font-medium">{t("workoutSharing.tips.from")}</span>
            <input type="date" name="fromDay" className={inputClass} />
            <span className="block text-muted">{t("workoutSharing.tips.fromHint")}</span>
          </label>
          <label className={labelClass}>
            <span className="block font-medium">{t("workoutSharing.tips.until")}</span>
            <input type="date" name="untilDay" className={inputClass} />
            <span className="block text-muted">{t("workoutSharing.tips.untilHint")}</span>
          </label>
        </div>
        <button type="submit" className={buttonClass} data-testid="tip-send">
          {t("workoutSharing.tips.send")}
        </button>
      </ActionForm>
    </div>
  );
}
