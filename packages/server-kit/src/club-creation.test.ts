// SPDX-License-Identifier: AGPL-3.0-only
// The reading, the message and the clock are InstallationSettings', tested
// with the functions (features.test.ts).
import type { ClubCreationChoice, ClubCreationSetting } from "@laganda/shared";
import { afterEach, describe, expect, it, vi } from "vitest";

import { clubCreationFromEnv, InstallationClubCreation } from "./club-creation.ts";

const running: InstallationClubCreation[] = [];
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(running.splice(0).map((c) => c.stop()));
});
const process = (read: (() => Promise<ClubCreationSetting>) | null) => {
  const clubCreation = new InstallationClubCreation({ env: "open", read });
  running.push(clubCreation);
  return clubCreation;
};

describe("who may start a club", () => {
  it("is as CLUB_CREATION says, else the default of the deployment", () => {
    expect(clubCreationFromEnv({ DEPLOYMENT_MODE: "hosted" })).toBe("open");
    expect(clubCreationFromEnv({ DEPLOYMENT_MODE: "self_hosted" })).toBe("operators_only");
    expect(clubCreationFromEnv({ DEPLOYMENT_MODE: "hosted", CLUB_CREATION: "approval" })).toBe(
      "approval",
    );
  });

  it("is what the console says, and .env where it says nothing or there is no database", async () => {
    let choice: ClubCreationChoice = "approval";
    const clubCreation = process(() => Promise.resolve({ choice, minimumAge: 16 }));
    expect(clubCreation.minimumAge).toBe(18);
    await clubCreation.start();
    expect(clubCreation.minimumAge).toBe(16);
    expect(clubCreation.mode).toBe("approval");
    choice = "env";
    await clubCreation.changed();
    expect(clubCreation.mode).toBe("open");
    expect(process(null)).toMatchObject({ mode: "open", minimumAge: 18 });
  });

  it("is operators only until the database has answered, and then the last known", async () => {
    vi.useFakeTimers();
    let reachable = false;
    const clubCreation = process(() =>
      reachable
        ? Promise.resolve<ClubCreationSetting>({ choice: "env", minimumAge: 18 })
        : Promise.reject(new Error("no")),
    );
    expect(clubCreation.mode).toBe("operators_only");
    await clubCreation.start();
    expect(clubCreation.mode).toBe("operators_only");
    reachable = true;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(clubCreation.mode).toBe("open");
    reachable = false;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(clubCreation.mode).toBe("open");
  });
});
