// SPDX-License-Identifier: AGPL-3.0-only
// Notification settings (P1.7): three levels, one of them with one tap
// (P3.33, B9), or "Choose myself": per category, email (always, only without
// the app, never) and push. The level is read from those choices, never
// stored. Quiet hours for push; whether push shows the text on the lock
// screen; the phones that get push. What cannot be turned off is said.

import { enumKey } from "@laganda/i18n";
import { EMAIL_MODES, NOTICE_LEVELS, noticeLevelOf } from "@laganda/shared";
import { formatDateTime } from "@laganda/ui";
import { openerClass, secondaryButtonClass } from "@laganda/ui/links";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import { ActionForm, buttonClass } from "../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { TapChoice } from "../../../../../components/tap-choice.tsx";
import {
  getMessageAutomations,
  getNotificationSettings,
  getPushDevices,
} from "../../../../../server/data.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await getTranslations())("notifications.settings.title") };
}

export default async function NotificationSettingsPage({ searchParams }: Props) {
  const [t, locale, timeZone, query, settings, devices, fromClubs] = await Promise.all([
    getTranslations(),
    getLocale(),
    getTimeZone(),
    searchParams,
    getNotificationSettings(),
    getPushDevices(),
    // For information: without it the settings are shown all the same.
    getMessageAutomations().catch(() => null),
  ]);
  const push = settings.channels.includes("push");
  const level = noticeLevelOf(settings.categories);
  // Each form changes its own part of the settings and sends the rest as it is.
  const now = (
    <input
      type="hidden"
      name="now"
      value={JSON.stringify({
        categories: settings.categories.map(({ category, email, push: on }) => ({
          category,
          email,
          push: on,
        })),
        quietHours: settings.quietHours,
        pushPreview: settings.pushPreview,
      })}
    />
  );
  return (
    <div className="max-w-2xl space-y-6">
      <PageHeading helpTopic="notifications.settings">
        {t("notifications.settings.title")}
      </PageHeading>
      <p className="text-sm text-muted">{t("notifications.settings.intro")}</p>
      {query.saved ? <Notice>{t("notifications.settings.saved")}</Notice> : null}
      {query.deleted ? <Notice>{t("notifications.settings.deviceRemoved")}</Notice> : null}
      <FormError code={query.error} />
      <h2 className="text-lg font-semibold">{t("notifications.levels.title")}</h2>
      <ActionForm action="save-notification-level" className="grid gap-2" testId="notice-levels">
        {now}
        {NOTICE_LEVELS.map((key) => (
          <TapChoice
            key={key}
            name="level"
            value={key}
            chosen={level === key}
            testId={`level-${key}`}
          >
            <span className="block text-left text-base font-semibold">
              {t(`notifications.levels.${key}.title`)}
            </span>
            <span className="block text-left font-normal">
              {t(`notifications.levels.${key}.text`)}
            </span>
          </TapChoice>
        ))}
      </ActionForm>
      <p className="text-sm text-muted">{t("notifications.levels.always")}</p>
      <details open={level === null} data-stays-open="" data-testid="choose-myself">
        <summary className={openerClass}>{t("notifications.levels.custom")}</summary>
        {level === null ? (
          <p className="mt-3" data-testid="chosen-myself">
            {t("notifications.levels.chosen")}
          </p>
        ) : null}
        <ActionForm
          action="save-notification-settings"
          className="mt-3 space-y-4"
          testId="notification-settings"
        >
          {now}
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left">
                <th scope="col" className="py-2">
                  {t("notifications.settings.category")}
                </th>
                <th scope="col" className="py-2">
                  {t("notifications.settings.email")}
                </th>
                {push ? (
                  <th scope="col" className="py-2">
                    {t("notifications.settings.push")}
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {settings.categories.map((c) => (
                <tr key={c.category} data-category={c.category}>
                  <th scope="row" className="py-2 pr-3 text-left font-normal">
                    <span className="block font-medium">
                      {t(enumKey("notifyCategories", c.category))}
                    </span>
                    {c.emailMandatory ? (
                      <span className="block text-xs text-muted">
                        {t("notifications.settings.mandatory")}
                      </span>
                    ) : null}
                  </th>
                  <td className="py-2 pr-3">
                    <select
                      // A level tapped above shows here too.
                      key={c.email}
                      name={`email.${c.category}`}
                      defaultValue={c.email}
                      aria-label={t("notifications.settings.emailFor", {
                        category: t(enumKey("notifyCategories", c.category)),
                      })}
                      data-testid={`email-${c.category}`}
                      className="rounded-md border border-border bg-bg px-2 py-1"
                    >
                      {EMAIL_MODES.map((mode) => (
                        <option key={mode} value={mode}>
                          {t(enumKey("notifications.emailModes", mode))}
                        </option>
                      ))}
                    </select>
                  </td>
                  {push ? (
                    <td className="py-2">
                      <input
                        key={String(c.push)}
                        type="checkbox"
                        name={`push.${c.category}`}
                        defaultChecked={c.push}
                        aria-label={t("notifications.settings.pushFor", {
                          category: t(enumKey("notifyCategories", c.category)),
                        })}
                      />
                    </td>
                  ) : (
                    // Kept as it is when this server has no push.
                    <td hidden>
                      {c.push ? (
                        <input type="hidden" name={`push.${c.category}`} value="on" />
                      ) : null}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          <button type="submit" className={buttonClass} data-testid="save-notification-settings">
            {t("common.save")}
          </button>
        </ActionForm>
      </details>
      <p className="text-sm text-muted">{t("notifications.settings.digestHint")}</p>
      {push ? (
        <ActionForm action="save-quiet-hours" className="space-y-4" testId="quiet-hours">
          {now}
          <fieldset className="space-y-2">
            <legend className="text-lg font-semibold">
              {t("notifications.settings.quietHours")}
            </legend>
            <p className="text-sm text-muted">{t("notifications.settings.quietHint")}</p>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="quiet" defaultChecked={settings.quietHours !== null} />
              {t("notifications.settings.quietOn")}
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1">
                {t("notifications.settings.from")}
                <input
                  type="time"
                  name="quietFrom"
                  defaultValue={settings.quietHours?.from ?? "21:00"}
                  className="rounded-md border border-border bg-bg px-2 py-1"
                />
              </label>
              <label className="flex items-center gap-1">
                {t("notifications.settings.to")}
                <input
                  type="time"
                  name="quietTo"
                  defaultValue={settings.quietHours?.to ?? "07:00"}
                  className="rounded-md border border-border bg-bg px-2 py-1"
                />
              </label>
            </div>
          </fieldset>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="pushPreview" defaultChecked={settings.pushPreview} />
            {t("notifications.settings.pushPreview")}
          </label>
          <button type="submit" className={buttonClass} data-testid="save-quiet-hours">
            {t("common.save")}
          </button>
        </ActionForm>
      ) : null}
      {fromClubs && fromClubs.clubs.length > 0 ? (
        <section className="space-y-2" data-testid="from-clubs">
          <h2 className="text-lg font-semibold">{t("notifications.settings.fromClubs")}</h2>
          <p className="text-sm text-muted">{t("notifications.settings.fromClubsHint")}</p>
          {fromClubs.clubs.map((c) => (
            <div key={c.club.id} className="space-y-1">
              <h3 className="font-medium">{c.club.name}</h3>
              <ul className="list-disc pl-5 text-sm">
                {c.automations.map((a, i) => (
                  <li key={i} data-testid="from-club-automation">
                    {a.group
                      ? t("notifications.settings.fromClubsGroup", { name: a.name, group: a.group })
                      : a.name}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      ) : null}
      {push ? (
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">{t("notifications.settings.devices")}</h2>
          {devices.items.length === 0 ? (
            <p className="text-sm text-muted">{t("notifications.settings.noDevices")}</p>
          ) : (
            <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
              {devices.items.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center gap-3 px-4 py-2 text-sm">
                  <span>{t(enumKey("notifications.platforms", d.platform))}</span>
                  <span className="text-muted">
                    {t("notifications.settings.lastSeen", {
                      time: formatDateTime(d.lastSeenAt, { locale, timeZone }),
                    })}
                  </span>
                  <ActionForm action="remove-push-device" className="ml-auto">
                    <input type="hidden" name="deviceId" value={d.id} />
                    <button type="submit" className={secondaryButtonClass}>
                      {t("notifications.settings.removeDevice")}
                    </button>
                  </ActionForm>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
    </div>
  );
}
