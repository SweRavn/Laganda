// SPDX-License-Identifier: AGPL-3.0-only
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  ANDROID_PERMISSIONS,
  foundIn,
  manifestProblems,
  noticeProblems,
  PRIVACY_NOTICE,
  sectionsIn,
} from "./privacy-notice.ts";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const sections = sectionsIn(root);

describe("the privacy notice and what the code does", () => {
  it("knows of everything in the repository", () => {
    const found = foundIn(root);
    expect(Object.keys(found).sort()).toEqual(Object.keys(PRIVACY_NOTICE).sort());
    for (const [group, names] of Object.entries(found)) expect(names, group).not.toEqual([]);
    expect(noticeProblems(found, sections)).toEqual([]);
  });

  it("stops at something new, something gone and a section that does not exist", () => {
    const notice = { app: { "expo-image": "technical", "expo-old": ["phone"], x: ["nowhere"] } };
    const problems = noticeProblems(
      { app: ["expo-image", "expo-location", "x"] },
      new Set(["phone"]),
      notice,
    );
    expect(problems.map((problem) => problem.split(":").slice(0, 2).join(":"))).toEqual([
      "app: expo-location is new",
      "app: expo-old is gone",
      "app: x",
    ]);
  });

  it("points only to sections that every language has", () => {
    for (const where of Object.values(ANDROID_PERMISSIONS)) {
      if (typeof where === "string") continue;
      for (const section of where) expect(sections).toContain(section);
    }
  });
});

describe("what the built app asks for", () => {
  const asks = (...names: string[]) =>
    names.map((name) => `<uses-permission android:name="${name}" />`).join("\n");

  it("may be what is listed and the number on the icon", () => {
    expect(
      manifestProblems(
        asks(
          "android.permission.CAMERA",
          "com.huawei.android.launcher.permission.CHANGE_BADGE",
          "com.sonyericsson.home.permission.BROADCAST_BADGE",
          "org.example.app.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION",
        ),
      ),
    ).toEqual([]);
  });

  it("may not be more, whoever asked for it", () => {
    for (const name of [
      "android.permission.ACCESS_FINE_LOCATION",
      "android.permission.READ_CONTACTS",
      "com.google.android.gms.permission.AD_ID",
    ]) {
      expect(manifestProblems(asks("android.permission.CAMERA", name))[0]).toContain(name);
    }
    expect(
      manifestProblems(
        '<uses-permission-sdk-23\n android:maxSdkVersion="30" android:name="android.permission.BODY_SENSORS"/>',
      ),
    ).toHaveLength(1);
    expect(manifestProblems("<manifest/>")).toHaveLength(1);
    // React Native's error window belongs to the development app only.
    const window = asks("android.permission.SYSTEM_ALERT_WINDOW");
    expect(manifestProblems(window)).toHaveLength(1);
    expect(manifestProblems(window, true)).toEqual([]);
  });
});
