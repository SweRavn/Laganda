// SPDX-License-Identifier: AGPL-3.0-only
// The installation's functions, on or off (P3.46, ADR 0107): what each is now,
// what decides it, and one press to change it. One with conditions from its
// impact assessment shows them first and asks whoever turns it on to say that
// they are read.
import { enumKey } from "@laganda/i18n";
import {
  FEATURE_GROUPS,
  featureChange,
  type FeatureChoice,
  type FeatureChoices,
  featureConditions,
  type FeatureStates,
  type FeatureWithConditions,
  hasConditions,
  type InstallationFeature,
  isInstallationFeature,
  type OpsFeature,
} from "@laganda/shared";
import { openerClass } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  secondaryButtonClass,
} from "../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { opsFormats, type OpsPageProps } from "../../../../components/ops.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { getOpsFeatures } from "../../../../server/data.ts";

export async function generateMetadata() {
  return { title: (await getTranslations())("opsFeatures.title") };
}

interface Installation {
  env: FeatureStates;
  choices: FeatureChoices;
}

/** Where the choice begins: chosen now, or the button that chooses it. */
async function ChoiceButton({
  item,
  choice,
  primary = false,
}: {
  item: OpsFeature;
  choice: FeatureChoice;
  primary?: boolean;
}) {
  const t = await getTranslations();
  const chosen = item.choice === choice;
  return (
    <button
      type="submit"
      name="choice"
      value={choice}
      aria-pressed={chosen}
      className={chosen || primary ? buttonClass : secondaryButtonClass}
      data-testid={`feature-${item.feature}-${choice}`}
    >
      {choice === "env"
        ? t("opsFeatures.turn.env", { state: item.env ? "on" : "off" })
        : t(chosen ? enumKey("opsFeatures.state", choice) : enumKey("opsFeatures.turn", choice))}
    </button>
  );
}

/** What is to be done first, and that whoever turns it on has read it. */
async function Conditions({
  item,
  features,
  choices,
}: {
  item: OpsFeature;
  /** Those that this turns on and that have conditions. */
  features: FeatureWithConditions[];
  choices: FeatureChoice[];
}) {
  const t = await getTranslations();
  return (
    <details>
      <summary className={openerClass} data-testid={`feature-${item.feature}-open`}>
        {t("opsFeatures.turn.on")}
      </summary>
      <ActionForm action="ops-feature-choice" className="mt-3 max-w-prose space-y-3">
        <input type="hidden" name="feature" value={item.feature} />
        {features.map((f) => (
          <div key={f} className="space-y-1">
            <h4 className="font-medium">
              {t("opsFeatures.conditions.title", { feature: t(enumKey("opsFeatures.names", f)) })}
            </h4>
            <p className="text-sm">{t("opsFeatures.conditions.intro")}</p>
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {featureConditions(f).map((c) => (
                <li key={c}>{t(enumKey(`opsFeatures.conditions.${f}`, c))}</li>
              ))}
            </ul>
          </div>
        ))}
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="confirmed" required className="mt-1" />
          <span>
            {t("opsFeatures.conditions.confirm")}
            <span className="block text-xs text-muted">{t("opsFeatures.conditions.record")}</span>
          </span>
        </label>
        <div className="flex flex-wrap gap-2">
          {choices.map((choice) => (
            <ChoiceButton key={choice} item={item} choice={choice} primary={choice === "on"} />
          ))}
        </div>
      </ActionForm>
    </details>
  );
}

async function Feature({
  item,
  installation: { env, choices },
  saved,
}: {
  item: OpsFeature & { feature: InstallationFeature };
  installation: Installation;
  saved: boolean;
}) {
  const [t, locale, format] = await Promise.all([getTranslations(), getLocale(), opsFormats()]);
  const { feature } = item;
  const name = t(enumKey("opsFeatures.names", feature));
  const list = (features: readonly InstallationFeature[]) =>
    new Intl.ListFormat(locale).format(features.map((f) => t(enumKey("opsFeatures.names", f))));
  const change = (choice: FeatureChoice) => featureChange(env, choices, feature, choice);
  const withConditions = (choice: FeatureChoice) => change(choice).on.filter(hasConditions);

  const possible = (["on", "off", "env"] as const).filter(
    (choice) => choice !== "on" || item.missing.length === 0 || item.choice === "on",
  );
  const asks = possible.filter((choice) => withConditions(choice).length > 0);
  const others = (states: InstallationFeature[]) => states.filter((f) => f !== feature);
  const alsoOff = others(change("off").off);
  const alsoOn = others(change("on").on);
  return (
    <li id={feature} className="space-y-2 p-3" data-testid={`feature-${feature}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h3 className="font-medium">{name}</h3>
        <p className="text-sm">
          <strong data-testid={`feature-${feature}-state`}>
            {t(item.on ? "opsFeatures.state.on" : "opsFeatures.state.off")}
          </strong>
          <span className="text-muted">
            {" · "}
            {item.choice === "env" || !item.changedAt
              ? t("opsFeatures.decides.env")
              : item.changedBy
                ? t("opsFeatures.decides.choice", {
                    name: item.changedBy,
                    date: format.day(item.changedAt),
                  })
                : t("opsFeatures.decides.unnamed", { date: format.day(item.changedAt) })}
          </span>
        </p>
      </div>
      <p className="max-w-prose text-sm text-muted">{t(enumKey("opsFeatures.about", feature))}</p>
      {item.missing.length > 0 ? (
        <p className="max-w-prose text-sm" data-testid={`feature-${feature}-missing`}>
          {item.choice === "on" ? t("opsFeatures.waiting") : t("opsFeatures.missing.title")}{" "}
          {item.missing
            .map((m) =>
              isInstallationFeature(m)
                ? t("opsFeatures.missing.feature", { feature: t(enumKey("opsFeatures.names", m)) })
                : t(enumKey("opsFeatures.missing", m)),
            )
            .join(" ")}
        </p>
      ) : null}
      {alsoOff.length > 0 ? (
        <p className="text-sm">{t("opsFeatures.alsoOff", { features: list(alsoOff) })}</p>
      ) : null}
      {alsoOn.length > 0 ? (
        <p className="text-sm">{t("opsFeatures.alsoOn", { features: list(alsoOn) })}</p>
      ) : null}
      <ActionForm action="ops-feature-choice" className="flex flex-wrap gap-2">
        <input type="hidden" name="feature" value={feature} />
        <div
          role="group"
          aria-label={t("opsFeatures.turn.group", { feature: name })}
          className="contents"
        >
          {possible
            .filter((choice) => !asks.includes(choice))
            .map((choice) => (
              <ChoiceButton key={choice} item={item} choice={choice} />
            ))}
        </div>
      </ActionForm>
      {asks.length > 0 ? (
        <Conditions
          item={item}
          features={[...new Set(asks.flatMap(withConditions))]}
          choices={asks}
        />
      ) : null}
      {saved ? <Notice>{t("opsFeatures.saved")}</Notice> : null}
    </li>
  );
}

export default async function OpsFeaturesPage({ searchParams }: OpsPageProps) {
  const [query, t, list] = await Promise.all([searchParams, getTranslations(), getOpsFeatures()]);
  if (!list) forbidden();
  const items = new Map(list.items.map((i) => [i.feature, i]));
  const installation: Installation = {
    env: Object.fromEntries(list.items.map((i) => [i.feature, i.env])) as FeatureStates,
    choices: Object.fromEntries(list.items.map((i) => [i.feature, i.choice])),
  };
  return (
    <div className="space-y-6" data-testid="ops-features">
      <PageHeading helpTopic="ops.features">{t("opsFeatures.title")}</PageHeading>
      <p className="max-w-prose">{t("opsFeatures.intro")}</p>
      <ul className="max-w-prose list-disc space-y-1 pl-5 text-sm">
        <li>{t("opsFeatures.rules.nothing")}</li>
        <li>{t("opsFeatures.rules.clubs")}</li>
        <li>{t("opsFeatures.rules.env")}</li>
      </ul>
      <FormError code={query.error} />
      {(Object.keys(FEATURE_GROUPS) as (keyof typeof FEATURE_GROUPS)[]).map((group) => (
        <section key={group} aria-labelledby={`features-${group}`} className="space-y-2">
          <h2 id={`features-${group}`} className="text-lg font-semibold">
            {t(enumKey("opsFeatures.groups", group))}
          </h2>
          <ul className="divide-y divide-border rounded-lg border border-border">
            {FEATURE_GROUPS[group].map((feature) => {
              const item = items.get(feature);
              return item ? (
                <Feature
                  key={feature}
                  item={{ ...item, feature }}
                  installation={installation}
                  saved={query.saved === feature}
                />
              ) : null;
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
