// SPDX-License-Identifier: AGPL-3.0-only
// Problems and solutions where they happen (P3.45), as the server writes
// them: at a "?", at an error, and where "back" leads.

import { buildSolutions, readHelp, readSolutions } from "@laganda/help/build";
import { catalogues } from "@laganda/i18n";
import { createTranslator } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { built } = vi.hoisted((): { built: Record<string, unknown[]> } => ({ built: {} }));
vi.mock("@laganda/help/built-solutions", () => ({ default: built }));
vi.mock("next-intl/server", () => ({
  getLocale: () => Promise.resolve("sv"),
  getTranslations: () =>
    Promise.resolve(createTranslator({ locale: "sv", messages: catalogues.sv })),
}));
let path = "/";
vi.mock("../../server/data.ts", () => ({ currentPath: () => Promise.resolve(path) }));

const real = buildSolutions(readSolutions(), readHelp());
const use = (solutions: unknown[]) => {
  vi.resetModules();
  built.sv = solutions;
};
beforeEach(() => {
  path = "/";
  use(real.sv);
});

async function atError(code: string | undefined): Promise<string> {
  const { FormError } = await import("../form-error.tsx");
  return renderToStaticMarkup(await FormError({ code }));
}
async function atHelp(topic: "attendance.take" | "chat.mine" | "account.second-factor") {
  const { HelpButton } = await import("../help-button.tsx");
  return renderToStaticMarkup(await HelpButton({ topic }));
}

describe("an error", () => {
  it("leads to its solution", async () => {
    expect(await atError("item_changed")).toContain(
      'href="/help/sv/problems/someone-else-changed-it"',
    );
  });

  it("without a solution looks exactly as before", async () => {
    const before = await atError("respond_by_after_start");
    use([]);
    expect(await atError("respond_by_after_start")).toBe(before);
    expect(before).not.toMatch(/<a |problems/);
    expect(await atError(undefined)).toBe("");
  });

  it("with several leads to the list for its code", async () => {
    use([real.sv[0], real.sv[1]].map((s) => ({ ...s, errors: ["item_changed"] })));
    expect(await atError("item_changed")).toContain('href="/help/sv/problems?error=item_changed"');
  });

  it("of a marked field counts, and what an address made up does not", async () => {
    path = "/x?invalid=a&fields=file:document_too_large;name:%22%3E%3Cb%3E";
    const html = await atError("invalid_input");
    expect(html).toContain('href="/help/sv/problems/file-not-accepted"');
    expect(html).not.toContain("<b>");
    expect(await atError("<b>made_up")).not.toContain("made_up");
  });
});

describe("a '?'", () => {
  it("shows its common problems, at most three, and the way to all of them", async () => {
    use([1, 2, 3, 4].map((n) => ({ ...real.sv[0], id: `p-${n}`, topics: ["attendance.take"] })));
    const html = await atHelp("attendance.take");
    expect(html.match(/data-testid="help-problem"/g)).toHaveLength(3);
    expect(html).toContain('href="/help/sv/problems"');
    expect(html).toContain("Vanliga problem här");
    // A "?" may stand in a paragraph: nothing in it may end that.
    expect(html).not.toMatch(/<(div|p|ul|li|section)\b/);
  });

  it("looks as before where there is none", async () => {
    const before = await atHelp("chat.mine");
    use([]);
    expect(await atHelp("chat.mine")).toBe(before);
    expect(before).not.toContain("problems");
  });
});

describe("the list of an error in an address", () => {
  it("is known codes only", async () => {
    const { solutionsOfError } = await import("../../server/solutions.ts");
    expect(solutionsOfError("sv", "item_changed")?.map((s) => s.id)).toEqual([
      "someone-else-changed-it",
    ]);
    for (const code of ["made_up", "", undefined, ["item_changed"]])
      expect(solutionsOfError("sv", code)).toBeNull();
  });
});

describe("back to where one was", () => {
  it("is a page of this site outside the help, without its old error", async () => {
    const { pageBefore } = await import("./back.tsx");
    const of = (referrer: string) => pageBefore(referrer, "https://x.example");
    expect(of("https://x.example/clubs/1/roles?q=2&error=role_changed&invalid=a&fields=b:c")).toBe(
      "/clubs/1/roles?q=2",
    );
    expect(of("https://x.example/help/sv/chat")).toBeNull();
    expect(of("https://other.example/clubs/1")).toBeNull();
    expect(of("")).toBeNull();
  });
});
