// SPDX-License-Identifier: AGPL-3.0-only
// An add-on's connection to a system outside (P3.15 part D, ADR 0051): how it
// is doing in words, what is sent and where before it is turned on, and
// connecting, pausing, updating and disconnecting.
import { enumKey } from "@laganda/i18n";
import type { ClubPlugin, IntegrationConnection } from "@laganda/shared";
import { formatDateTime } from "@laganda/ui";
import { foldClass, LinkButton, openerClass } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { getPluginConnection } from "../server/data.ts";
import { ActionForm, buttonClass, secondaryButtonClass } from "./action-form.tsx";
import { FormError } from "./form-error.tsx";

type Do = "connect" | "pause" | "resume" | "sync" | "disconnect";

/** Add-ons that keep a connection to a system outside. */
export const connects = (plugin: ClubPlugin) => plugin.capabilities.includes("booking-system");

export async function PluginConnection({
  plugin,
  clubId,
  timeZone,
}: {
  plugin: ClubPlugin;
  clubId: string;
  timeZone: string;
}) {
  const [t, tAll, locale] = await Promise.all([
    getTranslations("plugins.connection"),
    getTranslations(),
    getLocale(),
  ]);
  const { page: c, error } = await getPluginConnection(clubId, plugin.id, locale);
  if (!c) return <FormError code={error ?? "error"} />;
  const at = (value: string) =>
    formatDateTime(value, { locale, timeZone, dateStyle: "medium", timeStyle: "short" });
  const what = (code: string) => tAll(enumKey("plugins.connection.errors", code));
  // Everything it needs has been saved, and it is on.
  const ready =
    plugin.enabled &&
    plugin.secrets.every((s) => s.set) &&
    plugin.configFields.every((f) => !f.required || plugin.config[f.key] !== undefined);
  const button = (name: Do, label: string, primary = false): ReactNode => (
    <button
      type="submit"
      name="do"
      value={name}
      className={primary ? buttonClass : secondaryButtonClass}
      data-testid={`connection-${name}`}
    >
      {label}
    </button>
  );
  const form = (children: ReactNode) => (
    <ActionForm action="club-plugin-connection" className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="clubId" value={clubId} />
      <input type="hidden" name="pluginId" value={plugin.id} />
      {children}
    </ActionForm>
  );
  return (
    <section
      className="space-y-3 border-t border-border pt-3"
      aria-labelledby={`connection-${plugin.id}`}
      data-testid="plugin-connection"
      data-state={c.status}
    >
      <h3 id={`connection-${plugin.id}`} className="font-semibold">
        {t("title")}: {tAll(enumKey("plugins.connection.statuses", c.status))}
      </h3>
      <Progress
        c={c}
        t={t}
        at={at}
        what={what}
        reason={(r) => tAll(enumKey("plugins.connection.reasons", r))}
      />
      <div className="space-y-1 text-sm">
        <p className="font-medium">{t("before")}</p>
        <ul className="list-disc ps-5">
          <li>{t("beforeTimes")}</li>
          {c.sends.map((d) => (
            <li key={d}>{tAll(enumKey("plugins.dataFields", d))}</li>
          ))}
        </ul>
        {c.hosts.length > 0 ? <p>{t("to", { hosts: c.hosts.join(", ") })}</p> : null}
        <p className="text-muted">{t("fetched", { minutes: c.syncMinutes })}</p>
      </div>
      {c.status === "off" || c.status === "stopped" ? (
        ready ? (
          form(button("connect", c.status === "off" ? t("connect") : t("reconnect"), true))
        ) : (
          <p className="text-sm">{t("needsSaving")}</p>
        )
      ) : (
        form(
          c.status === "paused" ? (
            button("resume", t("resume"), true)
          ) : (
            <>
              {button("sync", t("sync"))}
              {button("pause", t("pause"))}
            </>
          ),
        )
      )}
      {c.status === "off" ? null : (
        <details className="text-sm">
          <summary className={openerClass}>{t("disconnect")}</summary>
          <div className="mt-2 max-w-prose space-y-2">
            <p>{t("disconnectConfirm")}</p>
            {form(button("disconnect", t("disconnect")))}
          </div>
        </details>
      )}
      {c.runs.length > 0 ? (
        <details className="text-sm">
          <summary className={foldClass}>{t("runs")}</summary>
          <ul className="mt-1 space-y-1">
            {c.runs.map((r) => (
              <li key={r.startedAt}>
                {r.outcome === "ok"
                  ? t("runOk", { when: at(r.startedAt), received: r.received, sent: r.sent })
                  : t("runFailed", { when: at(r.startedAt), what: what(r.outcome) })}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {c.status === "off" ? null : (
        <LinkButton href={`/clubs/${clubId}/facilities`}>{t("toPlaces")}</LinkButton>
      )}
    </section>
  );
}

/** When it was last updated, when it is again, and what is wrong. */
function Progress({
  c,
  t,
  at,
  what,
  reason,
}: {
  c: IntegrationConnection;
  t: Awaited<ReturnType<typeof getTranslations<"plugins.connection">>>;
  at: (value: string) => string;
  what: (code: string) => string;
  reason: (code: string) => string;
}) {
  if (c.status === "off") return null;
  const alarm = "rounded-md bg-protected-soft px-3 py-2 text-sm";
  return (
    <div className="space-y-2 text-sm" data-testid="connection-progress">
      {c.status === "stopped" && c.stopReason ? (
        <p role="alert" className={alarm}>
          {reason(c.stopReason)} {t("stoppedHint")}
        </p>
      ) : null}
      {c.status === "active" && c.lastError && c.errorSince ? (
        <p role="alert" className={alarm}>
          {t("failing", { when: at(c.errorSince), what: what(c.lastError) })}
        </p>
      ) : null}
      <p>{c.lastSyncAt ? t("lastSync", { when: at(c.lastSyncAt) }) : t("never")}</p>
      {c.status === "active" && c.nextSyncAt ? (
        <p>
          {new Date(c.nextSyncAt) <= new Date()
            ? t("soon")
            : t(c.webhook ? "next" : "nextOnly", { when: at(c.nextSyncAt) })}
        </p>
      ) : null}
    </div>
  );
}
