// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { OPS_STORAGE_ACTIONS } from "./ops-storage-actions.ts";

const call = (values: Record<string, string>) => {
  const form = new FormData();
  const all = { trainingFilmMb: "25", trainingPersonMb: "250", trainingTotalGb: "50", ...values };
  for (const [name, value] of Object.entries(all)) form.append(name, value);
  return OPS_STORAGE_ACTIONS["ops-storage-settings"]!.call(form);
};

describe("the limits for pictures and films", () => {
  it("are sent as numbers", () => {
    expect(call({ trainingPersonMb: "1 000" })).toEqual({
      path: "/api/v1/ops/storage",
      method: "PUT",
      body: { trainingFilmMb: 25, trainingPersonMb: 1000, trainingTotalGb: 50 },
    });
  });

  it("say what is wrong at its field", () => {
    for (const value of ["", "0", "2,5", "många", "-3", "99999"]) {
      expect(call({ trainingTotalGb: value })).toMatchObject({
        fields: { trainingTotalGb: "invalid" },
      });
    }
    expect(call({ trainingFilmMb: "100", trainingPersonMb: "60" })).toMatchObject({
      fields: { trainingPersonMb: "storage_person_below_film" },
    });
  });
});
