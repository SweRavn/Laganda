// SPDX-License-Identifier: AGPL-3.0-only
// How much room the pictures and films of training programmes take on this
// installation, and how much they may take (P3.38, ADR 0100). A sum: never
// whose they are.
import { STORAGE_LIMITS, STORAGE_WARNING_PERCENT, type StorageUse } from "@laganda/shared";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass, inputClass } from "../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { opsFormats, type OpsPageProps } from "../../../../components/ops.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { usedPercent } from "../../../../components/storage-use.ts";
import { getOpsStorage } from "../../../../server/data.ts";

const FIELDS = ["trainingFilmMb", "trainingPersonMb", "trainingTotalGb"] as const;

export async function generateMetadata() {
  return { title: (await getTranslations())("opsStorage.title") };
}

async function Used({ storage }: { storage: StorageUse }) {
  const [t, format] = await Promise.all([getTranslations("opsStorage"), opsFormats()]);
  const percent = usedPercent(storage);
  return (
    <section aria-labelledby="storage-used" className="space-y-2" data-testid="storage-used">
      <h2 id="storage-used" className="text-lg font-semibold">
        {t("used.title")}
      </h2>
      {storage.countedAt === null ? (
        <p>{t("used.notCounted")}</p>
      ) : (
        <>
          <p className="tabular-nums">
            {t("used.of", {
              used: format.size(storage.usedBytes),
              total: storage.trainingTotalGb,
              percent,
            })}
          </p>
          {/* Not a bar of our own: the policy for styles lets no width into the page. */}
          <progress
            className="w-full max-w-md"
            value={Math.min(100, percent)}
            max={100}
            aria-labelledby="storage-used"
          />
          {percent >= STORAGE_WARNING_PERCENT ? (
            <p
              className="max-w-prose rounded-md bg-protected-soft px-3 py-2"
              data-testid="storage-warning"
            >
              {t(percent >= 100 ? "used.full" : "used.near")}
            </p>
          ) : null}
          <p className="text-sm text-muted">
            {t("used.counted", { time: format.time(storage.countedAt) })}
          </p>
        </>
      )}
    </section>
  );
}

export default async function OpsStoragePage({ searchParams }: OpsPageProps) {
  const [query, t, storage] = await Promise.all([searchParams, getTranslations(), getOpsStorage()]);
  if (!storage) forbidden();
  return (
    <div className="space-y-8" data-testid="ops-storage">
      <div>
        <PageHeading helpTopic="ops.storage">{t("opsStorage.title")}</PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("opsStorage.intro")}</p>
      </div>
      <FormError code={query.error} />
      {query.saved ? <Notice>{t("opsStorage.saved")}</Notice> : null}
      <Used storage={storage} />
      <section aria-labelledby="storage-limits" className="space-y-3">
        <h2 id="storage-limits" className="text-lg font-semibold">
          {t("opsStorage.limits.title")}
        </h2>
        <ul className="max-w-prose list-disc space-y-1 pl-5 text-sm">
          <li>{t("opsStorage.limits.copies")}</li>
          <li>{t("opsStorage.limits.lower")}</li>
          <li>{t("opsStorage.limits.full")}</li>
        </ul>
        <ActionForm
          action="ops-storage-settings"
          className="max-w-sm space-y-4"
          testId="storage-form"
          guard
        >
          {FIELDS.map((name) => (
            <label key={name} className="block space-y-1">
              <span className="block text-sm font-medium">
                {t(`opsStorage.limits.${name}.label`)}
              </span>
              <input
                name={name}
                type="number"
                inputMode="numeric"
                required
                min={STORAGE_LIMITS[name].min}
                max={STORAGE_LIMITS[name].max}
                defaultValue={storage[name]}
                className={inputClass}
              />
              <span className="block text-xs text-muted">
                {t(`opsStorage.limits.${name}.help`, {
                  min: STORAGE_LIMITS[name].min,
                  max: STORAGE_LIMITS[name].max,
                })}
              </span>
            </label>
          ))}
          <button type="submit" className={buttonClass}>
            {t("common.save")}
          </button>
        </ActionForm>
      </section>
    </div>
  );
}
