// SPDX-License-Identifier: AGPL-3.0-only
// Keys to services outside and the mail server (P3.47, ADR 0108). What was typed
// goes to the API and nowhere else: none of these is in KEEP_VALUES_ACTIONS,
// and where they come back to says which secret it was, never more.
import {
  ConfirmMailSchema,
  MailServerSchema,
  OpsSecretParamsSchema,
  RestoreMailSchema,
  SetOpsSecretSchema,
} from "@laganda/shared";

import type { FormAction } from "./form-action.ts";

const PATH = "/api/v1/ops/secrets";
const nameOf = (form: FormData) => OpsSecretParamsSchema.safeParse({ name: form.get("name") });
const saved = (form: FormData) => {
  const { name } = OpsSecretParamsSchema.parse({ name: form.get("name") });
  return `/ops/secrets?saved=${name}#${name}`;
};
const mail = "/ops/secrets?saved=mail#mail";

export const OPS_SECRETS_ACTIONS: Record<string, FormAction> = {
  "ops-secret-set": {
    call: (form) => {
      const params = nameOf(form);
      if (!params.success) return null;
      const body = SetOpsSecretSchema.safeParse({ value: form.get("value") });
      if (!body.success) return { invalid: "invalid_input", fields: { value: "invalid" } };
      return { path: `${PATH}/${params.data.name}`, method: "PUT", body: body.data };
    },
    done: saved,
  },
  "ops-secret-env": {
    call: (form) => {
      const params = nameOf(form);
      return params.success ? { path: `${PATH}/${params.data.name}`, method: "DELETE" } : null;
    },
    done: saved,
  },
  "ops-mail-try": {
    call: (form) => {
      const field = (name: string) => form.get(name);
      const body = MailServerSchema.safeParse({
        host: field("host"),
        port: Number(field("port")),
        user: field("user"),
        password: field("password"),
        from: field("from"),
      });
      if (!body.success) {
        // Which fields, not what was in them.
        const fields = Object.fromEntries(
          body.error.issues.map((issue) => [String(issue.path[0]), "invalid"]),
        );
        return { invalid: "invalid_input", fields };
      }
      return { path: `${PATH}/mail/trial`, method: "POST", body: body.data };
    },
    done: () => "/ops/secrets#mail",
  },
  "ops-mail-confirm": {
    call: (form) => {
      const body = ConfirmMailSchema.safeParse({ code: form.get("code") });
      if (!body.success) return { invalid: "mail_code_wrong" };
      return { path: `${PATH}/mail/confirm`, method: "POST", body: body.data };
    },
    done: () => mail,
  },
  "ops-mail-restore": {
    call: (form) => {
      const body = RestoreMailSchema.safeParse({ to: form.get("to") });
      return body.success
        ? { path: `${PATH}/mail/restore`, method: "POST", body: body.data }
        : null;
    },
    done: () => mail,
  },
};
