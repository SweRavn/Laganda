// SPDX-License-Identifier: AGPL-3.0-only
// Keys to services outside and the mail server (P3.47, ADR 0108): whether each
// is set, from where and since when, and never anything of what it is. A field
// for a secret is always empty: it is made anew each time the page comes from
// the server, also after an error. And what cannot be changed here, with why.
import { randomUUID } from "node:crypto";

import { enumKey } from "@laganda/i18n";
import {
  isTypedSecret,
  MAIL_PORTS,
  type OpsMail,
  type OpsSecret,
  SECRET_STAYS_REASONS,
  SECRET_VARIABLES,
  type TypedSecret,
} from "@laganda/shared";
import { openerClass, TextLink } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { opsFormats, type OpsPageProps } from "../../../../components/ops.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { RefreshWhile } from "../../../../components/refresh-while.tsx";
import { webConfig } from "../../../../server/config.ts";
import { getOpsSecrets } from "../../../../server/data.ts";

export async function generateMetadata() {
  return { title: (await getTranslations())("opsSecrets.title") };
}

/** Never filled in, neither by us nor by the browser. */
function SecretInput({ name, label, ...rest }: { name: string; label: string; maxLength: number }) {
  return (
    <label className="block space-y-1">
      <span className="text-sm">{label}</span>
      <input
        key={randomUUID()}
        name={name}
        type="password"
        autoComplete="new-password"
        autoCapitalize="none"
        spellCheck={false}
        required
        className={inputClass}
        {...rest}
      />
    </label>
  );
}

/** Set or not, from where, since when and by whom: all there is to know. */
async function Facts({
  item,
  testId,
}: {
  item: Pick<OpsSecret, "set" | "source" | "changedAt" | "changedBy">;
  testId: string;
}) {
  const [t, format] = await Promise.all([getTranslations("opsSecrets.state"), opsFormats()]);
  const date = item.changedAt ? format.day(item.changedAt) : "";
  const name = item.changedBy;
  const changed =
    item.source === "console"
      ? name
        ? t("console", { name, date })
        : t("unnamed", { date })
      : !item.changedAt
        ? item.set
          ? t("env")
          : null
        : name
          ? t("backBy", { name, date })
          : t("backUnnamed", { date });
  return (
    <p className="text-sm" data-testid={testId}>
      <strong>{t(item.set ? "set" : "unset")}</strong>
      {changed ? <span className="text-muted">{` · ${changed}`}</span> : null}
    </p>
  );
}

async function Key({
  item,
  storable,
  saved,
}: {
  item: OpsSecret & { name: TypedSecret };
  storable: boolean;
  saved: boolean;
}) {
  const t = await getTranslations();
  const name = t(enumKey("opsSecrets.names", item.name));
  return (
    <li id={item.name} className="space-y-2 p-3" data-testid={`secret-${item.name}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h3 className="font-medium">{name}</h3>
        <Facts item={item} testId={`secret-${item.name}-state`} />
      </div>
      <p className="max-w-prose text-sm text-muted">
        {t(enumKey("opsSecrets.about", item.name))} <code className="text-xs">{item.name}</code>
      </p>
      {storable ? (
        <details>
          <summary className={openerClass} data-testid={`secret-${item.name}-open`}>
            {t(item.set ? "opsSecrets.keys.change" : "opsSecrets.keys.add")}
          </summary>
          <ActionForm action="ops-secret-set" className="mt-3 max-w-prose space-y-3">
            <input type="hidden" name="name" value={item.name} />
            <SecretInput
              name="value"
              label={t("opsSecrets.keys.valueFor", { name })}
              maxLength={1000}
            />
            <p className="text-sm text-muted">{t("opsSecrets.keys.check")}</p>
            <button type="submit" className={buttonClass}>
              {t("opsSecrets.keys.save")}
            </button>
          </ActionForm>
        </details>
      ) : null}
      {item.source === "console" ? (
        <ActionForm action="ops-secret-env" className="space-y-1">
          <input type="hidden" name="name" value={item.name} />
          <button
            type="submit"
            className={secondaryButtonClass}
            data-testid={`secret-${item.name}-env`}
          >
            {t("opsSecrets.keys.back")}
          </button>
          <p className="text-xs text-muted">{t("opsSecrets.keys.backHelp")}</p>
        </ActionForm>
      ) : null}
      {saved ? <Notice>{t("opsSecrets.saved")}</Notice> : null}
    </li>
  );
}

/** What became of the last trial, and the field for its code. */
async function Trial({ trial }: { trial: NonNullable<OpsMail["trial"]> }) {
  const [t, format] = await Promise.all([getTranslations(), opsFormats()]);
  if (trial.state === "sending") {
    return (
      <div role="status" className="space-y-1" data-testid="mail-sending">
        <p>{t("opsSecrets.mail.sending")}</p>
        <TextLink href="/ops/secrets#mail">{t("opsSecrets.mail.refresh")}</TextLink>
        <RefreshWhile />
      </div>
    );
  }
  if (trial.state === "failed") {
    return (
      <p role="status" className="rounded-md bg-protected-soft px-3 py-2" data-testid="mail-failed">
        {trial.failure === "code" ? null : <strong>{`${t("opsSecrets.mail.failed")} `}</strong>}
        {t(enumKey("opsSecrets.failure", trial.failure ?? "other"))}{" "}
        {t("opsSecrets.mail.unchanged")}
      </p>
    );
  }
  if (!trial.own) return <p>{t("opsSecrets.mail.sentOther")}</p>;
  return (
    <ActionForm action="ops-mail-confirm" className="max-w-prose space-y-3" testId="mail-confirm">
      <p>{t("opsSecrets.mail.sent", { time: format.time(trial.expiresAt) })}</p>
      <label className="block space-y-1">
        <span className="text-sm">{t("opsSecrets.mail.code")}</span>
        <input
          key={randomUUID()}
          name="code"
          required
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={12}
          className={inputClass}
        />
        <span className="block text-xs text-muted">
          {t("opsSecrets.mail.attempts", { count: trial.attemptsLeft })}
        </span>
      </label>
      <button type="submit" className={buttonClass}>
        {t("opsSecrets.mail.confirm")}
      </button>
    </ActionForm>
  );
}

/** The last change, where the host's service makes it: under way, or why it was not made. */
async function Change({ change }: { change: NonNullable<OpsMail["change"]> }) {
  const t = await getTranslations();
  if (change.state === "failed") {
    return (
      <p
        role="status"
        className="rounded-md bg-protected-soft px-3 py-2"
        data-testid="mail-not-changed"
      >
        <strong>{t("opsSecrets.mail.notChanged")}</strong>{" "}
        {t(enumKey("opsSecrets.notChanged", change.failure ?? "other"))}{" "}
        {t("opsSecrets.mail.unchanged")}
      </p>
    );
  }
  return (
    <div role="status" className="space-y-1" data-testid="mail-changing">
      <p>
        {t(change.state === "undoing" ? "opsSecrets.mail.takingBack" : "opsSecrets.mail.changing")}
      </p>
      <TextLink href="/ops/secrets#mail">{t("opsSecrets.mail.refresh")}</TextLink>
      <RefreshWhile />
    </div>
  );
}

async function MailForm({ again }: { again: boolean }) {
  const t = await getTranslations("opsSecrets.mail");
  const fields = [
    { name: "host", help: t("hostHelp"), type: "text", autoComplete: "off", maxLength: 253 },
    { name: "user", help: null, type: "text", autoComplete: "off", maxLength: 254 },
    { name: "from", help: t("fromHelp"), type: "email", autoComplete: "off", maxLength: 254 },
  ] as const;
  const field = ({ name, help, ...rest }: (typeof fields)[number]) => (
    <label className="block space-y-1">
      <span className="text-sm">{t(name)}</span>
      <input
        name={name}
        required
        autoCapitalize="none"
        spellCheck={false}
        className={inputClass}
        {...rest}
      />
      {help ? <span className="block text-xs text-muted">{help}</span> : null}
    </label>
  );
  return (
    <details>
      <summary className={openerClass} data-testid="mail-open">
        {t("open")}
      </summary>
      <ActionForm action="ops-mail-try" className="mt-3 max-w-prose space-y-3" testId="mail-form">
        <p className="text-sm">{t("how")}</p>
        {field(fields[0])}
        <label className="block space-y-1">
          <span className="text-sm">{t("port")}</span>
          <select name="port" defaultValue="587" className={inputClass}>
            {MAIL_PORTS.map((port) => (
              <option key={port} value={port}>
                {port}
              </option>
            ))}
          </select>
        </label>
        {field(fields[1])}
        <SecretInput name="password" label={t("password")} maxLength={512} />
        {field(fields[2])}
        <button type="submit" className={buttonClass}>
          {t("send")}
        </button>
        {again ? <p className="text-xs text-muted">{t("again")}</p> : null}
      </ActionForm>
    </details>
  );
}

async function Mail({ mail, saved }: { mail: OpsMail; saved: boolean }) {
  const [t, format] = await Promise.all([getTranslations(), opsFormats()]);
  const settled = mail.change === null || mail.change.state === "failed";
  const open = !mail.blocked && settled;
  const restore = (to: "previous" | "env", label: string, help: string) => (
    <ActionForm action="ops-mail-restore" className="space-y-1">
      <input type="hidden" name="to" value={to} />
      <p className="max-w-prose text-sm text-muted">{help}</p>
      <button type="submit" className={secondaryButtonClass} data-testid={`mail-${to}`}>
        {label}
      </button>
    </ActionForm>
  );
  return (
    <section id="mail" aria-labelledby="mail-title" className="space-y-2" data-testid="mail-server">
      <h2 id="mail-title" className="text-lg font-semibold">
        {t("opsSecrets.mail.title")}
      </h2>
      <div className="space-y-3 rounded-lg border border-border p-3">
        <Facts item={mail} testId="mail-state" />
        <p className="max-w-prose text-sm text-muted">{t("opsSecrets.mail.about")}</p>
        {mail.blocked ? (
          <p className="max-w-prose" data-testid="mail-blocked">
            <strong>{t("opsSecrets.blocked.title")}</strong>{" "}
            {t(enumKey("opsSecrets.blocked", mail.blocked))}
          </p>
        ) : null}
        {mail.change ? <Change change={mail.change} /> : null}
        {saved && !mail.change ? <Notice>{t("opsSecrets.mail.saved")}</Notice> : null}
        {open && mail.trial ? <Trial trial={mail.trial} /> : null}
        {open && mail.trial?.state !== "sending" ? <MailForm again={mail.trial !== null} /> : null}
        {open && mail.previousUntil
          ? restore(
              "previous",
              t("opsSecrets.mail.usePrevious"),
              t("opsSecrets.mail.previous", { date: format.day(mail.previousUntil) }),
            )
          : null}
        {open && mail.source === "console" ? (
          mail.env ? (
            restore("env", t("opsSecrets.mail.useEnv"), t("opsSecrets.mail.envHelp"))
          ) : (
            <p className="text-sm text-muted">{t("opsSecrets.mail.noEnv")}</p>
          )
        ) : null}
      </div>
    </section>
  );
}

const Names = ({ names }: { names: readonly string[] }) => (
  <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
    {names.map((name) => (
      <li key={name}>
        <code className="break-all">{name}</code>
      </li>
    ))}
  </ul>
);

/** The server's own, which it is to replace itself (part B), and those that stay there. */
async function NotHere() {
  const t = await getTranslations();
  const stays = Object.entries(SECRET_VARIABLES.stays);
  const runbook = `${webConfig().SOURCE_URL.replace(/\/+$/, "")}/blob/main/docs/operations/production.md`;
  return (
    <>
      <section aria-labelledby="replaced" className="space-y-2" data-testid="secrets-replaced">
        <h2 id="replaced" className="text-lg font-semibold">
          {t("opsSecrets.replaced.title")}
        </h2>
        <p className="max-w-prose">{t("opsSecrets.replaced.text")}</p>
        <details>
          <summary className={openerClass}>{t("opsSecrets.replaced.list")}</summary>
          <div className="mt-2">
            <Names names={SECRET_VARIABLES.replaced} />
          </div>
        </details>
      </section>
      <section aria-labelledby="stays" className="space-y-2" data-testid="secrets-stay">
        <h2 id="stays" className="text-lg font-semibold">
          {t("opsSecrets.stays.title")}
        </h2>
        <p className="max-w-prose">
          {t("opsSecrets.stays.text")}{" "}
          <TextLink href={runbook}>{t("opsSecrets.stays.runbook")}</TextLink>
        </p>
        <ul className="divide-y divide-border rounded-lg border border-border">
          {SECRET_STAYS_REASONS.map((reason) => (
            <li key={reason} className="space-y-1 p-3">
              <p className="max-w-prose text-sm">
                {t(enumKey("opsSecrets.stays.reasons", reason))}
              </p>
              <Names names={stays.filter(([, why]) => why === reason).map(([name]) => name)} />
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

export default async function OpsSecretsPage({ searchParams }: OpsPageProps) {
  const [query, t, secrets] = await Promise.all([searchParams, getTranslations(), getOpsSecrets()]);
  if (!secrets) forbidden();
  return (
    <div className="space-y-6" data-testid="ops-secrets">
      <PageHeading helpTopic="ops.secrets">{t("opsSecrets.title")}</PageHeading>
      <p className="max-w-prose">{t("opsSecrets.intro")}</p>
      <ul className="max-w-prose list-disc space-y-1 pl-5 text-sm">
        <li>{t("opsSecrets.rules.hidden")}</li>
        <li>{t("opsSecrets.rules.told")}</li>
        <li>{t("opsSecrets.rules.env")}</li>
      </ul>
      <FormError code={query.error} />
      {secrets.storable ? null : <p role="status">{t("opsSecrets.unstorable")}</p>}
      <Mail mail={secrets.mail} saved={query.saved === "mail"} />
      <section aria-labelledby="keys" className="space-y-2">
        <h2 id="keys" className="text-lg font-semibold">
          {t("opsSecrets.keys.title")}
        </h2>
        <ul className="divide-y divide-border rounded-lg border border-border">
          {secrets.items.map(({ name, ...item }) =>
            isTypedSecret(name) ? (
              <Key
                key={name}
                item={{ ...item, name }}
                storable={secrets.storable}
                saved={query.saved === name}
              />
            ) : null,
          )}
        </ul>
      </section>
      <NotHere />
    </div>
  );
}
