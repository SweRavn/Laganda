// SPDX-License-Identifier: AGPL-3.0-only
import { setProductName, SUPPORTED_LOCALES } from "@laganda/i18n";
import { NOTIFICATION_TYPE_NAMES, PRODUCT_NAME } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import {
  hashPushToken,
  message,
  openPushToken,
  renderNotice,
  sealPushToken,
  unsubscribeToken,
  verifyUnsubscribeToken,
} from "./notifications.ts";

const KEY = "notification-test-key-0123456789abcdef";
const ACCOUNT = "0199a000-0000-7000-8000-000000000001";

describe("unsubscribe tokens", () => {
  it("name the account and category and refuse anything changed", () => {
    const token = unsubscribeToken(KEY, ACCOUNT, "schedule");
    expect(verifyUnsubscribeToken(KEY, token)).toEqual({
      accountId: ACCOUNT,
      category: "schedule",
    });
    expect(verifyUnsubscribeToken(KEY, token.replace("schedule", "events"))).toBeNull();
    expect(verifyUnsubscribeToken("another-key-0123456789abcdefghijkl", token)).toBeNull();
    expect(verifyUnsubscribeToken(KEY, "nonsense")).toBeNull();
  });
});

describe("push tokens", () => {
  it("are sealed (different each time) and opened again; the hash is the lookup", () => {
    const token = "ExponentPushToken[abc123]";
    const a = sealPushToken(KEY, token);
    expect(a).not.toContain("abc123");
    expect(sealPushToken(KEY, token)).not.toBe(a);
    expect(openPushToken(KEY, a)).toBe(token);
    expect(() => openPushToken("another-key-0123456789abcdefghijkl", a)).toThrow();
    expect(hashPushToken(token)).toBe(hashPushToken(token));
  });
});

describe("notice texts", () => {
  it("say how long the money for running the installation lasts (D.1)", () => {
    const low = (params: object) =>
      renderNotice("sv", {
        type: "ops.costs.low",
        clubId: null,
        clubName: null,
        subjectType: "ops_costs",
        subjectId: null,
        params: { monthsLeft: 9, limitMonths: 6, limitMonth: "2027-06", ...params },
      });
    expect(low({ limitReached: false })).toEqual({
      title: "Pengarna till driften räcker i 9 månader",
      body: "Med dagens kostnader nås gränsen på 6 månader i juni 2027. Öppna sidan för att se vad som kostar.",
      link: "/ops/costs",
    });
    const reached = low({ monthsLeft: 0, limitMonth: null, limitReached: true });
    expect(reached.title).toBe("Pengarna till driften räcker i mindre än en månad");
    expect(reached.body).toMatch(/^Gränsen på 6 månader är nådd\./);
  });

  it("say how much of the room for training programmes is taken (P3.38)", () => {
    const low = (params: object) =>
      renderNotice("sv", {
        type: "ops.storage.low",
        clubId: null,
        clubName: null,
        subjectType: "ops_storage",
        subjectId: null,
        params: { ...params },
      });
    expect(low({ percent: 81, storageFull: false })).toEqual({
      title: "81 % av utrymmet för träningsprogrammens bilder och filmer är använt",
      body: "När det är fullt kan ingen lägga till fler. Öppna sidan för att se gränserna.",
      link: "/ops/storage",
    });
    expect(low({ percent: 103, storageFull: true }).title).toBe(
      "Utrymmet för träningsprogrammens bilder och filmer är fullt",
    );
  });

  it("say which secret was changed, and never more (P3.47)", () => {
    const changed = (secret: string, source: string) =>
      renderNotice("sv", {
        type: "ops.secret.changed",
        clubId: null,
        clubName: null,
        subjectType: "ops_secrets",
        subjectId: null,
        params: { secret, source, value: "never shown" },
      });
    expect(changed("RIKSBANK_API_KEY", "console")).toMatchObject({
      title: "Ändrat på servern: Riksbankens valutakurser",
      link: "/ops/secrets",
    });
    expect(changed("MAIL_SERVER", "env").body).toContain(".env");
    expect(JSON.stringify(changed("MAIL_SERVER", "console"))).not.toContain("never shown");
  });

  it("say that somebody wants to start a club, never which or who (ADR 0018)", () => {
    const notice = renderNotice("sv", {
      type: "ops.club.requested",
      clubId: null,
      clubName: null,
      subjectType: "ops_club_requests",
      subjectId: null,
      params: { title: "never shown" },
    });
    expect(notice).toMatchObject({
      title: "Någon vill starta en förening",
      link: "/ops/creation-requests",
    });
    expect(JSON.stringify(notice)).not.toContain("never shown");
  });

  it("say which function was turned on or off (P3.46)", () => {
    const changed = (feature: string, featureOn: boolean) =>
      renderNotice("sv", {
        type: "ops.feature.changed",
        clubId: null,
        clubName: null,
        subjectType: "ops_features",
        subjectId: null,
        params: { feature, featureOn },
      });
    expect(changed("my_training", true)).toEqual({
      title: "Min träning är på",
      body: "En operatör har ändrat vad som finns på servern. Öppna sidan för att se vem och när.",
      link: "/ops/features",
    });
    expect(changed("forum", false).title).toBe("Forum mellan föreningar är av");
  });

  it("render from the type and params in the locale, with the link", () => {
    const input = {
      type: "activity.cancelled",
      clubId: "0199a000-0000-7000-8001-000000000001",
      clubName: "SVK",
      subjectType: "activity",
      subjectId: "0199a000-0000-7000-8020-000000000001",
      params: {
        title: "Träning",
        group: "F2017",
        startsAt: "2026-11-03T16:30:00Z",
        timeZone: "Europe/Stockholm",
      },
    };
    const sv = renderNotice("sv", input);
    expect(sv.title).toMatch(/^Inställt: Träning .*17:30$/);
    expect(sv.body).toBe("SVK · F2017");
    expect(sv.link).toBe("/activities/0199a000-0000-7000-8020-000000000001");
    expect(renderNotice("en", input).title).toMatch(/^Cancelled: Träning/);
    expect(renderNotice("sv", { ...input, type: "something.new" }).title).toBe("Ny notis");
  });

  it("name the product as the installation does (PRODUCT_NAME, ADR 0071)", () => {
    // What push and the lock screen show when no club is named.
    setProductName("Testklubben");
    try {
      expect(message("sv", "notify.generic.title", {})).toBe("Testklubben");
      expect(message("sv", "notify.generic.body", {})).toBe("Ny notis från Testklubben");
    } finally {
      setProductName(PRODUCT_NAME);
    }
    expect(message("sv", "notify.generic.title", {})).toBe("Laganda");
  });

  it("never contain a person's name: every type renders in every language from params without names", () => {
    // The values a notice may hold; a name could only come from a placeholder these do not fill.
    const params = {
      title: "Träning",
      group: "F2017",
      place: "Hallen",
      startsAt: "2026-11-03T16:30:00Z",
      previousStartsAt: "2026-11-03T15:30:00Z",
      deadline: "2026-11-02T20:00:00Z",
      timeZone: "Europe/Stockholm",
      status: "approved",
      change: "time",
      kind: "parent",
      count: 3,
      imported: 3,
    };
    for (const locale of SUPPORTED_LOCALES) {
      for (const type of NOTIFICATION_TYPE_NAMES) {
        const text = renderNotice(locale, {
          type,
          clubId: "0199a000-0000-7000-8001-000000000001",
          clubName: "SVK",
          subjectType: "activity",
          subjectId: "0199a000-0000-7000-8020-000000000001",
          params,
        });
        expect(text.title, `${locale} ${type}`).not.toBe("");
        expect(`${text.title} ${text.body}`, `${locale} ${type}`).not.toMatch(/[{}]/);
      }
    }
  });
});
