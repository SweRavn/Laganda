// SPDX-License-Identifier: AGPL-3.0-only
// Public interface of the activities module (P1.4, ADR 0034).
export { toLocationResponse } from "./activities.controller.ts";
export { ActivitiesModule } from "./activities.module.ts";
export {
  type PublicTrainingRow,
  type PublicUpcomingRow,
  TRAINING_TIMES_PUBLIC_CONTENT,
  UPCOMING_PUBLIC_CONTENT,
} from "./activities.public.ts";
export { ACTIVITY_PERSON_REFERENCES } from "./activities.references.ts";
export { type ActivityRow, type TrainingSessionRow } from "./activities.repository.ts";
export {
  type ActingInClub,
  ActivitiesService,
  type ActivityView,
  type Location,
  type SeriesView,
} from "./activities.service.ts";
export { type ProgrammeActivityValues, type ScheduleRow } from "./activities.service.ts";
export {
  type ActivityChange,
  type ActivityHook,
  ActivityHooks,
  type Holds,
  type MatchCalendarLink,
  type PlaceBookings,
  type SeriesSplit,
} from "./activity-hooks.ts";
export type { AttendanceAsk } from "./attendance.repository.ts";
export { rosterQuery } from "./attendance.repository.ts";
export { AttendanceService } from "./attendance.service.ts";
export { answerState } from "./attendance.service.ts";
export { movedTo } from "./moved-time.ts";
export { calledUpOnly, respondablePeopleOf, schedulePeopleOf } from "./people-scope.ts";
export { endsAfter } from "./recurrence.ts";
