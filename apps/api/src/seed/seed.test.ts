// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { addDays } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { demoDataDir, loadDemoData } from "./demodata.ts";
import { Generator } from "./generator.ts";
import { resetRefusal, seedRefusal } from "./guard.ts";
import { hallCollisions, hallTimes } from "./hall.ts";
import { SeedClock } from "./time.ts";

describe("guard", () => {
  it("refuses production and the hosted service", () => {
    expect(seedRefusal({ NODE_ENV: "production" })).toMatch(/production/);
    expect(seedRefusal({ NODE_ENV: "development", DEPLOYMENT_MODE: "hosted" })).toMatch(/hosted/);
    expect(seedRefusal({ NODE_ENV: "development", DEPLOYMENT_MODE: "self_hosted" })).toBeNull();
  });

  it("resets only in development against a local or explicitly allowed host", () => {
    const dev = { NODE_ENV: "development" };
    expect(resetRefusal(dev, "postgresql://u:p@127.0.0.1:5432/laganda")).toBeNull();
    expect(resetRefusal(dev, "postgresql://u:p@localhost/laganda")).toBeNull();
    expect(resetRefusal({ NODE_ENV: "test" }, "postgresql://u:p@127.0.0.1/x")).toMatch(
      /development/,
    );
    expect(resetRefusal(dev, "postgresql://u:p@db.example.com/x")).toMatch(/SEED_ALLOW_HOST/);
    expect(
      resetRefusal(
        { ...dev, SEED_ALLOW_HOST: "db.example.com" },
        "postgresql://u:p@db.example.com/x",
      ),
    ).toBeNull();
    expect(resetRefusal({ NODE_ENV: "production" }, "postgresql://u:p@127.0.0.1/x")).toMatch(
      /production/,
    );
  });
});

describe("docs/demodata", () => {
  const data = loadDemoData();

  it("is valid and consistent", () => {
    expect(data.personas.length).toBeGreaterThanOrEqual(25);
    expect(data.clubs.map((c) => c.key)).toEqual([
      "svk",
      "ikn",
      "fil",
      "lbtk",
      "esk",
      "smf",
      "sjs",
    ]);
  });

  it("uses only .test email addresses", () => {
    const emails = [
      ...data.personas.flatMap((p) => (p.email ? [p.email] : [])),
      ...data.relationships.invitations.flatMap((i) => (i.kind === "email" ? [i.email] : [])),
    ];
    expect(emails.length).toBeGreaterThan(20);
    for (const email of emails) expect(email).toMatch(/@[a-z0-9.-]+\.test$/);
  });

  it("gives people without a login no email", () => {
    for (const p of data.personas.filter((x) => x.login === "none")) expect(p.email).toBeNull();
  });
});

describe("SeedClock", () => {
  const clock = new SeedClock(new Date("2026-10-21T12:00:00Z"));

  it("resolves relative times", () => {
    expect(clock.day("-6y")).toBe("2020-10-21");
    expect(clock.day("-14mo")).toBe("2025-08-21");
    expect(clock.day("+3d")).toBe("2026-10-24");
    expect(clock.past("now")).toBeUndefined();
  });

  it("computes birth dates that keep the age", () => {
    expect(clock.birthDate(9, "05-20")).toBe("2017-05-20");
    expect(clock.birthDate(9, "12-01")).toBe("2016-12-01");
    expect(clock.birthDate(10, "02-29")).toBe("2016-02-29");
    expect(clock.birthDate(9, "02-29")).toBe("2017-02-28");
  });

  it("counts days, years and ages where the clubs are, not in UTC", () => {
    // Ten past midnight on New Year's Day in Sweden: still December in UTC.
    const newYear = new SeedClock(new Date("2026-12-31T23:10:00Z"));
    expect(newYear.today).toBe("2027-01-01");
    expect(newYear.day("now")).toBe("2027-01-01");
    expect(newYear.days(-1)).toBe("2026-12-31");
    expect(newYear.year(0)).toBe(2027);
    expect(new Date(newYear.noon).toISOString()).toBe("2027-01-01T12:00:00.000Z");
    // Born on 1 January: nine today, not tomorrow.
    expect(newYear.birthDate(9, "01-01")).toBe("2018-01-01");
    expect(newYear.birthDate(9, "01-02")).toBe("2017-01-02");
    // Half past eleven the evening before: the old year everywhere.
    const eve = new SeedClock(new Date("2026-12-31T22:30:00Z"));
    expect([eve.today, eve.year(0)]).toEqual(["2026-12-31", 2026]);
    // Summer time: the day turns at 22:00 UTC.
    expect(new SeedClock(new Date("2027-06-30T22:30:00Z")).today).toBe("2027-07-01");
  });

  it("stays in the month when the day does not exist there", () => {
    const march = new SeedClock(new Date("2027-03-31T12:00:00Z"));
    expect(march.day("-1mo")).toBe("2027-02-28");
    expect(march.day("+1mo")).toBe("2027-04-30");
    expect(march.at("-1mo").toISOString()).toBe("2027-02-28T12:00:00.000Z");
    const leapDay = new SeedClock(new Date("2028-02-29T12:00:00Z"));
    expect(leapDay.day("-1y")).toBe("2027-02-28");
    expect(leapDay.day("-4y")).toBe("2024-02-29");
    expect(leapDay.birthDate(9, "02-29")).toBe("2019-02-28");
    expect(leapDay.birthDate(8, "02-29")).toBe("2020-02-29");
    expect(leapDay.birthDate(9, "03-01")).toBe("2018-03-01");
  });
});

describe("Strandvikens sporthall", () => {
  // Herr senior's home matches in the calendar link, whose first match is five days ahead.
  const feed = readFileSync(join(demoDataDir(), "feeds", "matcher-strandviken-herr.ics"), "utf8")
    .split("BEGIN:VEVENT")
    .slice(1)
    .filter((event) => event.includes("LOCATION:Strandvikens sporthall"))
    .map((event) => {
      const [, day, start] = /DTSTART:(\d{8})T(\d{4})/.exec(event)!;
      const [, end] = /DTEND:\d{8}T(\d{4})/.exec(event)!;
      const date = `${day!.slice(0, 4)}-${day!.slice(4, 6)}-${day!.slice(6)}`;
      const time = (t: string) => `${t.slice(0, 2)}:${t.slice(2)}`;
      return {
        days: 5 + Math.round((Date.parse(date) - Date.parse("2036-01-05")) / 86_400_000),
        start: time(start!),
        end: time(end!),
      };
    });

  // `pnpm db:reset` failed every Friday: the section's cleaning day, 23 days
  // ahead, was then on the Sunday when the floor is cleaned.
  it("has nothing in the way of anything else, whatever day the seed runs", () => {
    expect(feed).toHaveLength(3);
    const problems: string[] = [];
    // Two years with a leap day: every weekday in summer and winter time.
    for (let day = "2027-01-01"; day <= "2028-12-31"; day = addDays(day, 1)) {
      const pairs = hallCollisions(hallTimes(day, feed)).map(([a, b]) => [a.what, b.what].sort());
      // Two of F2017's ten Sundays are taken by the floor's cleaning, as the demo says.
      const meant = pairs.filter(
        ([a, b]) => a === "F2017's Sunday" && b === "the floor's cleaning",
      );
      if (meant.length !== 2 || pairs.length !== 2) {
        problems.push(`${day}: ${pairs.map((pair) => pair.join(" and ")).join("; ")}`);
      }
    }
    expect(problems).toEqual([]);
    // 731 days: 2.5 s here, 5.5 s on CI's machine with everything else.
  }, 30_000);
});

describe("Generator", () => {
  it("is deterministic", () => {
    const a = new Generator(1);
    const b = new Generator(1);
    expect([a.person("SE"), a.person("NO", "female")]).toEqual([
      b.person("SE"),
      b.person("NO", "female"),
    ]);
    expect(a.nextId()).toMatch(/^0199a000-0000-7000-8100-[0-9a-f]{12}$/);
  });
});
