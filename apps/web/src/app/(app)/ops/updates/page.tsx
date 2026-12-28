// SPDX-License-Identifier: AGPL-3.0-only
// Updates of the server (P3.26 part E, ADR 0084): what it and the test server
// run, and the button for a newer release. The same as the app's screen.
import { enumKey } from "@laganda/i18n";
import type { ServerRelease, ServerUpdates } from "@laganda/shared";
import { openerClass } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass } from "../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { opsFormats, type OpsPageProps, ReasonField } from "../../../../components/ops.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { RefreshWhile } from "../../../../components/refresh-while.tsx";
import { getOpsServerUpdates } from "../../../../server/data.ts";

export async function generateMetadata() {
  return { title: (await getTranslations())("serverUpdates.title") };
}

export default async function OpsUpdatesPage({ searchParams }: OpsPageProps) {
  const [query, t, format, updates] = await Promise.all([
    searchParams,
    getTranslations("serverUpdates"),
    opsFormats(),
    getOpsServerUpdates(),
  ]);
  if (!updates) forbidden();
  const { host, server, testServer, releases, request } = updates;
  const open = request !== null && request.finishedAt === null;
  return (
    <div className="space-y-6" data-testid="ops-updates">
      <PageHeading helpTopic="ops.updates">{t("title")}</PageHeading>
      <FormError code={query.error} />
      {open ? <RefreshWhile untilDone /> : null}
      {server.followsMain ? (
        <Notice>{t("followsMain")}</Notice>
      ) : !host.answers ? (
        <Notice>{t("notAsked")}</Notice>
      ) : host.onHold ? (
        <Notice>{t("onHold")}</Notice>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <section aria-labelledby="ops-this-server" className="rounded-lg border border-border p-3">
          <h2 id="ops-this-server" className="font-semibold">
            {t("server")}
          </h2>
          <p>{t("runs", { version: server.version })}</p>
          <p className="text-sm text-muted">
            {server.updatedAt ? t("updated", { when: format.time(server.updatedAt) }) : null}
          </p>
          <LastUpdate last={server.last} />
          {server.last?.result !== "ok" && server.last?.detail ? (
            <p className="font-mono text-sm break-words text-muted">{server.last.detail}</p>
          ) : null}
        </section>
        {server.followsMain ? null : (
          <section
            aria-labelledby="ops-test-server"
            className="rounded-lg border border-border p-3"
          >
            <h2 id="ops-test-server" className="font-semibold">
              {t("testServer")}
            </h2>
            {!testServer ? (
              <p className="text-sm text-muted">{t("noTestServer")}</p>
            ) : testServer.answers ? (
              <>
                <p>{t("runs", { version: testServer.version ?? "–" })}</p>
                <p className="text-sm text-muted">
                  {testServer.updatedAt
                    ? t("updated", { when: format.time(testServer.updatedAt) })
                    : null}
                </p>
                <LastUpdate last={testServer.last} />
              </>
            ) : (
              <p>
                {t("noAnswer")}{" "}
                {testServer.version ? t("lastRan", { version: testServer.version }) : null}
              </p>
            )}
          </section>
        )}
      </div>

      {request ? <Request request={request} /> : null}

      {server.followsMain ? null : (
        <section aria-labelledby="ops-newer" className="space-y-3">
          <h2 id="ops-newer" className="text-lg font-semibold">
            {t("newer")}
          </h2>
          {releases.length === 0 ? <p className="text-muted">{t("none")}</p> : null}
          <ul className="space-y-3">
            {releases.map((release) => (
              <Release
                key={release.version}
                release={release}
                from={server.version}
                canAsk={host.answers && !host.onHold && !open}
              />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

async function LastUpdate({
  last,
}: {
  last: ServerUpdates["server"]["last"] | NonNullable<ServerUpdates["testServer"]>["last"];
}) {
  const [t, format] = await Promise.all([getTranslations("serverUpdates"), opsFormats()]);
  if (!last || last.result === "ok") return null;
  return (
    <p className="text-sm">
      {t(`last.${last.result}`, { version: last.version, when: format.time(last.finishedAt) })}
    </p>
  );
}

async function Request({ request }: { request: NonNullable<ServerUpdates["request"]> }) {
  const [t, tAll] = await Promise.all([getTranslations("serverUpdates"), getTranslations()]);
  const state =
    request.state === "running" && request.step
      ? enumKey("serverUpdates.steps", request.step)
      : enumKey("serverUpdates.states", request.state);
  return (
    <section
      aria-labelledby="ops-update-request"
      aria-live="polite"
      className="rounded-lg border border-border p-3"
      data-testid="ops-update-request"
    >
      <h2 id="ops-update-request" className="font-semibold">
        {t("request", { version: request.version })}
      </h2>
      <p>
        {tAll(state)}{" "}
        {request.refusal ? tAll(enumKey("serverUpdates.refusals", request.refusal)) : null}
      </p>
    </section>
  );
}

async function Release({
  release,
  from,
  canAsk,
}: {
  release: ServerRelease;
  from: string;
  canAsk: boolean;
}) {
  const [t, format] = await Promise.all([getTranslations("serverUpdates"), opsFormats()]);
  const { version, status, readyFrom } = release;
  const urgent = status === "testing";
  return (
    <li className="space-y-2 rounded-lg border border-border p-3" data-testid="ops-release">
      <h3 className="font-semibold">{version}</h3>
      <p className="text-sm text-muted">
        {t("released", { when: format.day(release.releasedAt) })} ·{" "}
        {t("migrations", { count: release.migrations })}
      </p>
      {release.notes ? <p className="max-w-prose whitespace-pre-line">{release.notes}</p> : null}
      {release.large ? <p className="text-sm font-medium">{t("large")}</p> : null}
      <p className="text-sm">
        {urgent
          ? readyFrom
            ? t("status.testing", { when: format.time(readyFrom) })
            : t("status.untested")
          : t(`status.${status}`)}
      </p>
      {canAsk && status !== "unsigned" ? (
        <details>
          <summary className={openerClass}>
            {urgent ? t("chooseUrgent", { version }) : t("choose", { version })}
          </summary>
          <ActionForm action="ops-update-server" className="mt-2 max-w-prose space-y-3">
            <input type="hidden" name="version" value={version} />
            <input type="hidden" name="urgent" value={urgent ? "yes" : ""} />
            <p>{t("change", { from, to: version })}</p>
            {urgent ? <p>{t("urgentHelp")}</p> : null}
            <ReasonField
              label={t("reason")}
              help={t("reasonHelp")}
              value={urgent ? undefined : t("ordinary")}
            />
            <button type="submit" className={buttonClass}>
              {t("start")}
            </button>
          </ActionForm>
        </details>
      ) : null}
    </li>
  );
}
