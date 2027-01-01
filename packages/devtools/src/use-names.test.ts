// SPDX-License-Identifier: AGPL-3.0-only
// The closed lists behind the statistics of use (P3.48 part B, ADR 0109): the
// committed file is the source's, and holds nothing that is not a name in it.
import { readFileSync } from "node:fs";

import { STATISTICS_TOPIC } from "@laganda/shared";
import { beforeAll, expect, it } from "vitest";

import { namesIn, USE_NAMES_PATH, useNames, useNamesFile } from "./use-names.ts";

// Reads the whole source of the web and the app, once.
let names: ReturnType<typeof useNames>;
beforeAll(() => {
  names = useNames();
}, 120_000);

it("the committed lists are the source's: run `pnpm statistics:names`", () => {
  expect(readFileSync(USE_NAMES_PATH, "utf8") === useNamesFile(names)).toBe(true);
});

it("every function is a help topic, and none is the operators' own", () => {
  const { topics } = names;
  const help = readFileSync(new URL("../../help/src/topics.ts", import.meta.url), "utf8");
  expect(topics.length).toBeGreaterThan(100);
  expect(topics.filter((topic) => !help.includes(`  "${topic}": {`))).toEqual([]);
  expect(topics.filter((topic) => topic.startsWith("ops."))).toEqual([]);
  expect(topics.filter((topic) => !STATISTICS_TOPIC.test(topic))).toEqual([]);
});

it("names are those written out in the source, never one put together from data", () => {
  const { controls, topics } = namesIn(`
    function Part({ testId = "part-form", id, name, busy }) {
      const action = { key: "x", testID: "action-save", label: "Ring Maja" };
      return (
        <div data-testid={testId}>
          <PageHeading helpTopic="chat.mine">{name}</PageHeading>
          <button data-testid="save" aria-label="Spara" />
          <button data-testid={\`plain\`} />
          <button data-testid={busy ? "saving" : "saved"} />
          <button data-testid={busy && "waiting"} />
          <button data-testid={testId ?? "fallback"} />
          <button data-testid={\`row-\${id}\`} />
          <button data-testid={"row-" + id} />
          <button data-testid={name} id="not-a-name" />
          <Button testID="app-button" label="Maja" />
        </div>
      );
    }`);
  expect(controls.sort()).toEqual([
    "action-save",
    "app-button",
    "fallback",
    "part-form",
    "plain",
    "save",
    "saved",
    "saving",
    "waiting",
  ]);
  expect(topics).toEqual(["chat.mine"]);
});
