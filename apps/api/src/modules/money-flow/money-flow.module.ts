// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { AccountingModule, AccountingService } from "../accounting/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { BudgetsModule, BudgetsService } from "../budgets/index.ts";
import { MoneyFlowController } from "./money-flow.controller.ts";
import { MoneyFlowService } from "./money-flow.service.ts";

@Module({
  imports: [AuthorizationModule, AccountingModule, BudgetsModule],
  controllers: [MoneyFlowController],
  providers: [
    {
      provide: MoneyFlowService,
      inject: [DATABASE, AccountingService, BudgetsService],
      useFactory: (db: OptionalDatabase, accounting: AccountingService, budgets: BudgetsService) =>
        new MoneyFlowService(requireDatabase(db), { accounting, budgets }),
    },
  ],
  exports: [MoneyFlowService],
})
export class MoneyFlowModule {}
