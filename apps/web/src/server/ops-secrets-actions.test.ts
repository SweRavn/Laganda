// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { KEEP_VALUES_ACTIONS } from "./form-drafts.ts";
import { OPS_SECRETS_ACTIONS } from "./ops-secrets-actions.ts";

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.append(name, value);
  return data;
};
const call = (action: string, values: Record<string, string>) =>
  OPS_SECRETS_ACTIONS[action]!.call(form(values));
const server = {
  host: "mail.example.org",
  port: "587",
  user: "club",
  password: "planted",
  from: "club@example.org",
};

describe("the installation's secrets", () => {
  it("are sent to the API, and the way back only says which", () => {
    const values = { name: "RIKSBANK_API_KEY", value: "planted-key" };
    expect(call("ops-secret-set", values)).toEqual({
      path: "/api/v1/ops/secrets/RIKSBANK_API_KEY",
      method: "PUT",
      body: { value: "planted-key" },
    });
    expect(OPS_SECRETS_ACTIONS["ops-secret-set"]!.done(form(values), null)).toBe(
      "/ops/secrets?saved=RIKSBANK_API_KEY#RIKSBANK_API_KEY",
    );
    expect(call("ops-secret-env", values)).toMatchObject({ method: "DELETE" });
    expect(call("ops-secret-set", { ...values, name: "../clubs" })).toBeNull();
    expect(call("ops-mail-try", server)).toMatchObject({
      path: "/api/v1/ops/secrets/mail/trial",
      body: { ...server, port: 587 },
    });
    expect(call("ops-mail-confirm", { code: "1234 5678" })).toMatchObject({
      body: { code: "12345678" },
    });
    expect(call("ops-mail-restore", { to: "nowhere" })).toBeNull();
  });

  it("are never kept or repeated when the form is wrong", () => {
    const wrong = [
      call("ops-secret-set", { name: "EXPO_ACCESS_TOKEN", value: "planted with spaces" }),
      call("ops-mail-try", { ...server, host: "localhost", password: "planted\n" }),
    ];
    expect(wrong).toEqual([
      { invalid: "invalid_input", fields: { value: "invalid" } },
      { invalid: "invalid_input", fields: { host: "invalid", password: "invalid" } },
    ]);
    for (const action of Object.keys(OPS_SECRETS_ACTIONS)) {
      expect(KEEP_VALUES_ACTIONS.has(action)).toBe(false);
    }
  });
});
