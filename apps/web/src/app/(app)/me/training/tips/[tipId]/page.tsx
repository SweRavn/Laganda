// SPDX-License-Identifier: AGPL-3.0-only
// One tip from a team's leaders, whole (P3.25 part D): what they wrote and
// what was taken from the training library.
import { personLabel } from "@laganda/ui";
import { BackLink } from "@laganda/ui/links";

import { FormError } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { TrainingVersionView } from "../../../../../../components/training.tsx";
import { TipActions, tipFacts } from "../../../../../../components/training-tips.tsx";
import { sharingLabels } from "../../../../../../components/workout-sharing.tsx";
import { getMyTrainingTip } from "../../../../../../server/data.ts";
import { keepsTraining } from "../../../../../../server/training-person.ts";

type Props = {
  params: Promise<{ tipId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await sharingLabels()).t("workoutSharing.myTips.title") };
}

export default async function TipPage({ params, searchParams }: Props) {
  const [{ tipId }, query, { t, day }] = await Promise.all([params, searchParams, sharingLabels()]);
  const { person, home } = await keepsTraining(query.person);
  const other = person.self ? null : person.person.id;
  const tip = await getMyTrainingTip(tipId, other);
  const facts = await tipFacts(tip);
  return (
    <div className="max-w-2xl space-y-6">
      <div className="space-y-1">
        <BackLink href={home}>{t("myTraining.title")}</BackLink>
        <PageHeading helpTopic="my-training.tips">{tip.title}</PageHeading>
        <p className="text-sm text-muted">
          {[
            ...(other ? [personLabel(person.person)] : []),
            ...facts,
            t("workoutSharing.tips.fromDay", { date: day(tip.fromDay) }),
          ].join(" · ")}
        </p>
        <p className="text-sm text-muted">
          {[
            t("workoutSharing.myTips.from", { group: tip.groupName }),
            ...(tip.author ? [t("workoutSharing.tips.by", { name: personLabel(tip.author) })] : []),
          ].join(" · ")}
        </p>
      </div>
      <FormError code={query.error} />
      <p className="text-sm">
        {other
          ? t("workoutSharing.myTips.freeWard", { name: personLabel(person.person) })
          : t("workoutSharing.myTips.free")}
      </p>
      {tip.text ? (
        <p className="max-w-prose whitespace-pre-wrap break-words" data-testid="tip-text">
          {tip.text}
        </p>
      ) : null}
      {tip.version ? <TrainingVersionView version={tip.version} /> : null}
      {person.canManage ? (
        <TipActions
          tip={tip}
          personId={person.person.id}
          person={other}
          next={home}
          main={!tip.done}
        />
      ) : null}
    </div>
  );
}
