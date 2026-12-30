// SPDX-License-Identifier: AGPL-3.0-only
// The copy of a plan that the person takes along (ADR 0103 decision 11): plain
// text in the reader's language. Nobody is named: "Du", "Vårdnadshavare",
// "Ledare".
import { enumKey, format, type Locale, translate } from "@laganda/i18n";

import type { OpenedMessage } from "../chat/index.ts";
import type { FollowupView, GoalView } from "./development-plans.service.ts";

export function planFile(
  locale: Locale,
  plan: {
    createdAt: Date;
    goals: readonly GoalView[];
    followups: readonly FollowupView[];
    conversation: readonly OpenedMessage[];
  },
  person: { readsOwn: boolean },
): string {
  const t = (key: "title" | "you" | "goals" | "practice" | "followups" | "conversation" | "none") =>
    translate(locale, `developmentPlanFile.${key}`);
  const day = (date: Date) => date.toISOString().slice(0, 10);
  const who = (as: string) =>
    as === "person" && person.readsOwn
      ? t("you")
      : translate(locale, enumKey("developmentPlanFile.as", as));
  const lines = [
    t("title"),
    "",
    format(locale, "developmentPlanFile.started", { day: day(plan.createdAt) }),
    "",
    t("goals"),
  ];
  for (const goal of plan.goals) {
    const status = translate(locale, enumKey("developmentPlanFile.status", goal.status));
    lines.push("", `${status} (${who(goal.proposedAs)}, ${day(goal.createdAt)})`, goal.text);
    if (goal.practice) lines.push(t("practice"), goal.practice);
    for (const { title } of [...goal.exercises, ...goal.programmes]) {
      if (title) lines.push(`- ${title}`);
    }
    for (const { title, composer } of goal.works) {
      lines.push(`- ${[title, composer].filter(Boolean).join(", ")}`);
    }
    for (const { name } of goal.badges) lines.push(`- ${name}`);
  }
  if (plan.goals.length === 0) lines.push("", t("none"));
  lines.push("", t("followups"));
  for (const f of plan.followups) lines.push("", `${f.day}, ${who(f.writtenAs)}`, f.text);
  if (plan.followups.length === 0) lines.push("", t("none"));
  lines.push("", t("conversation"));
  for (const m of plan.conversation) lines.push("", `${day(m.createdAt)}, ${who(m.as)}`, m.text);
  if (plan.conversation.length === 0) lines.push("", t("none"));
  return `${lines.join("\n")}\n`;
}
