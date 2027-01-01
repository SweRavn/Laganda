// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { encryptField } from "./crypto.ts";
import {
  InstallationSecrets,
  keyringFrom,
  type SealedValue,
  secretAad,
  secretsFromEnv,
} from "./installation-secrets.ts";

const keyring = keyringFrom({
  ENCRYPTION_MASTER_KEYS: `m1:${Buffer.alloc(32, 7).toString("base64")}`,
  BLIND_INDEX_KEY: Buffer.alloc(32, 9).toString("base64"),
})!;
const KEY_ID = "0198a000-0000-7000-8000-000000000001";
const data = keyring.generateDataKey(KEY_ID);
const sealed = (
  name: "RIKSBANK_API_KEY" | "MAIL_SERVER",
  id: string,
  value: string,
): SealedValue => ({
  id,
  name,
  sealed: encryptField(data.key, KEY_ID, value, secretAad(name, id)),
  keyId: KEY_ID,
  wrappedKey: data.wrapped,
});
const server = {
  host: "mail.example.org",
  port: 587,
  user: "u",
  password: "planted",
  from: "club@example.org",
};

function secrets(read: () => Promise<SealedValue[]>) {
  const logged: [object, string][] = [];
  const log = (fields: object, message: string) => void logged.push([fields, message]);
  const service = new InstallationSecrets({
    env: secretsFromEnv({
      RIKSBANK_API_KEY: "from-env",
      EXPO_ACCESS_TOKEN: "",
      SMTP_URL: "smtp://mail.test",
      MAIL_FROM_ADDRESS: "env@example.org",
    }),
    keyring,
    read,
    logger: { info: log, warn: log },
  });
  return { service, logged };
}

describe("the installation's secrets", () => {
  it("are `.env`'s until something is typed in, and again when it is taken back", async () => {
    let stored: SealedValue[] = [];
    const { service } = secrets(() => Promise.resolve(stored));
    await service.refresh();
    expect(service.get("RIKSBANK_API_KEY")).toBe("from-env");
    expect(service.get("EXPO_ACCESS_TOKEN")).toBeUndefined();
    expect(service.mail()).toMatchObject({ from: "env", sender: "env@example.org" });
    stored = [
      sealed("RIKSBANK_API_KEY", "a", "typed in"),
      sealed("MAIL_SERVER", "b", JSON.stringify(server)),
      { ...sealed("RIKSBANK_API_KEY", "c", "x"), name: "OF_A_LATER_VERSION" },
    ];
    await service.refresh();
    expect(service.get("RIKSBANK_API_KEY")).toBe("typed in");
    const mail = service.mail();
    expect(mail).toEqual({ from: "console", server, sender: server.from });
    await service.refresh();
    expect(service.mail()).toBe(mail);
    stored = [];
    await service.refresh();
    expect(service.get("RIKSBANK_API_KEY")).toBe("from-env");
    expect(service.mail()).toMatchObject({ from: "env" });
  });

  it("are the last known without the database or when one cannot be opened, and only their names are logged", async () => {
    let read: () => Promise<SealedValue[]> = () =>
      Promise.resolve([sealed("RIKSBANK_API_KEY", "a", "typed in")]);
    const { service, logged } = secrets(() => read());
    await service.refresh();
    read = () => Promise.reject(new Error("typed in: no connection"));
    await service.refresh();
    expect(service.get("RIKSBANK_API_KEY")).toBe("typed in");
    // Sealed for another row, and settings that are none.
    const broken = [
      { ...sealed("RIKSBANK_API_KEY", "a", "second"), id: "b" },
      sealed("MAIL_SERVER", "c", JSON.stringify({ ...server, host: "typed in" })),
    ];
    read = () => Promise.resolve(broken);
    await service.refresh();
    await service.refresh();
    expect(service.get("RIKSBANK_API_KEY")).toBe("typed in");
    expect(service.mail()).toMatchObject({ from: "env" });
    const warnings = logged.filter(([, m]) => m.includes("could not open"));
    // Each once, not every 20 seconds.
    expect(warnings).toEqual([
      [{ variable: "RIKSBANK_API_KEY", uses: "last_known" }, expect.any(String)],
      [{ variable: "MAIL_SERVER", uses: "env" }, expect.any(String)],
    ]);
    expect(JSON.stringify(logged)).not.toMatch(/typed in|second|planted|v1\./);
  });
});
