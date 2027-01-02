// SPDX-License-Identifier: AGPL-3.0-only
// "Min träning" (P3.25, ADR 0082) in the app: a week or a month of own
// workouts and the clubs' sessions, mine or my child's. Cached like the rest
// (ADR 0040), and the week before is fetched while one looks at this one. A
// new workout goes to the outbox (outbox.ts) and is in the list at once, so
// writing it never waits for the network; the same `clientId` is never saved
// twice. Changing, deleting and the consent need a connection.

import type { ApiClient } from "@laganda/api-client";
import { trainingPeriod, zonedTime } from "@laganda/shared";
import {
  onlineManager,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect } from "react";

import { dropWorkoutDrafts } from "../cache/account-cache.ts";
import { PREFETCH_FRESH_MS } from "../state/prefetch.ts";
import { useSession } from "../state/session.tsx";
import { offersQuery } from "./given-programmes.ts";
import { forgetProgrammesOf } from "./programme-outbox.ts";
import { data, type Schemas, useScope } from "./queries.ts";
import { forgetDevelopment } from "./training-development.ts";
import { trainingTipsQuery } from "./workout-sharing.ts";

export type MyTraining = Schemas["MyTraining"];
export type Workout = Schemas["Workout"];
export type WorkoutDraft = Schemas["UpdateWorkoutRequest"];
export type TrainingUnit = "week" | "month";

type Scope = readonly [string | null, string | null];

function trainingQuery(
  api: ApiClient,
  scope: Scope,
  period: { from: string; to: string },
  timeZone: string,
  /** Null: one's own. */
  personId: string | null,
) {
  const at = (day: string) => zonedTime(day, "00:00", timeZone)!.toISOString();
  return {
    queryKey: ["myTraining", personId ?? "me", period.from, period.to, timeZone, ...scope],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/me/training", {
          params: {
            query: {
              from: at(period.from),
              to: at(period.to),
              ...(personId ? { personId } : {}),
            },
          },
        }),
      ),
  };
}

function exercisesQuery(api: ApiClient, scope: Scope, personId: string | null) {
  return {
    queryKey: ["myTraining", "exercises", personId ?? "me", ...scope],
    queryFn: async () =>
      data(
        await api.GET("/api/v1/me/exercises", {
          params: { query: personId ? { personId } : {} },
        }),
      ),
  };
}

/** What one has done at the gym, with the last time (part C). Null: one's own. */
export function useMyExercises(personId: string | null) {
  const { api } = useSession();
  return useQuery(exercisesQuery(api, useScope(), personId));
}

/** The times one exercise was done, newest first. */
export function useExerciseProgress(exerciseId: string, personId: string | null) {
  const { api } = useSession();
  const scope = useScope();
  return useInfiniteQuery({
    queryKey: ["myTraining", "progress", exerciseId, personId ?? "me", ...scope],
    queryFn: async ({ pageParam }) =>
      data(
        await api.GET("/api/v1/me/exercises/{exerciseId}/progress", {
          params: {
            path: { exerciseId },
            query: {
              limit: 30,
              ...(personId ? { personId } : {}),
              ...(pageParam ? { cursor: pageParam } : {}),
            },
          },
        }),
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
  });
}

/** The period around a day, and in the background the one before it. */
export function useMyTraining(
  unit: TrainingUnit,
  day: string,
  timeZone: string,
  personId: string | null,
) {
  const { api } = useSession();
  const client = useQueryClient();
  const [viewer, viewing] = useScope();
  const period = trainingPeriod(unit, day);
  const query = useQuery(trainingQuery(api, [viewer, viewing], period, timeZone, personId));
  const loaded = query.isSuccess;
  useEffect(() => {
    if (!loaded || !onlineManager.isOnline()) return;
    const { from } = trainingPeriod(unit, day);
    const before = new Date(`${from}T00:00:00Z`);
    before.setUTCDate(before.getUTCDate() - 1);
    void client.prefetchQuery({
      ...trainingQuery(
        api,
        [viewer, viewing],
        trainingPeriod(unit, before.toISOString().slice(0, 10)),
        timeZone,
        personId,
      ),
      staleTime: PREFETCH_FRESH_MS,
    });
  }, [api, client, day, loaded, personId, timeZone, unit, viewer, viewing]);
  return { ...query, period };
}

/** This week and one's exercises are there when "Min träning" opens, also without coverage. */
export function usePrefetchTraining(enabled: boolean, timeZone: string, today: string) {
  const { api } = useSession();
  const client = useQueryClient();
  const [viewer, viewing] = useScope();
  useEffect(() => {
    if (!enabled || !viewer || !onlineManager.isOnline()) return;
    void client.prefetchQuery({
      ...trainingQuery(api, [viewer, viewing], trainingPeriod("week", today), timeZone, null),
      staleTime: PREFETCH_FRESH_MS,
    });
    // The gym is where there is no coverage: "last time" is there already.
    void client.prefetchQuery({
      ...exercisesQuery(api, [viewer, viewing], null),
      staleTime: PREFETCH_FRESH_MS,
    });
    // Leaders' tips stand first on that page (part D).
    void client.prefetchQuery({
      ...trainingTipsQuery(api, [viewer, viewing], null),
      staleTime: PREFETCH_FRESH_MS,
    });
    // And before them what leaders have given (P3.38 part B).
    void client.prefetchQuery({
      ...offersQuery(api, [viewer, viewing], null),
      staleTime: PREFETCH_FRESH_MS,
    });
  }, [api, client, enabled, timeZone, today, viewer, viewing]);
}

/** One workout: from the list it was opened in at once, then from the server. */
export function useWorkout(workoutId: string) {
  const { api } = useSession();
  const client = useQueryClient();
  const scope = useScope();
  return useQuery({
    queryKey: ["myTraining", "workout", workoutId, ...scope],
    queryFn: async () =>
      data(await api.GET("/api/v1/me/workouts/{workoutId}", { params: { path: { workoutId } } })),
    placeholderData: () =>
      client
        .getQueriesData<Partial<MyTraining>>({ queryKey: ["myTraining"] })
        .flatMap(([, found]) => found?.workouts ?? [])
        .find((w) => w.id === workoutId),
  });
}

/**
 * One's newest workout on the phone, as the example of what a leader would see.
 * Not one from a club's session: another club's is never shared.
 */
export function useExampleWorkout(personId: string | null, timeZone: string, today: string) {
  const { data: month } = useMyTraining("month", today, timeZone, personId);
  const client = useQueryClient();
  return [
    ...(month?.workouts ?? []),
    ...client
      .getQueriesData<Partial<MyTraining>>({ queryKey: ["myTraining", personId ?? "me"] })
      .flatMap(([, found]) => found?.workouts ?? []),
  ]
    .filter((w) => w.activityId === null)
    .reduce<string | null>(
      (newest, w, _i, all) =>
        newest === null || w.startedAt > all.find((x) => x.id === newest)!.startedAt
          ? w.id
          : newest,
      null,
    );
}

/** What needs a connection: the consent, and changing or deleting a workout. */
export function useChangeTraining() {
  const { api, personId: me } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (
      change:
        | { consent: true; personId: string; textVersion: number }
        | { consent: false; personId: string }
        | { workoutId: string; workout: WorkoutDraft }
        | { workoutId: string; workout: null },
    ) => {
      if ("consent" in change) {
        if (change.consent) {
          await api.PUT("/api/v1/me/training/consent", {
            body: { personId: change.personId, textVersion: change.textVersion },
          });
        } else {
          await api.DELETE("/api/v1/me/training/consent", {
            params: { query: { personId: change.personId } },
          });
        }
        return null;
      }
      const params = { path: { workoutId: change.workoutId } };
      if (change.workout === null) {
        await api.DELETE("/api/v1/me/workouts/{workoutId}", { params });
        return null;
      }
      return data(
        await api.PATCH("/api/v1/me/workouts/{workoutId}", { params, body: change.workout }),
      );
    },
    onSuccess: (_saved, change) => {
      const all = { queryKey: ["myTraining"] };
      // What is gone is not kept on the phone either.
      if ("consent" in change && !change.consent) {
        dropWorkoutDrafts();
        // One's figures over time hang on the consent (P3.38 part D).
        forgetDevelopment(client);
        if (me) forgetProgrammesOf(client, me, change.personId);
        return client.resetQueries(all);
      }
      return client.invalidateQueries(all);
    },
  });
}
