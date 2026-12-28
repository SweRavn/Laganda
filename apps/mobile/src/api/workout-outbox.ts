// SPDX-License-Identifier: AGPL-3.0-only
// An own workout (P3.25) on its way out of the outbox (outbox.ts).

import type { ApiClient, components } from "@laganda/api-client";

export interface WorkoutWrite {
  kind: "workout";
  workout: components["schemas"]["AddWorkoutRequest"];
}

/** Sends a workout (also when the outbox replays it: the server knows its `clientId`). */
export async function sendWorkout(
  api: ApiClient,
  write: WorkoutWrite & { key: string },
): Promise<unknown> {
  const sent = await api.POST("/api/v1/me/workouts", {
    headers: { "idempotency-key": write.key },
    body: write.workout,
  });
  return sent.data;
}
