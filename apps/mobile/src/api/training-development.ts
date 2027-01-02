// SPDX-License-Identifier: AGPL-3.0-only
// "Min utveckling över tid" (P3.38 part D, ADR 0100 decision 8;
// docs/dpia-my-training.md, section 15) in the app: one's own choice and the
// figures one sees about oneself from 16. Cached as the rest of "Min träning"
// (under its key, in the account's encrypted store), shown at once and read
// again. Never asked for while acting on behalf of a child. The figures leave
// the phone when it is turned off, when the server says that it is not there
// (404: under 16, off or the function is off, which all look the same), when
// the consent to "Min träning" is taken back (my-training.ts) and at logout
// (the account's store is deleted). Turning it on or off is sent at once or
// not at all.

import { type ApiClient, ApiError } from "@laganda/api-client";
import type {
  ExerciseDevelopment,
  FormDevelopment,
  MyTraining,
  TrainingDevelopment,
} from "@laganda/shared";
import {
  onlineManager,
  type QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect } from "react";

import { PREFETCH_FRESH_MS } from "../state/prefetch.ts";
import { useSession } from "../state/session.tsx";
import { data, useScope } from "./queries.ts";
import { AT_ONCE } from "./workout-sharing.ts";

type Scope = readonly [string | null, string | null];

/** The first parts of every key here: what is forgotten together. */
const DEVELOPMENT = ["myTraining", "development"] as const;

/**
 * Takes the choice and the figures from the phone: from the memory, and with
 * that from the store at its next write. What a screen is showing is emptied,
 * so that the screen goes on without asking again by itself.
 */
export function forgetDevelopment(client: QueryClient, but?: readonly unknown[]): void {
  const cache = client.getQueryCache();
  const own = but ? JSON.stringify(but) : null;
  for (const query of cache.findAll({ queryKey: DEVELOPMENT })) {
    if (own !== null && JSON.stringify(query.queryKey) === own) continue;
    if (query.getObserversCount() > 0) client.setQueryData(query.queryKey, null);
    else cache.remove(query);
  }
}

/** The answer, or null where there is nothing for the caller, which also empties the rest. */
async function here<T>(
  client: QueryClient,
  key: readonly unknown[],
  answer: () => Promise<{ data?: unknown }>,
): Promise<T | null> {
  try {
    return data(await answer()) as T;
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 404) throw error;
    forgetDevelopment(client, key);
    return null;
  }
}

function choiceQuery(api: ApiClient, client: QueryClient, scope: Scope) {
  const queryKey = [...DEVELOPMENT, "choice", ...scope];
  return {
    queryKey,
    queryFn: () =>
      here<TrainingDevelopment>(client, queryKey, () => api.GET("/api/v1/me/training/development")),
  };
}

/** Whether nobody is acted for: the figures are one's own and nobody else's. */
const useOwn = (): boolean => useSession().viewingAs === null;

/** One's choice and the forms with something to show. Null: not there for one. */
export function useTrainingDevelopment() {
  const { api } = useSession();
  const client = useQueryClient();
  const own = useOwn();
  const query = useQuery({ ...choiceQuery(api, client, useScope()), enabled: own });
  return own ? query : { ...query, data: null };
}

/** The longest, the shortest times and the months of one form. Null: not there. */
export function useFormDevelopment(form: string) {
  const { api } = useSession();
  const client = useQueryClient();
  const own = useOwn();
  const queryKey = [...DEVELOPMENT, "form", form, ...useScope()];
  const query = useQuery({
    queryKey,
    queryFn: () =>
      here<FormDevelopment>(client, queryKey, () =>
        api.GET("/api/v1/me/training/development/{form}", {
          params: { path: { form: form as "run" } },
        }),
      ),
    enabled: own,
  });
  return own ? query : { ...query, data: null };
}

/**
 * Whether one's own overview on the phone says that it is on: what decides
 * whether an exercise's page asks for its figures at all.
 */
export function useDevelopmentOn(): boolean {
  const client = useQueryClient();
  const own = useOwn();
  return (
    own &&
    client
      .getQueriesData<Partial<MyTraining> | null>({ queryKey: ["myTraining", "me"] })
      .some(([, found]) => found?.development?.on === true)
  );
}

/** The heaviest set of an exercise and the most times with each weight; only while it is on. */
export function useExerciseDevelopment(exerciseId: string, enabled: boolean) {
  const { api } = useSession();
  const client = useQueryClient();
  const on = useDevelopmentOn() && enabled;
  const queryKey = [...DEVELOPMENT, "exercise", exerciseId, ...useScope()];
  const query = useQuery({
    queryKey,
    queryFn: () =>
      here<ExerciseDevelopment>(client, queryKey, () =>
        api.GET("/api/v1/me/exercises/{exerciseId}/development", {
          params: { path: { exerciseId } },
        }),
      ),
    enabled: on,
  });
  return on ? query.data : null;
}

/** Once it is on, the forms are there when its page opens. */
export function usePrefetchDevelopment(enabled: boolean) {
  const { api } = useSession();
  const client = useQueryClient();
  const [viewer, viewing] = useScope();
  const own = useOwn();
  useEffect(() => {
    if (!enabled || !own || !viewer || !onlineManager.isOnline()) return;
    void client.prefetchQuery({
      ...choiceQuery(api, client, [viewer, viewing]),
      staleTime: PREFETCH_FRESH_MS,
    });
  }, [api, client, enabled, own, viewer, viewing]);
}

/** What the overviews on the phone say about it, until they are read again. */
function noteChoice(client: QueryClient, on: boolean) {
  client.setQueriesData<Partial<MyTraining> | null>({ queryKey: ["myTraining", "me"] }, (found) =>
    found?.development ? { ...found, development: { on } } : found,
  );
}

/**
 * Turns it on, agreeing to the text that was shown, or off. Off takes the
 * figures from the phone before the server has answered: they are not shown a
 * moment longer than the person wants.
 */
export function useChangeDevelopment() {
  const { api } = useSession();
  const client = useQueryClient();
  const scope = useScope();
  return useMutation({
    ...AT_ONCE,
    mutationFn: async (change: { on: true; textVersion: number } | { on: false }) => {
      if (change.on) {
        await api.PUT("/api/v1/me/training/development", {
          body: { textVersion: change.textVersion },
        });
      } else {
        await api.DELETE("/api/v1/me/training/development");
      }
      return null;
    },
    onMutate: (change) => {
      if (!change.on) forgetDevelopment(client, choiceQuery(api, client, scope).queryKey);
    },
    onSuccess: async (_done, change) => {
      const { queryKey } = choiceQuery(api, client, scope);
      if (!change.on) {
        client.setQueryData<TrainingDevelopment>(queryKey, {
          on: false,
          chosenAt: null,
          textVersion: null,
          forms: [],
          exercises: false,
        });
      }
      noteChoice(client, change.on);
      // Waited for, so that the screen does not say the old state as if it were the new.
      await client.invalidateQueries({ queryKey });
      void client.invalidateQueries({ queryKey: ["myTraining", "me"] });
    },
  });
}
