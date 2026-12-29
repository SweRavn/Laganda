// SPDX-License-Identifier: AGPL-3.0-only
// The check before members are invoiced (P3.40, ADR 0102; docs/seed-data.md):
// SVK has set the limit to 40 per cent. The first generated F2017 player, who
// got a guardian after the training fee was invoiced, hardly ever comes (the
// attendance step), so Sara's preview for those who have come since then has
// one warning. She has asked the group's leaders and nobody has answered.
// After the cash desks step, which records the guardian.

import type { TenantContext } from "@laganda/db";

import { FeesService } from "../../modules/fees/index.ts";
import type { DemoStep } from "../environment.ts";
import { demoPayments } from "./payments.ts";

export const feeCheckDemoStep: DemoStep = {
  name: "fee-check",
  async run(env, _data, core) {
    const s = env.services;
    const sara: TenantContext = {
      actorKind: "person",
      personId: core.ids.get("sara")!,
      clubId: core.ids.get("svk")!,
      requestId: "seed:fee-check",
    };
    const player = core.generated.get("svk-f2017")?.[0];
    if (!player) throw new Error("fee check seed: no generated F2017 player");
    const fees = new FeesService(env.db, {
      accounting: s.accounting,
      payments: demoPayments(env),
    });
    await fees.saveSettings(sara, {
      bankAccount: { kind: "bankgiro", number: "5050-1055" },
      reminderFeeMinor: null,
      terms: "Medlemsavgiften betalas senast på förfallodagen. Frågor: kassören.",
      leaderView: true,
      attendanceLimitPercent: 40,
    });
    const plans = (await fees.plans(sara)).filter(
      (p) => p.kind === "training" || p.name.startsWith("Medlemsavgift"),
    );
    const run = await s.feeRuns.create(sara, {
      name: "Avgifter för nya i F2017",
      planIds: plans.map((p) => p.id),
      onDate: env.clock.now.toISOString().slice(0, 10),
    });
    await s.feeRuns.runJob(sara.clubId, run.id, true);
    await s.feeCheck.ask(sara, run.id, player);
  },
};
