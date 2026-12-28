// SPDX-License-Identifier: AGPL-3.0-only
// Public interface of the budgets module (P3.10): club budgets, their
// versions and lines, the follow-up and the annual meeting's papers.
export { monthAfter, type Period, periodYears, wholeMonthsOf } from "./budget-periods.ts";
export { BudgetsModule } from "./budgets.module.ts";
export { BUDGET_PERSON_REFERENCES } from "./budgets.references.ts";
export { BudgetsService, type GroupOutcome, type OutcomeByGroup } from "./budgets.service.ts";
