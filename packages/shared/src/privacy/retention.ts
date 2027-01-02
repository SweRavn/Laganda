// SPDX-License-Identifier: AGPL-3.0-only
// The retention registry (P1.8a): every retention rule once, with the data
// it covers, its default and limits, the club setting if a club may change
// it, and the worker task that enforces it. The club's privacy page and
// policy read it; a docs test checks it against the table in docs/gdpr.md
// and the worker's task list. Rules of modules that do not exist yet are
// `planned`.

import { MAIL_PREVIOUS_DAYS, MAIL_TRIAL_RETENTION_DAYS } from "../ops/secrets.ts";
import { TEST_SERVER_USER_RETENTION_MONTHS } from "../ops/test-users.ts";
import type { ClubSettingKey } from "./club-settings.ts";

export interface RetentionRule {
  /** Stable key (message keys `privacy.retention.<key>.*`). */
  key: string;
  /** The duration, or a fixed description key when it is not a duration. */
  period: { value: number; unit: "hours" | "days" | "months" | "years" } | "until_erased";
  /** The club setting that changes it, if a club may. */
  setting?: ClubSettingKey;
  /** An installation setting (environment variable) that changes it. */
  installationSetting?: string;
  /** The worker task that enforces it. */
  task?: string;
  status: "implemented" | "planned";
  /**
   * The person's own, of no club, or the installation's own without anybody
   * in it: the clubs' privacy pages leave both out.
   */
  owner?: "person" | "installation";
}

export const RETENTION_RULES: readonly RetentionRule[] = [
  {
    key: "former_member_profile",
    period: { value: 24, unit: "months" },
    setting: "former_member_retention_months",
    task: "privacy:retention",
    status: "implemented",
  },
  {
    key: "orphaned_people",
    period: { value: 36, unit: "months" },
    installationSetting: "ORPHAN_RETENTION_MONTHS",
    task: "privacy:retention",
    status: "implemented",
  },
  {
    key: "attendance",
    period: { value: 12, unit: "months" },
    setting: "attendance_retention_months",
    task: "attendance:retention",
    status: "implemented",
  },
  {
    key: "event_registrations",
    period: { value: 12, unit: "months" },
    setting: "attendance_retention_months",
    task: "attendance:retention",
    status: "implemented",
  },
  {
    key: "sensitive_event_answers",
    period: { value: 30, unit: "days" },
    task: "attendance:retention",
    status: "implemented",
  },
  {
    key: "join_requests",
    period: { value: 12, unit: "months" },
    task: "joining:retention",
    status: "implemented",
  },
  {
    key: "unaccepted_invitations",
    period: { value: 12, unit: "months" },
    task: "joining:retention",
    status: "implemented",
  },
  {
    key: "member_export_files",
    period: { value: 24, unit: "hours" },
    task: "members:expire_exports",
    status: "implemented",
  },
  {
    key: "member_import_rows",
    period: { value: 7, unit: "days" },
    task: "members:purge_imports",
    status: "implemented",
  },
  {
    key: "data_export_files",
    period: { value: 7, unit: "days" },
    task: "privacy:expire_exports",
    status: "implemented",
  },
  {
    key: "data_export_requests",
    period: { value: 12, unit: "months" },
    task: "privacy:retention",
    status: "implemented",
  },
  {
    key: "erasure_requests",
    period: { value: 24, unit: "months" },
    task: "privacy:retention",
    status: "implemented",
  },
  {
    // The right to switch the app to the test server (S.4, ADR 0086).
    key: "test_server_users",
    period: { value: TEST_SERVER_USER_RETENTION_MONTHS, unit: "months" },
    task: "test_server:retention",
    status: "implemented",
  },
  {
    // Shared training content (P3.13, ADR 0078): decided reports; the
    // reporter's address goes when the answer is sent.
    key: "shared_content_reports",
    period: { value: 12, unit: "months" },
    task: "training:reports_retention",
    status: "implemented",
  },
  {
    // Support cases (P3.26 part D, ADR 0084): after they were closed.
    key: "support_cases",
    period: { value: 24, unit: "months" },
    task: "support_cases:retention",
    status: "implemented",
  },
  {
    // The forum (P3.42 part B, docs/dpia-forum.md section 6): a thread after its
    // last post, unless an answer is marked as the one that helped.
    key: "forum_threads",
    period: { value: 3, unit: "years" },
    task: "forum:retention",
    owner: "person",
    status: "implemented",
  },
  {
    // A message in a forum's chat (part C2), on its own: after it was written,
    // but not while a report or an objection about it is open.
    key: "forum_chat_messages",
    period: { value: 12, unit: "months" },
    task: "forum:retention",
    owner: "person",
    status: "implemented",
  },
  {
    // Reports, hidden posts and being shut out, once closed or over.
    key: "forum_decisions",
    period: { value: 12, unit: "months" },
    task: "forum:retention",
    owner: "person",
    status: "implemented",
  },
  {
    // Forums on other subjects (part C1): being asked for and not answered. An
    // ended membership is deleted at once, and one's posts as in every forum.
    key: "forum_requests",
    period: { value: 90, unit: "days" },
    task: "forum:retention",
    owner: "person",
    status: "implemented",
  },
  {
    // Being asked to moderate, and a forum that nobody else said yes to.
    key: "forum_namings",
    period: { value: 30, unit: "days" },
    task: "forum:retention",
    owner: "person",
    status: "implemented",
  },
  {
    // A closed forum where nothing is left.
    key: "forum_closed",
    period: { value: 12, unit: "months" },
    task: "forum:retention",
    status: "implemented",
  },
  {
    // Automations (P3.18, ADR 0066): the run log and the messages' texts.
    key: "automation_runs",
    period: { value: 90, unit: "days" },
    task: "automations:retention",
    status: "implemented",
  },
  {
    key: "notifications",
    period: { value: 90, unit: "days" },
    task: "notifications:retention",
    status: "implemented",
  },
  {
    key: "notification_deliveries",
    period: { value: 30, unit: "days" },
    task: "notifications:retention",
    status: "implemented",
  },
  {
    key: "push_devices",
    period: { value: 90, unit: "days" },
    task: "notifications:retention",
    status: "implemented",
  },
  {
    key: "audit_log",
    period: { value: 24, unit: "months" },
    installationSetting: "AUDIT_RETENTION_MONTHS",
    task: "audit:retention",
    status: "implemented",
  },
  {
    key: "record_history",
    period: { value: 24, unit: "months" },
    installationSetting: "HISTORY_RETENTION_MONTHS",
    task: "history:maintain_partitions",
    status: "implemented",
  },
  { key: "backups", period: { value: 12, unit: "months" }, status: "implemented" },
  {
    key: "profile_views",
    period: { value: 24, unit: "months" },
    task: "privacy:profile_views",
    status: "implemented",
  },
  {
    key: "anonymization_ledger",
    period: { value: 13, unit: "months" },
    task: "privacy:profile_views",
    status: "implemented",
  },
  {
    key: "calendar_feeds",
    period: { value: 30, unit: "days" },
    task: "calendar:retention",
    status: "implemented",
  },
  {
    // Billing of the service (P1.13; BILLING_ENABLED only): invoices, credit
    // notes, lines and payments, 7 years after the end of the invoice's year.
    key: "accounting_records",
    period: { value: 7, unit: "years" },
    task: "billing:retention",
    status: "implemented",
  },
  {
    // Payout accounts (P3.9): deleted within a day of leaving the club with
    // no claim waiting for payment.
    key: "payout_accounts",
    period: { value: 1, unit: "days" },
    task: "expenses:retention",
    status: "implemented",
  },
  {
    // Groups for one occasion (P3.39 part C): unanswered questions to the
    // leaders of a group.
    key: "occasion_questions",
    period: { value: 30, unit: "days" },
    task: "occasions:daily",
    status: "implemented",
  },
  {
    // After the last day: archived, and its leaders' access to the other
    // groups' players ends.
    key: "occasion_access",
    period: { value: 14, unit: "days" },
    task: "occasions:daily",
    status: "implemented",
  },
  { key: "chat_messages", period: { value: 24, unit: "months" }, status: "planned" },
  {
    // Sponsors (P3.12): a private donor, after the last agreement ended.
    key: "private_donors",
    period: { value: 24, unit: "months" },
    task: "sponsors:daily",
    status: "implemented",
  },
  {
    // Facility booking (P3.15): requests that never became bookings; the
    // bookings of private renters.
    key: "booking_requests",
    period: { value: 12, unit: "months" },
    task: "bookings:retention",
    status: "implemented",
  },
  {
    key: "private_rentals",
    period: { value: 24, unit: "months" },
    task: "bookings:retention",
    status: "implemented",
  },
  {
    // A place in another system (P3.15 part D): when it was busy, and the
    // log of the runs that fetched it. No people, but nothing to keep.
    key: "integration_data",
    period: { value: 90, unit: "days" },
    task: "bookings:retention",
    status: "implemented",
  },
  {
    // Public club pages (P3.11 part B, ADR 0077): what visitors reported;
    // pictures that are held back and posts that never came out; names and
    // pictures of children in posts.
    key: "public_reports",
    period: { value: 90, unit: "days" },
    task: "public_pages:retention",
    status: "implemented",
  },
  {
    key: "public_drafts",
    period: { value: 30, unit: "days" },
    task: "public_pages:retention",
    status: "implemented",
  },
  {
    key: "public_children",
    period: { value: 12, unit: "months" },
    setting: "public_children_months",
    task: "public_pages:retention",
    status: "implemented",
  },
  {
    // Background checks (P2.8): kept until someone who follows up deletes
    // them; listed for deletion 12 months after the person last held a role
    // that needs one (no automatic deletion).
    key: "background_checks",
    period: { value: 12, unit: "months" },
    status: "implemented",
  },
  {
    // Questions about personal data (P3.31, ADR 0091), after they are closed.
    key: "privacy_cases",
    period: { value: 24, unit: "months" },
    task: "privacy:cases",
    status: "implemented",
  },
  {
    // Assessments (P3.31 part B), after a newer decision replaced them.
    key: "privacy_assessments",
    period: { value: 60, unit: "months" },
    task: "privacy:follow_up",
    status: "implemented",
  },
  {
    // Personal data breaches (P3.31 part C), after they are closed.
    key: "privacy_breaches",
    period: { value: 60, unit: "months" },
    task: "privacy:follow_up",
    status: "implemented",
  },
  {
    // Pictures in announcements (P3.28 part B, ADR 0088) that no text has;
    // the others follow their announcement.
    key: "announcement_pictures_unused",
    period: { value: 1, unit: "days" },
    task: "announcements:cleanup_pictures",
    status: "implemented",
  },
  {
    // Pictures in governing documents and minutes (P3.28 part C) that no
    // version and no meeting has; the others are kept with their text.
    key: "document_pictures_unused",
    period: { value: 1, unit: "days" },
    task: "documents:cleanup_pictures",
    status: "implemented",
  },
  {
    // "Min träning" (P3.25, ADR 0082): until the person takes the consent
    // back, removes a workout or is erased. No club decides about it.
    key: "workouts",
    period: "until_erased",
    owner: "person",
    status: "implemented",
  },
  {
    // Their training programmes (P3.38, ADR 0100), by the same rule, with the
    // pictures and films in them.
    key: "training_programmes",
    period: "until_erased",
    owner: "person",
    status: "implemented",
  },
  {
    // Pictures and films of training programmes (P3.38, ADR 0100) that nobody
    // saved in one; those in a programme follow it (TRAINING_MEDIA_LIMITS).
    key: "training_media_unused",
    period: { value: 7, unit: "days" },
    task: "training:cleanup_media",
    owner: "person",
    status: "implemented",
  },
  {
    // The IDs of those that were deleted, applied again after a restore:
    // longer than any backup.
    key: "training_media_ledger",
    period: { value: 13, unit: "months" },
    task: "training:cleanup_media",
    owner: "person",
    status: "implemented",
  },
  {
    // Sharing workouts with a team's leaders (P3.25 part D): until it is
    // stopped, or the person has left the team; what is written about a
    // workout goes with the workout.
    key: "workout_shares",
    period: "until_erased",
    owner: "person",
    status: "implemented",
  },
  {
    // Leaders' tips to a team, after their last day.
    key: "training_tips",
    period: { value: 12, unit: "months" },
    task: "training:clean_up_sharing",
    status: "implemented",
  },
  {
    // Reported comments about workouts, with what was written, once closed.
    key: "workout_comment_reports",
    period: { value: 12, unit: "months" },
    task: "training:clean_up_sharing",
    status: "implemented",
  },
  {
    // Friends in "Min träning" (P3.25 part E), with "Heja!" and comments:
    // until one of them ends it, a consent is taken back or the ages end it.
    key: "training_friendships",
    period: "until_erased",
    owner: "person",
    status: "implemented",
  },
  {
    // A friendship between two under 18 without a team in common.
    key: "training_friendships_resting",
    period: { value: 30, unit: "days" },
    task: "training:clean_up_friends",
    owner: "person",
    status: "implemented",
  },
  {
    // Questions to be friends that nobody has said yes to. A code lives for a day.
    key: "training_friend_questions",
    period: { value: 14, unit: "days" },
    task: "training:clean_up_friends",
    owner: "person",
    status: "implemented",
  },
  {
    // Who may not ask whom again, after a no or an ended friendship.
    key: "training_friend_refusals",
    period: { value: 90, unit: "days" },
    task: "training:clean_up_friends",
    owner: "person",
    status: "implemented",
  },
  {
    // Reported comments between friends, with what was written, once closed.
    key: "workout_friend_comment_reports",
    period: { value: 12, unit: "months" },
    task: "training:clean_up_friends",
    status: "implemented",
  },
  {
    // The text of a programme that was given to a friend (P3.38 part C), whether
    // it was added or not; the giver's line, with its title, stays until they
    // take it back or the friendship ends. A copy follows `training_programmes`.
    key: "friend_programmes",
    period: { value: 30, unit: "days" },
    task: "training:clean_up_friends",
    owner: "person",
    status: "implemented",
  },
  {
    // One that was taken back counts among the giver's ten a day.
    key: "friend_programmes_taken_back",
    period: { value: 1, unit: "days" },
    task: "training:clean_up_friends",
    owner: "person",
    status: "implemented",
  },
  {
    // Reported programmes between friends, with what was in them, once closed.
    key: "friend_programme_reports",
    period: { value: 12, unit: "months" },
    task: "training:clean_up_friends",
    status: "implemented",
  },
  {
    // Programmes a leader has given to a team (P3.38 part B); whoever added one
    // has a copy of their own, which follows `training_programmes`.
    key: "given_programmes",
    period: { value: 12, unit: "months" },
    task: "training:clean_up_given",
    status: "implemented",
  },
  {
    // To one person, not answered. One that was added: until the writer or the
    // person has left the group, at most 12 months after its last planned session.
    key: "given_programmes_unanswered",
    period: { value: 30, unit: "days" },
    task: "training:clean_up_given",
    status: "implemented",
  },
  {
    // Reported programmes, with what was in them, once closed.
    key: "given_programme_reports",
    period: { value: 12, unit: "months" },
    task: "training:clean_up_given",
    status: "implemented",
  },
  {
    // A plan for one person's development (P3.41, ADR 0103), after the person
    // has left the club.
    key: "development_plans",
    period: { value: 12, unit: "months" },
    task: "development_plans:clean_up",
    status: "implemented",
  },
  {
    // What is written in one, also for somebody who stays.
    key: "development_plan_texts",
    period: { value: 3, unit: "years" },
    task: "development_plans:clean_up",
    status: "implemented",
  },
  {
    // The messages in its conversation (part B): deleted with the plan, but not
    // while something in it is reported and the case is open.
    key: "development_plan_messages",
    period: { value: 3, unit: "years" },
    task: "development_plans:clean_up",
    status: "implemented",
  },
  {
    // One that the person has ended, or that never got the yes it needed.
    key: "development_plans_ended",
    period: { value: 30, unit: "days" },
    task: "development_plans:clean_up",
    status: "implemented",
  },
  {
    // After the club, or every team it is with, has turned plans off.
    key: "development_plans_off",
    period: { value: 90, unit: "days" },
    task: "development_plans:clean_up",
    status: "implemented",
  },
  {
    key: "development_plan_offers",
    period: { value: 30, unit: "days" },
    task: "development_plans:clean_up",
    status: "implemented",
  },
  {
    // A leader's draft of a follow-up, from the first word.
    key: "development_plan_drafts",
    period: { value: 14, unit: "days" },
    task: "development_plans:clean_up",
    status: "implemented",
  },
  {
    // Film for the team's own learning (P4.1 part A, ADR 0090): the club's own
    // number of days, at most these; a leader can keep one film longer, with a
    // date at most a year ahead.
    key: "films",
    period: { value: 90, unit: "days" },
    task: "films:daily",
    status: "implemented",
  },
  {
    // What the other club answered, after the match and once no film is left.
    key: "film_agreements",
    period: { value: 90, unit: "days" },
    task: "films:daily",
    status: "implemented",
  },
  {
    // Requests to take a film away, after they are closed.
    key: "film_requests",
    period: { value: 90, unit: "days" },
    task: "films:daily",
    status: "implemented",
  },
  {
    // Moving a match between clubs (P3.42 part D), after the match: who asked,
    // answered and chose, for which team and time.
    key: "match_moves",
    period: { value: 12, unit: "months" },
    task: "match_moves:daily",
    status: "implemented",
  },
  {
    // The leader's own words about it, and the name and role from a link.
    key: "match_move_words",
    period: { value: 90, unit: "days" },
    task: "match_moves:daily",
    status: "implemented",
  },
  {
    // The check before invoicing (P3.40, ADR 0102): who came less often than
    // the club's limit, and what the leaders were asked, goes with a preview
    // nobody sends; at once when the run is sent.
    key: "fee_run_warnings",
    period: { value: 7, unit: "days" },
    task: "fees:runs",
    status: "implemented",
  },
  {
    // Who was left out of a run that was sent, by whom, and the leaders'
    // answer: as long as the run.
    key: "fee_run_left_out",
    period: { value: 7, unit: "years" },
    task: "fees:retention",
    status: "implemented",
  },
  {
    // Statistics for the operator (P3.48, ADR 0109 point 6): figures of the
    // server, and numbers of clubs, people and requests. Nobody is in them.
    key: "statistics_samples",
    period: { value: 14, unit: "days" },
    task: "ops:statistics_daily",
    owner: "installation",
    status: "implemented",
  },
  {
    key: "statistics_hours",
    period: { value: 90, unit: "days" },
    task: "ops:statistics_daily",
    owner: "installation",
    status: "implemented",
  },
  {
    key: "statistics_days",
    period: { value: 3, unit: "years" },
    task: "ops:statistics_daily",
    owner: "installation",
    status: "implemented",
  },
  {
    // Counters of use per day: requests, functions opened and repeated presses,
    // by web, iPhone and Android.
    key: "statistics_use",
    period: { value: 24, unit: "months" },
    task: "ops:statistics_daily",
    owner: "installation",
    status: "implemented",
  },
  {
    // The mail server before the last change, typed in in the console (P3.47, ADR 0108).
    key: "mail_server_settings",
    period: { value: MAIL_PREVIOUS_DAYS, unit: "days" },
    task: "ops:secrets_retention",
    owner: "installation",
    status: "implemented",
  },
  {
    // Trials of a mail server: which operator asked, and how it went.
    key: "mail_server_trials",
    period: { value: MAIL_TRIAL_RETENTION_DAYS, unit: "days" },
    task: "ops:secrets_retention",
    owner: "installation",
    status: "implemented",
  },
  { key: "restorable_club_profiles", period: { value: 60, unit: "months" }, status: "planned" },
];

export const RETENTION_RULE_KEYS = RETENTION_RULES.map((rule) => rule.key);
