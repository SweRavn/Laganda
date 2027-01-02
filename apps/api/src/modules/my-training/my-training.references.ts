// SPDX-License-Identifier: AGPL-3.0-only
// Person references of this module's tables, for merging duplicate people.
// A trigger on `people` has moved the rows when these are asked (migration
// 0187): a club may merge its members, and must neither see that there are
// workouts nor leave them behind. What stays with the duplicate is what the
// kept person has too. A workout's exercises (`workout_exercises.person_id`)
// follow it through their foreign key (ON UPDATE CASCADE, migration 0200).
// A picture or film goes with its programme (migration 0202): one that is left
// is in a programme that the kept person has too.
// The choice to see one's figures over time follows the consent through its
// foreign key (ON UPDATE CASCADE, migration 0246).
import type { PersonReference } from "../../platform/domain/person-references.ts";

const one = { where: "true", end: null, restore: [] } as const;

export const MY_TRAINING_PERSON_REFERENCES: readonly PersonReference[] = [
  {
    table: "public.workouts",
    column: "person_id",
    clubScoped: false,
    open: { ...one, key: ["client_id"] },
  },
  {
    table: "public.training_programmes",
    column: "person_id",
    clubScoped: false,
    open: { ...one, key: ["client_id"] },
  },
  {
    table: "public.training_media",
    column: "person_id",
    clubScoped: false,
    open: { ...one, key: [] },
  },
  {
    table: "public.training_consents",
    column: "person_id",
    clubScoped: false,
    open: { ...one, key: [] },
  },
  { table: "public.training_consents", column: "consented_by_person_id", clubScoped: false },
  // Sharing with a team's leaders (P3.25 part D, migration 0207). Choices and
  // comments follow their workouts; a share stays with the duplicate when the
  // kept person has one with the team.
  {
    table: "public.workout_shares",
    column: "person_id",
    clubScoped: false,
    open: { ...one, key: ["group_id"] },
  },
  {
    table: "public.workout_tip_dismissals",
    column: "person_id",
    clubScoped: false,
    open: { ...one, key: ["tip_id"] },
  },
  { table: "public.workout_shares", column: "chosen_by_person_id", clubScoped: false },
  { table: "public.workout_share_choices", column: "chosen_by_person_id", clubScoped: false },
  { table: "public.workout_comments", column: "author_person_id", clubScoped: false },
  { table: "public.workout_comment_reports", column: "reporter_person_id", clubScoped: true },
  { table: "public.workout_comment_reports", column: "reported_person_id", clubScoped: true },
  { table: "public.workout_comment_reports", column: "closed_by_person_id", clubScoped: true },
  { table: "public.workout_tips", column: "author_person_id", clubScoped: true },
  {
    table: "public.workout_tip_people",
    column: "person_id",
    clubScoped: true,
    open: { ...one, key: ["tip_id"] },
  },
  // Friends (P3.25 part E, migration 0233): the trigger has put the two
  // persons' friends together. What the kept person has too stays with the
  // duplicate. Cheers and comments follow their workout and friendship.
  {
    table: "public.training_friend_shares",
    column: "person_id",
    clubScoped: false,
    open: { ...one, key: [] },
  },
  {
    table: "public.training_friendships",
    column: "asked_by_person_id",
    clubScoped: false,
    open: { ...one, key: ["asked_person_id"] },
  },
  {
    table: "public.training_friendships",
    column: "asked_person_id",
    clubScoped: false,
    open: { ...one, key: ["asked_by_person_id"] },
  },
  {
    table: "public.training_friend_codes",
    column: "person_id",
    clubScoped: false,
    open: { ...one, key: [] },
  },
  {
    table: "public.training_friend_refusals",
    column: "person_id",
    clubScoped: false,
    open: { ...one, key: ["asker_person_id"] },
  },
  {
    table: "public.training_friend_refusals",
    column: "asker_person_id",
    clubScoped: false,
    open: { ...one, key: ["person_id"] },
  },
  {
    table: "public.workout_friend_comment_reports",
    column: "reporter_person_id",
    clubScoped: true,
  },
  {
    table: "public.workout_friend_comment_reports",
    column: "reported_person_id",
    clubScoped: true,
  },
  {
    table: "public.workout_friend_comment_reports",
    column: "closed_by_person_id",
    clubScoped: true,
  },
  // Programmes between friends (P3.38 part C, migration 0234) follow the friendship.
  {
    table: "public.friend_programme_reports",
    column: "reporter_person_id",
    clubScoped: true,
  },
  {
    table: "public.friend_programme_reports",
    column: "reported_person_id",
    clubScoped: true,
  },
  {
    table: "public.friend_programme_reports",
    column: "closed_by_person_id",
    clubScoped: true,
  },
  // Programmes that a leader gives (P3.38 part B, migration 0211). A trigger
  // has moved the answers, and what is for or by one person: the club that
  // merges does not see that there is any.
  { table: "public.given_programmes", column: "author_person_id", clubScoped: true },
  { table: "public.given_programmes", column: "for_person_id", clubScoped: true },
  {
    table: "public.given_programme_answers",
    column: "person_id",
    clubScoped: false,
    open: { ...one, key: ["given_programme_id"] },
  },
  { table: "public.given_programme_answers", column: "answered_by_person_id", clubScoped: false },
  // Who gave a copy is followed to the kept person when it is read.
  { table: "public.training_programmes", column: "given_by_person_id", clubScoped: false },
  { table: "public.given_programme_reports", column: "reporter_person_id", clubScoped: true },
  { table: "public.given_programme_reports", column: "reported_person_id", clubScoped: true },
  { table: "public.given_programme_reports", column: "closed_by_person_id", clubScoped: true },
];
