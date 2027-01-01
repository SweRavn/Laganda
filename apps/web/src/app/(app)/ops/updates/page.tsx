// SPDX-License-Identifier: AGPL-3.0-only
// Updates of the server (P3.26 parts E and E2, ADR 0084). First whether it is
// up to date and what there is to do; then the version (what it and the test
// server run, and the button for a newer release), the services' security
// updates, the machine's packages and its restart, the pause, and the latest
// runs. Every button only leaves a request, which the host carries out.
import { enumKey, productName } from "@laganda/i18n";
import type {
  MaintenanceAction,
  MaintenanceRequest,
  ServerMaintenance,
  ServerRelease,
  ServerUpdates,
} from "@laganda/shared";
import { openerClass, TextLink } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { ActionForm, buttonClass } from "../../../../components/action-form.tsx";
import { FollowServer } from "../../../../components/follow-server.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { opsFormats, type OpsPageProps, ReasonField } from "../../../../components/ops.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { ApproveButton, MakeApprovalKey } from "../../../../components/server-approval.tsx";
import { webConfig } from "../../../../server/config.ts";
import { getOpsServerMaintenance, getOpsServerUpdates } from "../../../../server/data.ts";
import {
  holdAction,
  serverSummary,
  type ServerTodo,
  STEPS_OF,
  weeklyAction,
} from "../../../../server/server-state.ts";

// Commands of the server, as docs/operations/production.md has them: not translated.
const TURN_ON = "sudo scripts/server-maintenance.sh on";
const RELEASE_ON_SERVER = "scripts/server-updates.sh release";
const ADD_KEY = "sudo scripts/approval-keys.sh add";
const DOCKER_BY_HAND = "sudo apt-get update && sudo apt-get upgrade\nscripts/smoke.sh";
/** An outcome is shown at the top for this long; after that the list of runs has it. */
const OUTCOME_SHOWN_MS = 24 * 3_600_000;

export async function generateMetadata() {
  return { title: (await getTranslations())("serverUpdates.title") };
}

export default async function OpsUpdatesPage({ searchParams }: OpsPageProps) {
  const [query, t, tRest, format, updates, rest] = await Promise.all([
    searchParams,
    getTranslations("serverUpdates"),
    getTranslations("serverMaintenance"),
    opsFormats(),
    getOpsServerUpdates(),
    getOpsServerMaintenance(),
  ]);
  if (!updates || !rest) forbidden();
  const { host, server, testServer, releases, request } = updates;
  const open = [request, rest.request].some((r) => r !== null && r.finishedAt === null);
  // A pause holds versions back too, also one the versions' part has not heard of yet.
  const held = rest.host.answers && rest.hold !== "off";
  // A request for the version is told of in its own part.
  const work = rest.request && rest.request.action !== "deploy" ? rest.request : null;
  const workShown =
    work !== null &&
    (work.finishedAt === null || Date.now() - Date.parse(work.finishedAt) < OUTCOME_SHOWN_MS);
  // Never said anything: an older script on the server, or the part is not there.
  const off = host.answers && (rest.host.reportedAt === null || !rest.host.turnedOn);
  return (
    <div className="space-y-6" data-testid="ops-updates">
      <PageHeading helpTopic="ops.updates">{t("title")}</PageHeading>
      <FormError code={query.error} />
      {open ? (
        <FollowServer
          away={tRest(work?.action === "restart" ? "request.away.restart" : "request.away.other")}
        />
      ) : null}
      <Summary updates={updates} rest={rest} />
      {server.followsMain ? (
        <Notice>{t("followsMain")}</Notice>
      ) : !host.answers ? (
        <Notice>{t("notAsked")}</Notice>
      ) : null}
      {off ? (
        <section
          aria-labelledby="ops-server-off"
          className="space-y-2 rounded-lg border border-border p-3"
          data-testid="ops-server-off"
        >
          <h2 id="ops-server-off" className="font-semibold">
            {tRest("off.title")}
          </h2>
          <p className="max-w-prose">{tRest("off.text")}</p>
          <Command>{TURN_ON}</Command>
          <p className="text-sm text-muted">{tRest("off.after")}</p>
        </section>
      ) : null}
      {workShown && work ? <Work request={work} busy={rest.host.busy} /> : null}

      <section aria-labelledby="ops-version" className="space-y-3">
        <h2 id="ops-version" className="text-lg font-semibold">
          {tRest("version.title")}
        </h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <section
            aria-labelledby="ops-this-server"
            className="rounded-lg border border-border p-3"
          >
            <h3 id="ops-this-server" className="font-semibold">
              {t("server")}
            </h3>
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
              <h3 id="ops-test-server" className="font-semibold">
                {t("testServer")}
              </h3>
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
            <h3 id="ops-newer" className="font-semibold">
              {t("newer")}
            </h3>
            {releases.length === 0 ? <p className="text-muted">{t("none")}</p> : null}
            <ul className="space-y-3">
              {releases.map((release) => (
                <Release
                  key={release.version}
                  release={release}
                  from={server.version}
                  approval={updates.approval}
                  canAsk={host.answers && !host.onHold && !held && !open}
                />
              ))}
            </ul>
          </section>
        )}
      </section>

      {server.followsMain ? null : <Approval approval={updates.approval} />}
      <Services rest={rest} />
      <Machine rest={rest} />
      <Hold rest={rest} />
      <Runs runs={rest.runs} />
    </div>
  );
}

/** A command to run on the server, as it is typed. */
function Command({ children }: { children: string }) {
  return (
    <pre className="overflow-x-auto rounded-md border border-border p-2 font-mono text-sm">
      {children}
    </pre>
  );
}

async function Summary({ updates, rest }: { updates: ServerUpdates; rest: ServerMaintenance }) {
  const t = await getTranslations("serverMaintenance.summary");
  const { state, todos } = serverSummary(updates, rest);
  const text = (todo: ServerTodo) =>
    todo.what === "version"
      ? t("todos.version", { version: todo.version })
      : todo.what === "packages"
        ? t("todos.packages", { count: todo.count, security: todo.security })
        : todo.what === "docker"
          ? t("todos.docker", { count: todo.count })
          : t(`todos.${todo.what}`);
  return (
    <section
      aria-label={t("label")}
      className="space-y-2 rounded-lg border border-border p-3"
      data-testid="ops-server-summary"
    >
      <p className="font-semibold">{t(state)}</p>
      {todos.length > 0 ? (
        <ul className="list-disc space-y-1 pl-5">
          {todos.map((todo) => (
            <li key={todo.what}>{text(todo)}</li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/**
 * The button for one thing, with what it means said before it is pressed; or,
 * when it cannot be asked for now, why not and what to do instead.
 */
async function Ask({
  work,
  rest,
  reason,
  children,
}: {
  work: MaintenanceAction;
  rest: ServerMaintenance;
  /** Filled in for what is done every week; the rest asks for the operator's own words. */
  reason?: string;
  /** Said between what it means and the reason. */
  children?: ReactNode;
}) {
  const [t, tAll] = await Promise.all([getTranslations("serverUpdates"), getTranslations()]);
  const { blockedBy } = rest.actions[work];
  if (blockedBy !== null) {
    return (
      <div className="space-y-2" data-testid={`ops-blocked-${work}`}>
        <p className="text-sm font-medium">{tAll(enumKey("serverMaintenance.actions", work))}</p>
        <p className="max-w-prose text-sm text-muted">
          {tAll(enumKey("serverMaintenance.blocked", blockedBy))}
        </p>
        {blockedBy === "system_part_off" ? <Command>{TURN_ON}</Command> : null}
        {blockedBy === "held_on_server" ? <Command>{RELEASE_ON_SERVER}</Command> : null}
      </div>
    );
  }
  return (
    <details data-testid={`ops-ask-${work}`}>
      <summary className={openerClass}>{tAll(enumKey("serverMaintenance.actions", work))}</summary>
      <ActionForm action="ops-server-maintenance" className="mt-2 max-w-prose space-y-3">
        <input type="hidden" name="work" value={work} />
        <p>{tAll(enumKey("serverMaintenance.means", work))}</p>
        {children}
        <ReasonField label={t("reason")} help={t("reasonHelp")} value={reason} />
        <button type="submit" className={buttonClass}>
          {tAll(enumKey("serverMaintenance.send", work))}
        </button>
      </ActionForm>
    </details>
  );
}

async function Services({ rest }: { rest: ServerMaintenance }) {
  const [t, tUpdates, format] = await Promise.all([
    getTranslations("serverMaintenance"),
    getTranslations("serverUpdates"),
    opsFormats(),
  ]);
  const { weekly } = rest;
  return (
    <section aria-labelledby="ops-services" className="space-y-3" data-testid="ops-services">
      <h2 id="ops-services" className="text-lg font-semibold">
        {t("services.title")}
      </h2>
      <p className="max-w-prose">{t("services.intro")}</p>
      {rest.host.answers ? (
        <p>
          {t(`services.weekly.${weekly.state}`)}{" "}
          {weekly.state === "on" && weekly.nextAt
            ? t("services.next", { when: format.time(weekly.nextAt) })
            : null}
        </p>
      ) : null}
      <Ask work="refresh" rest={rest} reason={tUpdates("ordinary")} />
      <Ask work={weeklyAction(rest)} rest={rest} />
    </section>
  );
}

async function Machine({ rest }: { rest: ServerMaintenance }) {
  const [t, tUpdates, format] = await Promise.all([
    getTranslations("serverMaintenance"),
    getTranslations("serverUpdates"),
    opsFormats(),
  ]);
  const { system } = rest;
  const packages = system?.packages ?? null;
  return (
    <section aria-labelledby="ops-machine" className="space-y-3" data-testid="ops-machine">
      <h2 id="ops-machine" className="text-lg font-semibold">
        {t("machine.title")}
      </h2>
      {!system ? (
        <p className="text-muted">{t("machine.none")}</p>
      ) : (
        <>
          {system.part === "outdated" ? (
            <div className="space-y-2">
              <p className="max-w-prose">{t("outdated")}</p>
              <Command>{TURN_ON}</Command>
            </div>
          ) : null}
          <div className="space-y-1">
            <p>{t("machine.name", { name: system.name })}</p>
            <p>
              {packages
                ? t("machine.waiting", { count: packages.waiting, security: packages.security })
                : t("machine.unknownPackages")}
            </p>
            {packages && packages.keptBack > 0 ? (
              <p>{t("machine.keptBack", { count: packages.keptBack })}</p>
            ) : null}
            <p className="text-sm text-muted">
              {packages?.listsAt
                ? `${t("machine.listsAt", { when: format.time(packages.listsAt) })} `
                : null}
              {system.lastInstalledAt
                ? t("machine.lastInstalled", { when: format.time(system.lastInstalledAt) })
                : t("machine.neverInstalled")}
            </p>
            {system.byItself.installs ? (
              <p className="text-sm text-muted">
                {t("machine.installsItself")}{" "}
                {!system.byItself.restarts
                  ? null
                  : system.byItself.restartsAt
                    ? t("machine.restartsItselfAt", { at: system.byItself.restartsAt })
                    : t("machine.restartsItself")}
              </p>
            ) : null}
          </div>
          {packages && packages.docker > 0 ? (
            <div className="space-y-2">
              <p className="max-w-prose">{t("machine.docker", { count: packages.docker })}</p>
              <Command>{DOCKER_BY_HAND}</Command>
            </div>
          ) : null}
        </>
      )}
      <Ask work="os_install" rest={rest} reason={tUpdates("ordinary")} />
      {system ? (
        <div className="space-y-1">
          <p data-testid="ops-restart-needed">{t(`machine.restart.${system.restart}`)}</p>
          <p className="text-sm text-muted">
            {t("machine.booted", { when: format.time(system.bootedAt) })}
          </p>
        </div>
      ) : null}
      <Ask work="restart" rest={rest}>
        <p className="font-medium">{t(`restartNow.${system?.restart ?? "no"}`)}</p>
      </Ask>
    </section>
  );
}

async function Hold({ rest }: { rest: ServerMaintenance }) {
  const t = await getTranslations("serverMaintenance");
  return (
    <section aria-labelledby="ops-hold" className="space-y-3" data-testid="ops-hold">
      <h2 id="ops-hold" className="text-lg font-semibold">
        {t("hold.title")}
      </h2>
      {rest.host.answers ? <p className="max-w-prose">{t(`hold.${rest.hold}`)}</p> : null}
      {rest.hold === "host" ? (
        <Command>{RELEASE_ON_SERVER}</Command>
      ) : (
        <Ask work={holdAction(rest)} rest={rest} />
      )}
    </section>
  );
}

/** What was asked for last, besides versions: each step while it runs, then how it went. */
async function Work({
  request,
  busy,
}: {
  request: MaintenanceRequest;
  busy: ServerMaintenance["host"]["busy"];
}) {
  const [t, tAll, format] = await Promise.all([
    getTranslations("serverMaintenance"),
    getTranslations(),
    opsFormats(),
  ]);
  const { action, state, step } = request;
  const steps = action === "deploy" ? [] : STEPS_OF[action];
  const at = step ? steps.indexOf(step) : -1;
  return (
    <section
      aria-labelledby="ops-server-work"
      aria-live="polite"
      className="space-y-2 rounded-lg border border-border p-3"
      data-testid="ops-server-work"
    >
      <h2 id="ops-server-work" className="font-semibold">
        {tAll(enumKey("serverMaintenance.actions", action))}
      </h2>
      <p className="text-sm text-muted">
        {t("request.asked", { when: format.time(request.createdAt) })}
      </p>
      {state === "waiting" ? (
        <p>{busy ? t(`request.busy.${busy}`) : t("request.waiting")}</p>
      ) : state === "running" ? (
        <ol className="list-decimal space-y-1 pl-5">
          {(at < 0 && step ? [step] : steps).map((name, index) => (
            <li
              key={name}
              aria-current={name === step ? "step" : undefined}
              className={name === step ? "font-semibold" : index < at ? undefined : "text-muted"}
            >
              {tAll(enumKey("serverMaintenance.request.steps", name))}
              {name === step
                ? ` (${t("request.stepNow")})`
                : index < at
                  ? ` (${t("request.stepDone")})`
                  : null}
            </li>
          ))}
        </ol>
      ) : (
        <p data-testid="ops-server-outcome">
          {state === "ok" || state === "failed" ? t(`request.${state}`, { action }) : null}
          {state === "rolled_back" || state === "expired" || state === "refused"
            ? t(`request.${state}`)
            : null}{" "}
          {request.refusal ? tAll(enumKey("serverMaintenance.refusals", request.refusal)) : null}
        </p>
      )}
      {request.finishedAt === null ? (
        <p className="text-sm text-muted">
          {t("request.reload")} <TextLink href="/ops/updates">{t("request.reloadLink")}</TextLink>
        </p>
      ) : null}
    </section>
  );
}

async function Runs({ runs }: { runs: ServerMaintenance["runs"] }) {
  const [t, tAll, format] = await Promise.all([
    getTranslations("serverMaintenance.runs"),
    getTranslations(),
    opsFormats(),
  ]);
  return (
    <section aria-labelledby="ops-runs" className="space-y-3" data-testid="ops-runs">
      <h2 id="ops-runs" className="text-lg font-semibold">
        {t("title")}
      </h2>
      {runs.length === 0 ? <p className="text-muted">{t("none")}</p> : null}
      <ul className="space-y-2">
        {runs.map((run) => (
          <li
            key={`${run.action}-${run.finishedAt}-${run.version}`}
            className="rounded-lg border border-border p-3"
            data-testid="ops-run"
          >
            <p className="font-medium">
              {tAll(enumKey("serverMaintenance.runs.kinds", run.action), { version: run.version })}
            </p>
            <p className="text-sm text-muted">
              {tAll(enumKey("serverMaintenance.runs.results", run.result))} ·{" "}
              {format.time(run.finishedAt)}
            </p>
            {run.detail ? (
              <details className="mt-1">
                <summary className={openerClass}>{t("details")}</summary>
                <p className="text-xs text-muted">{t("detailHelp")}</p>
                <p lang="en" className="font-mono text-sm break-words text-muted">
                  {run.detail}
                </p>
              </details>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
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
      <h3 id="ops-update-request" className="font-semibold">
        {t("request", { version: request.version })}
      </h3>
      <p>
        {tAll(state)}{" "}
        {request.refusal ? tAll(enumKey("serverUpdates.refusals", request.refusal)) : null}
      </p>
      {request.finishedAt === null ? (
        <p className="text-sm text-muted">
          {tAll("serverMaintenance.request.reload")}{" "}
          <TextLink href="/ops/updates">{tAll("serverMaintenance.request.reloadLink")}</TextLink>
        </p>
      ) : null}
    </section>
  );
}

/** Whether versions need a passkey's yes, and which keys count. They are changed on the server only. */
async function Approval({ approval }: { approval: ServerUpdates["approval"] }) {
  const [t, tForms, tAll, format] = await Promise.all([
    getTranslations("serverUpdates.approval"),
    getTranslations("forms"),
    getTranslations(),
    opsFormats(),
  ]);
  const { on, keys } = approval;
  return (
    <section aria-labelledby="ops-approval" className="space-y-3" data-testid="ops-approval">
      <h2 id="ops-approval" className="text-lg font-semibold">
        {t("title")}
      </h2>
      <p className="max-w-prose">{t(on ? "on" : "off")}</p>
      {on ? (
        <ul className="space-y-2">
          {keys.map((key) => (
            <li key={key.id} className="rounded-lg border border-border p-3">
              <p className="font-medium">{key.name}</p>
              <p className="text-sm text-muted">
                {t("added", { when: format.day(key.addedAt) })} ·{" "}
                <span className="font-mono">{key.fingerprint}</span>
              </p>
            </li>
          ))}
        </ul>
      ) : null}
      {on && keys.length === 1 ? <p className="max-w-prose">{t("oneKey")}</p> : null}
      {on && keys.length === 0 ? <p className="max-w-prose">{t("noKeys")}</p> : null}
      <details>
        <summary className={openerClass}>{t("make")}</summary>
        <div className="mt-2 max-w-prose space-y-3">
          <p>{t("makeHelp")}</p>
          <noscript>{t("needsScript")}</noscript>
          <MakeApprovalKey
            product={productName()}
            texts={{
              make: t("makeNow"),
              failed: t("failed"),
              impossible: t("impossible"),
              line: t("line"),
              fingerprint: t("fingerprint"),
              copy: tForms("copyWhat", { what: t("lineName") }),
              copied: tAll("forms.copied"),
            }}
          />
          <p>{t("onServer")}</p>
          <Command>{ADD_KEY}</Command>
        </div>
      </details>
    </section>
  );
}

async function Release({
  release,
  from,
  canAsk,
  approval,
}: {
  release: ServerRelease;
  from: string;
  canAsk: boolean;
  approval: ServerUpdates["approval"];
}) {
  const [t, format] = await Promise.all([getTranslations("serverUpdates"), opsFormats()]);
  const { version, status, readyFrom, commit } = release;
  const urgent = status === "testing";
  return (
    <li className="space-y-2 rounded-lg border border-border p-3" data-testid="ops-release">
      <h4 className="font-semibold">{version}</h4>
      <p className="text-sm text-muted">
        {t("released", { when: format.day(release.releasedAt) })} ·{" "}
        {t("migrations", { count: release.migrations })}
        {commit ? (
          <>
            {" · "}
            <TextLink
              href={`${webConfig().SOURCE_URL.replace(/\/+$/, "")}/commit/${commit}`}
              rel="noopener"
            >
              {t("commit", { commit: commit.slice(0, 12) })}
            </TextLink>
          </>
        ) : null}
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
            {approval.on && commit ? (
              <>
                <p>{t("approval.before", { version, commit: commit.slice(0, 12) })}</p>
                <noscript>{t("approval.needsScript")}</noscript>
                <ApproveButton
                  version={version}
                  commit={commit}
                  keyIds={approval.keys.map((key) => key.id)}
                  label={t("approval.approve")}
                  failed={t("approval.failed")}
                  impossible={t("approval.impossible")}
                />
              </>
            ) : (
              <button type="submit" className={buttonClass}>
                {t("start")}
              </button>
            )}
          </ActionForm>
        </details>
      ) : null}
    </li>
  );
}
