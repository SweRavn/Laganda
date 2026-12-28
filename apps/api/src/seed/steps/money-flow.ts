// SPDX-License-Identifier: AGPL-3.0-only
// Demo of "Where the money goes" (D.2, ADR 0083; docs/seed-data.md): SVK
// shows last year, which the annual meeting adopted, to every member, with
// the shared costs divided by members and a comment by Sara; Herr senior has
// four members and is shown with its section. FIL shows its board only. IKN
// has chosen nothing. The figures are the accounting step's.

import { sql, type TenantContext } from "@laganda/db";

import { MoneyFlowService } from "../../modules/money-flow/index.ts";
import type { DemoStep } from "../environment.ts";

export const moneyFlowDemoStep: DemoStep = {
  name: "money flow",
  async run(env, _data, core) {
    const as = (persona: string, club: string): TenantContext => ({
      actorKind: "person",
      personId: core.ids.get(persona)!,
      clubId: core.ids.get(club)!,
      requestId: "seed:money-flow",
    });
    // Choosing reads no figures.
    const moneyFlow = new MoneyFlowService(env.db, {
      accounting: env.services.accounting,
      budgets: { outcomeByGroupInTx: () => Promise.reject(new Error("no figures in the seed")) },
    });
    const sara = as("sara", "svk");
    await moneyFlow.saveSettings(sara, {
      sharing: "members",
      comment:
        "Barnens och ungdomarnas avgifter och Höstcupen täckte en del av seniorernas halltider förra året. Årsmötet bestämde det för att ungdomarna ska ha ett seniorlag att växa in i.",
    });
    await env.db.withTenant(sara, async (tx) => {
      // The seniors' hall hours are the section's (it came after the books).
      await tx.execute(sql`
        UPDATE public.accounting_objects o SET parent_id = s.id
        FROM public.accounting_objects s
        WHERE o.club_id = app.current_club_id() AND o.code = 'SENIOR' AND o.group_id IS NULL
          AND s.club_id = o.club_id AND s.group_id = ${core.ids.get("svk-section")!}::uuid`);
      // The board was told long ago.
      await tx.execute(sql`
        UPDATE public.money_flow_settings SET visible_from = current_date - 200
        WHERE club_id = app.current_club_id()`);
    });
    await moneyFlow.saveSettings(as("kari", "fil"), { audience: "board" });
  },
};
