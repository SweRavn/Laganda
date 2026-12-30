// SPDX-License-Identifier: AGPL-3.0-only
// Problems and solutions where they happen (P3.45, ADR 0106): rows of them,
// and "Så löser du det" at an error. Nothing at all where there is none.

import { type HelpIndexSolution, placeForError, solutionPlace } from "@laganda/help";
import { router } from "expo-router";
import { useLocale, useTranslations } from "use-intl";

import { keptSolutions } from "../cache/solutions.ts";
import { helpHref } from "./help-href.ts";
import { Body, LinkButton, Row, Section } from "./ui.tsx";

export const useSolutions = (): HelpIndexSolution[] => keptSolutions(useLocale());

export function SolutionRows({
  title,
  solutions,
  testID,
}: {
  title: string;
  solutions: readonly Pick<HelpIndexSolution, "id" | "title">[];
  testID: string;
}) {
  if (solutions.length === 0) return null;
  return (
    <Section title={title} testID={testID}>
      {solutions.map((s, i) => (
        <Row
          key={s.id}
          onPress={() => router.push(helpHref(solutionPlace(s.id)))}
          last={i === solutions.length - 1}
          testID={`solution-${s.id}`}
        >
          <Body>{s.title}</Body>
        </Row>
      ))}
    </Section>
  );
}

/** Beside an error's text, when one of its codes has a solution. */
export function SolutionLink({ codes }: { codes: readonly string[] }) {
  const t = useTranslations();
  const place = placeForError(useSolutions(), codes);
  return place ? (
    <LinkButton
      label={t("help.problems.solve")}
      onPress={() => router.push(helpHref(place))}
      testID="error-solution"
    />
  ) : null;
}
