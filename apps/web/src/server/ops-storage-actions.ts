// SPDX-License-Identifier: AGPL-3.0-only
// The operators' limits for the pictures and films of training programmes (P3.38).
import { UpdateStorageSettingsSchema } from "@laganda/shared";

import type { FormAction } from "./form-action.ts";

/** "10 000" as people write it; an empty field is no zero. */
const whole = (form: FormData, name: string): number => {
  const value = form.get(name);
  const typed = typeof value === "string" ? value.replace(/\s/g, "") : "";
  return /^\d+$/.test(typed) ? Number(typed) : Number.NaN;
};

export const OPS_STORAGE_ACTIONS: Record<string, FormAction> = {
  "ops-storage-settings": {
    call: (form) => {
      const parsed = UpdateStorageSettingsSchema.safeParse({
        trainingFilmMb: whole(form, "trainingFilmMb"),
        trainingPersonMb: whole(form, "trainingPersonMb"),
        trainingTotalGb: whole(form, "trainingTotalGb"),
      });
      if (parsed.success) {
        return { path: "/api/v1/ops/storage", method: "PUT", body: parsed.data };
      }
      return {
        invalid: "invalid_input",
        fields: Object.fromEntries(
          parsed.error.issues.map((i) => [
            String(i.path[0]),
            i.code === "custom" ? "storage_person_below_film" : "invalid",
          ]),
        ),
      };
    },
    done: () => "/ops/storage?saved=1",
  },
};
