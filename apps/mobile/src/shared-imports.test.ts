// SPDX-License-Identifier: AGPL-3.0-only
// The bundle's imports from @laganda/shared go to the file that has the name
// (shared-imports.js): every value of the entry must be found, or the app
// would lack it.

import * as shared from "@laganda/shared";

const { rewriteSharedImports, sharedFiles } = jest.requireActual<{
  rewriteSharedImports: (source: string, filename: string) => string;
  sharedFiles: () => Map<string, string>;
}>("../shared-imports.js");

const FILE = `${__dirname}/example.tsx`;

it("knows the file of every value", () => {
  expect(Object.keys(shared).filter((name) => !sharedFiles().has(name))).toEqual([]);
});

it("sends each name to its file, keeps types as types and the lines", () => {
  const source = [
    "import {",
    "  type Club,",
    "  PRODUCT_NAME as NAME,",
    "  z,",
    '} from "@laganda/shared";',
    "export const a = <b>{NAME}</b>;",
  ].join("\n");
  const rewritten = rewriteSharedImports(source, FILE);
  expect(rewritten).toContain("import { PRODUCT_NAME as NAME } from ");
  expect(rewritten).toMatch(/import \{ z \} from ".*packages\/shared\/src\/zod\.ts";/);
  expect(rewritten).toContain('import type { Club } from "@laganda/shared";');
  expect(rewritten.split("\n")).toHaveLength(6);
});

it("leaves other files alone", () => {
  const types = 'import type { Club } from "@laganda/shared";';
  expect(rewriteSharedImports(types, FILE)).toBe(types);
});
