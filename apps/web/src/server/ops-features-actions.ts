// SPDX-License-Identifier: AGPL-3.0-only
// The installation's functions, on or off (P3.46, ADR 0107).
import { OpsFeatureParamsSchema, SetOpsFeatureSchema } from "@laganda/shared";

import type { FormAction } from "./form-action.ts";

export const OPS_FEATURES_ACTIONS: Record<string, FormAction> = {
  "ops-feature-choice": {
    call: (form) => {
      const params = OpsFeatureParamsSchema.safeParse({ feature: form.get("feature") });
      const body = SetOpsFeatureSchema.safeParse({
        choice: form.get("choice"),
        confirmed: form.get("confirmed") === "on",
      });
      if (!params.success || !body.success) return null;
      return {
        path: `/api/v1/ops/features/${params.data.feature}`,
        method: "PUT",
        body: body.data,
      };
    },
    done: (form) => {
      const { feature } = OpsFeatureParamsSchema.parse({ feature: form.get("feature") });
      return `/ops/features?saved=${feature}#${feature}`;
    },
  },
};
