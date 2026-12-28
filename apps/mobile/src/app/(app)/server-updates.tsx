// SPDX-License-Identifier: AGPL-3.0-only
// Updates of the server (P3.26 part E, ADR 0084), for the operators who look
// after it: what it and the test server run, and the button for a newer
// release. The server is away for a moment while it changes version.
import { ApiError } from "@laganda/api-client";
import { enumKey } from "@laganda/i18n";
import { useState } from "react";
import { useTranslations } from "use-intl";

import type { Schemas } from "../../api/queries.ts";
import {
  useRequestServerUpdate,
  useServerUpdates,
  useTestServerVersion,
} from "../../api/server-updates.ts";
import { DataAge } from "../../components/data-age.tsx";
import { ErrorView } from "../../components/error-view.tsx";
import { FormError, formErrorsOf, TextField, useOnline } from "../../components/form.tsx";
import { ActionError } from "../../components/step-up.tsx";
import {
  Banner,
  Body,
  Button,
  LinkButton,
  Loading,
  Muted,
  Screen,
  Section,
} from "../../components/ui.tsx";
import { useFormatter } from "../../i18n/use-formatter.ts";

type Updates = Schemas["ServerUpdates"];

function useTime() {
  const format = useFormatter();
  return (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short" });
}

export default function ServerUpdatesScreen() {
  const t = useTranslations("serverUpdates");
  const common = useTranslations("common");
  const updates = useServerUpdates();
  const test = useTestServerVersion();
  const time = useTime();
  const u = updates.data;
  // Not an operator (any more): nothing that was read before is shown.
  const refused = updates.error instanceof ApiError && updates.error.status === 403;
  if (!u || refused) {
    if (updates.isError)
      return (
        <Screen>
          <ErrorView error={updates.error} onRetry={() => void updates.refetch()} />
        </Screen>
      );
    return <Loading label={common("loading")} />;
  }
  const { host, server, releases, request } = u;
  const open = request !== null && request.finishedAt === null;
  return (
    <Screen
      refreshing={updates.isRefetching && !open}
      onRefresh={() => {
        void updates.refetch();
        void test.refetch();
      }}
      testID="server-updates"
    >
      {open && updates.isError ? (
        <Banner>{t("away")}</Banner>
      ) : (
        <DataAge updatedAt={updates.dataUpdatedAt} />
      )}
      {!host.answers ? (
        <Muted testID="updates-off">{t("notAsked")}</Muted>
      ) : host.onHold ? (
        <Muted testID="updates-off">{t("onHold")}</Muted>
      ) : null}

      <Section title={t("server")}>
        <Body>{t("runs", { version: server.version })}</Body>
        {server.updatedAt ? <Muted>{t("updated", { when: time(server.updatedAt) })}</Muted> : null}
        <LastUpdate last={server.last} />
      </Section>
      <TestServer seen={u.testServer} now={test.data} />

      {request ? <Request request={request} /> : null}

      <Section title={t("newer")}>
        {releases.length === 0 ? <Muted>{t("none")}</Muted> : null}
        {releases.map((release) => (
          <Release
            key={release.version}
            release={release}
            from={server.version}
            canAsk={host.answers && !host.onHold && !open}
          />
        ))}
      </Section>
    </Screen>
  );
}

function LastUpdate({
  last,
}: {
  last: { version: string; result: string; finishedAt: string } | null;
}) {
  const t = useTranslations("serverUpdates");
  const time = useTime();
  if (!last || last.result === "ok") return null;
  return (
    <Body>
      {t(last.result === "rolled_back" ? "last.rolled_back" : "last.failed", {
        version: last.version,
        when: time(last.finishedAt),
      })}
    </Body>
  );
}

/** What it says itself, now; else what the server saw when it last asked. */
function TestServer({
  seen,
  now,
}: {
  seen: Updates["testServer"];
  now: { version: string } | false | null | undefined;
}) {
  const t = useTranslations("serverUpdates");
  const time = useTime();
  const version = now ? now.version : now === false || !seen?.answers ? null : seen.version;
  return (
    <Section title={t("testServer")}>
      {version ? (
        <Body testID="test-server-version">{t("runs", { version })}</Body>
      ) : !seen && now === null ? (
        <Muted>{t("noTestServer")}</Muted>
      ) : (
        <Body testID="test-server-silent">
          {[t("noAnswer"), seen?.version ? t("lastRan", { version: seen.version }) : null]
            .filter(Boolean)
            .join(" ")}
        </Body>
      )}
      {version && seen?.updatedAt && seen.version === version ? (
        <Muted>{t("updated", { when: time(seen.updatedAt) })}</Muted>
      ) : null}
      <LastUpdate last={seen?.last ?? null} />
    </Section>
  );
}

function Request({ request }: { request: NonNullable<Updates["request"]> }) {
  const t = useTranslations();
  const state =
    request.state === "running" && request.step
      ? enumKey("serverUpdates.steps", request.step)
      : enumKey("serverUpdates.states", request.state);
  return (
    <Section title={t("serverUpdates.request", { version: request.version })}>
      <Body testID="update-request">
        {[t(state), request.refusal ? t(enumKey("serverUpdates.refusals", request.refusal)) : null]
          .filter(Boolean)
          .join(" ")}
      </Body>
    </Section>
  );
}

function Release({
  release,
  from,
  canAsk,
}: {
  release: Schemas["ServerRelease"];
  from: string;
  canAsk: boolean;
}) {
  const t = useTranslations("serverUpdates");
  const common = useTranslations("mobile");
  const format = useFormatter();
  const time = useTime();
  const online = useOnline();
  const ask = useRequestServerUpdate();
  const { version, status, readyFrom } = release;
  const urgent = status === "testing";
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState(urgent ? "" : t("ordinary"));
  const send = () =>
    ask.mutate({ version, urgent, reason: reason.trim() }, { onSuccess: () => setOpen(false) });
  return (
    <Section title={version}>
      <Muted>
        {[
          t("released", {
            when: format.dateTime(new Date(release.releasedAt), { dateStyle: "medium" }),
          }),
          t("migrations", { count: release.migrations }),
        ].join(" · ")}
      </Muted>
      {release.notes ? <Body>{release.notes}</Body> : null}
      {release.large ? <Body style={{ fontWeight: "700" }}>{t("large")}</Body> : null}
      <Muted testID={`status-${version}`}>
        {status === "ready"
          ? t("status.ready")
          : status === "unsigned"
            ? t("status.unsigned")
            : readyFrom
              ? t("status.testing", { when: time(readyFrom) })
              : t("status.untested")}
      </Muted>
      {!canAsk || (status !== "ready" && !urgent) ? null : !open ? (
        <LinkButton
          label={urgent ? t("chooseUrgent", { version }) : t("choose", { version })}
          onPress={() => setOpen(true)}
          testID={`choose-${version}`}
        />
      ) : (
        <>
          <Body>{t("change", { from, to: version })}</Body>
          {urgent ? <Body>{t("urgentHelp")}</Body> : null}
          <TextField
            label={t("reason")}
            hint={t("reasonHelp")}
            name="reason"
            value={reason}
            onChange={setReason}
            maxLength={1000}
          />
          <Button
            label={t("start")}
            onPress={send}
            busy={ask.isPending}
            disabled={!online || reason.trim().length < 5}
            testID={`start-${version}`}
          />
          <LinkButton label={common("cancel")} onPress={() => setOpen(false)} />
          <ActionError error={ask.error} retry={send}>
            <FormError errors={formErrorsOf(ask.error)} />
          </ActionError>
        </>
      )}
    </Section>
  );
}
