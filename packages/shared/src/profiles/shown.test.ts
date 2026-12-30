// SPDX-License-Identifier: AGPL-3.0-only
// What every kind of group shows with every shipped profile (ADR 0093,
// decision 7). The tables here are the ones in docs/domain-model.md: a new
// kind, profile or function without a place in them fails.
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { GROUP_FUNCTIONS, GROUP_KINDS, type GroupKind } from "../domain/core.ts";
import {
  byAssignment,
  enabledActivityTools,
  firstKind,
  formSuits,
  inheritedProfile,
  isForMeetings,
  offeredKinds,
  playsMatches,
  proposedKind,
  roleSuits,
  SHIPPED_MATCH_FORMATS,
  SHIPPED_PROFILES,
  shippedProfile,
  SHOWN_FUNCTION_KEYS,
  shownFunctions,
  shows,
  usableActivityTools,
  withContents,
} from "../index.ts";

const ref = (key: string) => {
  const { content } = shippedProfile(key)!;
  return { reference: { key }, family: content.family };
};
/** What a group of the kind has when a section above it, or the club, has the profile. */
const below = (kind: GroupKind, key: string) => {
  const above = inheritedProfile(kind, ref(key), null).reference;
  expect(inheritedProfile(kind, null, ref(key)).reference).toEqual(above);
  return "key" in above ? above.key : "";
};
/** What a group shows whose profile is this one. */
const shown = (key: string) => {
  const { content } = shippedProfile(key)!;
  const tools = enabledActivityTools(content.tools, { key }, []);
  const functions = shownFunctions(content, { key }, []);
  const profile = { ...content, shows: functions };
  const first = firstKind(profile);
  return {
    member: content.words.member?.many ?? "Members",
    leader: content.words.leader?.many ?? "Leaders",
    first: first.profileKind ?? first.kind,
    kinds: offeredKinds(profile),
    tools: tools as string[],
    shows: functions as string[],
  };
};

const SPORTS = [
  "sport",
  "football",
  "floorball",
  "handball",
  "ice_hockey",
  "basketball",
  "volleyball",
];
const TEAM_LIKE = [...SPORTS, "choir", "orchestra", "music_teaching", "scout_troop"];

describe("which profile a group has", () => {
  // Nothing said anywhere: then the profile of the last column applies.
  const nothing: Record<GroupKind, [string, string]> = {
    section: ["general", "none"],
    team: ["sport", "none"],
    training_group: ["sport", "none"],
    age_group: ["sport", "none"],
    committee: ["committee", "kind"],
    board: ["board", "kind"],
    volunteers: ["working_group", "kind"],
    other: ["general", "none"],
    collection: ["general", "none"],
    occasion: ["general", "none"],
  };
  it.each(GROUP_KINDS)("%s: against every shipped profile above it or in the club", (kind) => {
    const [key, source] = nothing[kind];
    expect(inheritedProfile(kind, null, null)).toEqual({ reference: { key }, source });
    for (const p of SHIPPED_PROFILES) {
      const team = kind === "team" || kind === "training_group" || kind === "age_group";
      const expected =
        source === "kind" || (team && p.content.family === "association") ? key : p.key;
      expect(below(kind, p.key), p.key).toBe(expected);
    }
  });
  it("a team below a committee has the club's sport", () => {
    expect(inheritedProfile("team", ref("committee"), ref("volleyball"))).toEqual({
      reference: { key: "volleyball" },
      source: "club",
    });
  });
});

describe("what a profile's groups show", () => {
  const all = [...SHOWN_FUNCTION_KEYS];
  const association = {
    first: "meeting",
    kinds: ["meeting" as const, "other" as const],
    tools: [],
    shows: [],
  };
  const expected: Record<string, Partial<ReturnType<typeof shown>>> = {
    general: {
      member: "Members",
      leader: "People in charge",
      first: "get_together",
      kinds: ["meeting", "other"],
      tools: [],
      shows: ["parts", "programmes", "carpools", "duties", "consents"],
    },
    board: { member: "Board members", leader: "People in charge", ...association },
    committee: { member: "Committee members", leader: "People in charge", ...association },
    working_group: { member: "Members", ...association, shows: ["duties"] },
    ...Object.fromEntries(
      TEAM_LIKE.map((key) => [
        key,
        {
          first: "training",
          kinds: ["training", "match", "meeting", "other"],
          tools: shippedProfile(key)!.content.tools,
          shows: all,
        },
      ]),
    ),
  };
  it("every shipped profile has its place in the table", () => {
    expect(Object.keys(expected).sort()).toEqual(SHIPPED_PROFILES.map((p) => p.key).sort());
  });
  it.each(SHIPPED_PROFILES.map((p) => p.key))("%s", (key) => {
    expect(shown(key)).toMatchObject(expected[key]!);
  });

  it("the tables in docs/domain-model.md are these", () => {
    const keys = SHIPPED_PROFILES.map((p) => p.key);
    const line = (cells: readonly string[]) => `| ${cells.join(" | ")} |`;
    const table = (head: string[], rows: string[][]) =>
      [line(head), line(head.map(() => "---")), ...rows.map(line)].join("\n");
    const kinds = table(
      ["Kind", "nothing", ...keys],
      GROUP_KINDS.map((kind) => [kind, withNothing(kind), ...keys.map((k) => below(kind, k))]),
    );
    const profiles = table(
      ["Profile", "Members", "Leaders", "First activity", "Kinds", "Tools", "Functions"],
      keys.map((key) => {
        const s = shown(key);
        const functions = s.shows.length === all.length ? "all" : s.shows.join(", ") || "none";
        return [
          key,
          s.member,
          s.leader,
          s.first,
          s.kinds.join(", "),
          s.tools.join(", ") || "none",
          functions,
        ];
      }),
    );
    const doc = readFileSync(new URL("../../../../docs/domain-model.md", import.meta.url), "utf8")
      .replace(/ +\|/g, " |")
      .replace(/\| +/g, "| ")
      .replace(/-{3,}/g, "---");
    expect(doc).toContain(kinds);
    expect(doc).toContain(profiles);
  });
  const withNothing = (kind: GroupKind) => {
    const { reference } = inheritedProfile(kind, null, null);
    return "key" in reference ? reference.key : "";
  };
});

describe("which groups are offered the match calendar (ADR 0105)", () => {
  it("those of a team sport, of the shipped profiles", () => {
    const offered = SHIPPED_PROFILES.map((p) => p.key).filter((key) => playsMatches(shown(key)));
    expect(offered.sort()).toEqual([...SPORTS].sort());
  });
  it("not when the club has turned matches off, or every tool that documents them", () => {
    expect(playsMatches({ tools: ["score"], shows: [] })).toBe(false);
    expect(playsMatches({ tools: ["training_plans", "rules"], shows: ["matches"] })).toBe(false);
    expect(playsMatches({ tools: ["notes"], shows: ["matches"] })).toBe(true);
  });
  it("as before when the server has not said", () => {
    expect(playsMatches(null)).toBe(true);
    expect(playsMatches({})).toBe(true);
  });
});

describe("the club's switches and what there is", () => {
  const board = shippedProfile("board")!.content;
  const general = shippedProfile("general")!.content;
  const on = (tool: string, key: string | null = "board", enabled = true) => ({
    tool,
    profile: key === null ? null : { key },
    enabled,
  });

  it("a club turns a function on for one profile, or off for all", () => {
    expect(shownFunctions(board, { key: "board" }, [on("sizes")])).toEqual(["sizes"]);
    const football = shippedProfile("football")!.content;
    expect(shownFunctions(football, { key: "football" }, [on("sizes", null, false)])).not.toContain(
      "sizes",
    );
    expect(shownFunctions(board, { key: "board" }, [on("sizes", null)])).toEqual([]);
  });

  it("a club's own general profile from before shows all, a new one what it says", () => {
    const own = { ...general, name: "Schack" };
    expect(shownFunctions(own, { id: "x" }, [])).toEqual(SHOWN_FUNCTION_KEYS);
    expect(shownFunctions({ ...own, shows: [] }, { id: "x" }, [])).not.toContain("waitlist");
  });

  it("what has something in it is shown, also when it is turned off", () => {
    const off = [on("waitlist", "board", false)];
    const nothing = { tools: [], shows: [] };
    expect(withContents(nothing, ["waitlist"], board, { key: "board" }, off).shows).toEqual([
      "waitlist",
    ]);
    const matches = withContents(nothing, ["matches", "works"], board, { key: "board" }, []);
    expect(matches.shows).toEqual(["matches"]);
    expect(matches.tools).toEqual(expect.arrayContaining(["playing_time", "score", "repertoire"]));
    // The match can still be read; its tool was turned off by the club.
    const noScore = withContents(nothing, ["matches"], board, { key: "board" }, [
      on("score", "board", false),
    ]);
    expect(noScore.tools).not.toContain("score");
  });

  it("a tool that is only left out of the menus is not refused, one that is off is", () => {
    expect(usableActivityTools(board, { key: "board" }, [])).toContain("playing_time");
    expect(usableActivityTools(general, { key: "general" }, [on("notes", null, false)])).toEqual([
      "playing_time",
      "score",
      "training_plans",
    ]);
    const choir = shippedProfile("choir")!.content;
    expect(usableActivityTools(choir, { key: "choir" }, [])).not.toContain("playing_time");
  });
});

describe("what pages and the app ask", () => {
  const board = { ...shippedProfile("board")!.content, shows: [] };

  it("an API that says nothing shows all, as before", () => {
    expect(shows({ shows: undefined }, "waitlist")).toBe(true);
    expect(shows(null, "waitlist")).toBe(true);
    expect(shows(board, "waitlist")).toBe(false);
    expect(firstKind(null)).toEqual({ kind: "training", profileKind: null });
  });

  it("a board is proposed a meeting, whatever was only a proposal before", () => {
    const training = { kind: "training", profileKind: null } as const;
    const meeting = { kind: "meeting", profileKind: null } as const;
    expect(isForMeetings(board)).toBe(true);
    expect(proposedKind(board, null)).toEqual(meeting);
    expect(proposedKind(board, training)).toEqual(meeting);
    expect(proposedKind(board, { kind: "other", profileKind: null }).kind).toBe("other");
    const general = { ...shippedProfile("general")!.content, shows: [] };
    expect(isForMeetings(general)).toBe(false);
    expect(proposedKind(general, null)).toEqual({ kind: "other", profileKind: "get_together" });
    // What the group does is what it did last.
    expect(proposedKind(general, training)).toEqual(training);
  });

  it("no coach is chosen in a board; the club's own roles are", () => {
    const roles = GROUP_FUNCTIONS.filter((f) => roleSuits(board, { templateKey: f }));
    expect(roles).toEqual(["member", "other_leader"]);
    expect(roleSuits(board, { templateKey: null })).toBe(true);
    expect(roleSuits(board, { templateKey: "guest_player", guest: true })).toBe(false);
    expect(roleSuits(null, { templateKey: "head_coach" })).toBe(true);
  });

  it("members come by their assignment, those without one last", () => {
    const entries = [
      { id: 1, fieldValues: {} },
      { id: 2, fieldValues: { assignment: "secretary" } },
      { id: 3, fieldValues: { assignment: "chair" } },
      { id: 4 },
    ];
    expect(byAssignment(board, entries).map((e) => e.id)).toEqual([3, 2, 1, 4]);
    expect(byAssignment(shippedProfile("football")!.content, entries)).toEqual(entries);
  });

  it("a team that has not said its sport can play every form", () => {
    const forms = (source?: string) =>
      SHIPPED_MATCH_FORMATS.filter((f) =>
        formSuits({ family: "sport", sport: null, source }, f.format),
      ).length;
    expect(forms("none")).toBe(SHIPPED_MATCH_FORMATS.length);
    expect(forms("group")).toBe(0);
  });
});
