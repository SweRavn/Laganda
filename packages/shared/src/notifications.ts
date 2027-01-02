// SPDX-License-Identifier: AGPL-3.0-only
// Notifications (P1.7): the catalogue of notification types with their
// category and default channels, the recipient's settings, and the API's
// request and response schemas. Clients ignore types and categories they do
// not know (ADR 0029) and show a generic entry.

import { PersonSummarySchema } from "./auth/schemas.ts";
import { z } from "./zod.ts";

export const NOTIFICATION_CATEGORIES = [
  "schedule",
  "responses",
  "leader",
  "events",
  "membership",
  "club_admin",
  "family",
  "account",
  "waitlist",
  // Chat (P2.1 part C): new messages, push only, per channel's setting.
  "chat",
  // Documents (P2.2 part B): a new document when its uploader asks, and a
  // file's deletion date coming up (to its uploader).
  "documents",
  // Announcements (P2.3, ADR 0053): the club's and groups' messages.
  "announcements",
  // Car pooling (P2.5, ADR 0048): bookings, changes, a guardian's confirmation.
  "carpool",
  // Volunteer duties (P2.6, ADR 0050): reminders, assignments, swaps.
  "duties",
  // "Från föreningen" (P3.18, ADR 0066): messages a club's automations send.
  "club",
  // The club's public page (P3.11, ADR 0077): posts to approve, one's own
  // posts, and being shown there.
  "website",
  // News from whoever runs the installation (P3.26 part C, ADR 0084): can be
  // turned off. What concerns security and operations is in club_admin.
  "platform_news",
] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

/** Email per category: always (in the daily email), only without the app, or never. */
export const EMAIL_MODES = ["always", "no_app", "never"] as const;
export type EmailMode = (typeof EMAIL_MODES)[number];

export const NOTIFICATION_CHANNELS = ["email", "push"] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export interface CategoryDefaults {
  email: EmailMode;
  push: boolean;
}

/** Defaults per category; missing settings mean these, so they can change later. */
export const CATEGORY_DEFAULTS: Record<NotificationCategory, CategoryDefaults> = {
  schedule: { email: "no_app", push: true },
  responses: { email: "no_app", push: true },
  leader: { email: "never", push: true },
  events: { email: "no_app", push: true },
  membership: { email: "always", push: true },
  club_admin: { email: "always", push: false },
  family: { email: "always", push: false },
  account: { email: "always", push: false },
  waitlist: { email: "no_app", push: true },
  chat: { email: "never", push: true },
  documents: { email: "no_app", push: true },
  announcements: { email: "no_app", push: true },
  carpool: { email: "no_app", push: true },
  duties: { email: "no_app", push: true },
  club: { email: "always", push: true },
  website: { email: "no_app", push: true },
  platform_news: { email: "no_app", push: true },
};

/**
 * How much one wants to be told (P3.33, B9), the most first. A level is not
 * stored: it is a set of choices per category, and is read back from them
 * (`noticeLevelOf`). Nothing changes until somebody taps one.
 */
export const NOTICE_LEVELS = ["everything", "important", "necessary"] as const;
export type NoticeLevel = (typeof NOTICE_LEVELS)[number];

/**
 * The shortest level each category still belongs to. The rule:
 * - `necessary`: without it one misses something, or turns up in vain: what
 *   one is to attend or do at a certain time; and one's family and account.
 * - `important`: it waits for an answer from one, or was decided about one.
 * - `everything`: the rest, good to know.
 * Emails that cannot be turned off come at every level.
 */
export const CATEGORY_LEVELS: Record<NotificationCategory, NoticeLevel> = {
  schedule: "necessary",
  events: "necessary",
  carpool: "necessary",
  duties: "necessary",
  family: "necessary",
  account: "necessary",
  responses: "important",
  leader: "important",
  membership: "important",
  club_admin: "important",
  waitlist: "important",
  documents: "important",
  announcements: "important",
  website: "important",
  chat: "everything",
  club: "everything",
  platform_news: "everything",
};

/** What a level chooses for a category: its default, or nothing beyond the inbox. */
export function levelChoice(level: NoticeLevel, category: NotificationCategory): CategoryDefaults {
  return NOTICE_LEVELS.indexOf(CATEGORY_LEVELS[category]) >= NOTICE_LEVELS.indexOf(level)
    ? CATEGORY_DEFAULTS[category]
    : { email: "never", push: false };
}

type CategoryChoice = CategoryDefaults & { category: string };
const isCategory = (value: string): value is NotificationCategory =>
  Object.hasOwn(CATEGORY_LEVELS, value);

/** The level these choices are, or null: chosen one by one. Unknown categories (a newer server) are passed over. */
export function noticeLevelOf(choices: readonly CategoryChoice[]): NoticeLevel | null {
  const known = choices.filter((c) => isCategory(c.category));
  if (known.length === 0) return null;
  return (
    NOTICE_LEVELS.find((level) =>
      known.every((c) => {
        const preset = levelChoice(level, c.category as NotificationCategory);
        return c.email === preset.email && c.push === preset.push;
      }),
    ) ?? null
  );
}

/** The choices of a level, for the categories the server has; unknown ones stay as they are. */
export function withNoticeLevel<C extends CategoryChoice>(
  choices: readonly C[],
  level: NoticeLevel,
): C[] {
  return choices.map((c) =>
    isCategory(c.category) ? { ...c, ...levelChoice(level, c.category) } : c,
  );
}

/**
 * Categories added after the levels. Somebody whose other choices are a level
 * gets these by the level too, until they choose for themselves: who asked
 * only for what is necessary is not told about each new function. A new
 * category goes here (notifications.test.ts fails until it does).
 */
export const CATEGORIES_SINCE_LEVELS: readonly NotificationCategory[] = [];

export interface NotificationTypeInfo {
  category: NotificationCategory;
  /** The email cannot be turned off (it is sent whatever the settings say). */
  mandatoryEmail?: true;
  /** Emailed at once instead of in the daily email. */
  immediate?: true;
  /** Pushed whatever the settings say (still not during quiet hours). */
  mandatoryPush?: true;
  /** Never emailed: a notice in the app is enough. */
  neverEmail?: true;
  /** About something that has started: held over the night it is still news. */
  afterStart?: true;
}

export const NOTIFICATION_TYPES = {
  "activity.cancelled": { category: "schedule" },
  "activity.restored": { category: "schedule" },
  "activity.moved": { category: "schedule" },
  "activity.added": { category: "schedule" },
  "series.changed": { category: "schedule" },
  // P3.33: a child who was expected and did not come, to the guardians, when
  // the leader is done with attendance; and that the child came after all.
  "attendance.absent": { category: "schedule", immediate: true, afterStart: true },
  "attendance.arrived": { category: "schedule", immediate: true, afterStart: true },
  "callup.added": { category: "schedule" },
  "callup.removed": { category: "schedule" },
  // P2.10: a call-up taken back after it went out, with the reason.
  "callup.revoked": { category: "schedule" },
  // P2.11: twice a year until 20, are the sizes still right? (to the guardians for children).
  "sizes.check": { category: "family" },
  // P3.3: a leader took one's (or one's child's) picture away, with the reason.
  "picture.removed": { category: "family" },
  // The club filled in one's (or one's child's) missing birth date (ADR 0057).
  "birth_date.added": { category: "family" },
  "response.reminder": { category: "responses" },
  // The answer request a chosen time before a session (P1.14).
  "response.requested": { category: "responses" },
  "response.late_decline": { category: "leader" },
  "event.published": { category: "events" },
  "event.cancelled": { category: "events" },
  "event.registration.confirmed": { category: "events" },
  "event.registration.waitlisted": { category: "events" },
  "event.registration.removed": { category: "events" },
  "event.offer.offered": { category: "events", immediate: true },
  "event.offer.confirmed": { category: "events" },
  "event.signup.reminder": { category: "events" },
  "join_request.decided": { category: "membership" },
  "club_creation.decided": { category: "membership" },
  "club.managers.changed": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "members.exported": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "members.import.finished": { category: "club_admin", immediate: true },
  "membership.left": { category: "club_admin" },
  // Billing (P1.13): club managers and treasurers, by email (mandatory).
  "billing.trial.ending": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "billing.invoice.issued": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "billing.invoice.reminder": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "billing.past_due": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "billing.read_only": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "billing.restored": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "billing.card.failed": { category: "club_admin", mandatoryEmail: true, immediate: true },
  // Protected identity (P1.12): the club's managers, never naming the person.
  "member.protection.changed": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "assignment.ended": { category: "club_admin" },
  // Club-defined roles (P1.15 A2).
  "roles.manager_split": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "role.self_assigned": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "role.permissions.removed": { category: "club_admin" },
  "role.unassigned": { category: "club_admin" },
  // At least two administrators (P1.15 A3): mandatory email to the target,
  // the administrators and the chair.
  "administrator.suspension.requested": {
    category: "club_admin",
    mandatoryEmail: true,
    immediate: true,
  },
  "administrator.suspended": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "administrator.suspension.closed": { category: "club_admin" },
  // An operator's invitation to become manager (P3.26): cannot be turned off.
  "club.manager.invited": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "club.manager.invitation_accepted": {
    category: "club_admin",
    mandatoryEmail: true,
    immediate: true,
  },
  "administrator.added": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "club.administrators.grace_started": {
    category: "club_admin",
    mandatoryEmail: true,
    immediate: true,
  },
  "club.administrators.grace_reminder": {
    category: "club_admin",
    mandatoryEmail: true,
    immediate: true,
  },
  "club.administrators.needed": { category: "club_admin", mandatoryEmail: true, immediate: true },
  // Messages from the operators to the clubs (P3.26 part C): security reaches
  // every manager, whatever their settings; news can be turned off.
  "platform.message.security": {
    category: "club_admin",
    mandatoryEmail: true,
    immediate: true,
    mandatoryPush: true,
  },
  "platform.message.reminder": {
    category: "club_admin",
    mandatoryEmail: true,
    immediate: true,
    mandatoryPush: true,
  },
  // The forum (P3.42 part B): an answer to one's question; a decision about
  // oneself; to those who moderate, that something waits. Never what or who.
  "forum.answered": { category: "platform_news" },
  "forum.decided": { category: "account", mandatoryEmail: true, immediate: true },
  "forum.objection.answered": { category: "account", mandatoryEmail: true, immediate: true },
  "ops.forum.waiting": { category: "club_admin", immediate: true },
  // Forums on other subjects (part C1): never which forum or who.
  "forum.moderator.asked": { category: "club_admin" },
  "forum.moderator.needed": { category: "club_admin" },
  "forum.waiting": { category: "club_admin" },
  "forum.child_report": { category: "club_admin", immediate: true },
  "forum.let_in": { category: "platform_news" },
  "forum.invited": { category: "platform_news" },
  // Its chat (part C2): once until it is read, for those who have asked for it.
  "forum.chat.written": { category: "chat" },
  "platform.message.operations": { category: "club_admin", immediate: true },
  "platform.message.news": { category: "platform_news", immediate: true },
  // Support cases (P3.26 part D): that something is new, never what.
  "support.case.answered": { category: "club_admin", immediate: true },
  "support.case.received": { category: "club_admin", immediate: true },
  // An update of the server (P3.26 part E), to the operators who look after
  // it: a version and how it went. One that failed is pushed.
  "platform.server.updated": { category: "club_admin", neverEmail: true },
  "platform.server.update_failed": {
    category: "club_admin",
    neverEmail: true,
    mandatoryPush: true,
  },
  // The rest of the server (part E2): what was done with it and how it went.
  "platform.server.maintained": { category: "club_admin", neverEmail: true },
  "platform.server.maintenance_failed": {
    category: "club_admin",
    neverEmail: true,
    mandatoryPush: true,
  },
  // The money for running the installation (D.1): to the operators with `billing`.
  "ops.costs.low": { category: "club_admin", immediate: true },
  "ops.storage.low": { category: "club_admin", immediate: true },
  // A known vulnerability that may matter in what the server runs (S.8, ADR
  // 0111): to the operators with `maintenance`, once for each.
  "ops.vulnerability.found": { category: "club_admin", immediate: true },
  // A function of the installation, on or off (P3.46): to the other operators with `features`.
  "ops.feature.changed": { category: "club_admin", immediate: true },
  // Somebody asks to start a club (ADR 0018): to the operators with `clubs`.
  // In the daily email, so that many requests are not as many emails.
  "ops.club.requested": { category: "club_admin" },
  // A secret of the installation (P3.47): to every operator, whoever did it
  // too, so that one who did not notices.
  "ops.secret.changed": { category: "club_admin", mandatoryEmail: true, immediate: true },
  // A new mail server is being tried. The email goes out on its own, through
  // the present one, before the code can be used (`ops:mail_trial`).
  "ops.mail.tried": { category: "club_admin", neverEmail: true, mandatoryPush: true },
  "club.privacy_policy.updated": { category: "membership" },
  // Child safety in chat (P2.1 part B): to the safeguarding officers at once
  // (a report, a request to read that needs a second officer), and to the
  // person whose message was hidden or who was muted.
  "chat.report.received": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "chat.report.read_requested": { category: "club_admin", mandatoryEmail: true, immediate: true },
  // A report waits that nobody may handle: to those who appoint officers, in
  // the same words whatever it is about (ADR 0047, amendment).
  "safeguarding.officer_needed": {
    category: "club_admin",
    mandatoryEmail: true,
    immediate: true,
  },
  // The same to the chair, when nobody who appoints officers can be told.
  "safeguarding.ask_for_officer": {
    category: "club_admin",
    mandatoryEmail: true,
    immediate: true,
  },
  "chat.message.moderated": { category: "membership", immediate: true },
  "chat.member.muted": { category: "membership", immediate: true },
  // A new message in a chat (P2.1 part C): one per chat until it is read,
  // never with the message's text or the sender's name (ADR 0047 rule 13).
  "chat.message": { category: "chat" },
  // Somebody was named in a chat (P3.44): which chat, never by whom or the text.
  "chat.mention": { category: "chat" },
  // Documents (P2.2 part B): never the file's or folder's name (free text).
  "document.added": { category: "documents" },
  "document.deletion_soon": { category: "documents" },
  // Governing documents (P2.4): a fixed text per series kind, never the
  // document's name or text; a signature request at once.
  "document.adopted": { category: "documents" },
  // Car pooling (P2.5): a seat booked or cancelled (to the driver), a car
  // changed or removed (to its passengers' bookers), a confirmation asked of
  // a guardian (at once). Fixed texts, never a name in push.
  "carpool.booking": { category: "carpool" },
  "carpool.changed": { category: "carpool" },
  "carpool.confirm": { category: "carpool", immediate: true },
  // Expense claims (P2.5 part B): a claim to attest (to whom it is routed),
  // a claim decided (to the claimant). Fixed texts, never an amount or name.
  "expense.submitted": { category: "carpool" },
  "expense.decided": { category: "carpool" },
  // Sponsors (P3.12): an agreement ends soon; to those who manage sponsors.
  // The sponsor's name and the day, never an amount.
  "sponsor.ending": { category: "club_admin" },
  // Film for the team's own learning (P4.1): a new film, to those who took
  // part and the leaders, never to guardians; another club's question and its
  // answer (that there is one, not what it says), to the leaders; a request to
  // take a film away, to those who handle it; a group begins to film, to its
  // members and the children's guardians. Fixed texts, never a name.
  "film.new": { category: "announcements" },
  "film.question": { category: "leader" },
  // Before invoicing (P3.40, ADR 0102): is somebody still in the group? Fixed
  // text, never a name, a reason or a figure.
  "member.question": { category: "leader" },
  "film.answered": { category: "leader" },
  "film.request": { category: "club_admin", immediate: true },
  "film.turned_on": { category: "membership" },
  // Sharing workouts with a team's leaders (P3.25 part D): somebody new leads a
  // team one shares with; a leader wrote about a workout; the person answered;
  // a tip; a comment was reported. Fixed texts: never which kinds of data, what
  // was written, the workout or a name.
  "workout_share.new_leader": { category: "membership" },
  "workout_comment.received": { category: "membership" },
  "workout_comment.answered": { category: "leader" },
  "workout_comment.reported": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "training_tip.received": { category: "membership" },
  // Friends (P3.25 part E). Fixed texts: never who, which workout or what was
  // written. A comment that was reported goes to the club's safeguarding
  // officers, or between adults to the operators who moderate.
  "training_friend.asked": { category: "membership" },
  "training_friend.accepted": { category: "membership" },
  "training_friend.code_used": { category: "membership" },
  "friend_comment.received": { category: "membership" },
  "friend_comment.reported": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "ops.friend_comment.reported": { category: "club_admin", immediate: true },
  // Programmes between friends (P3.38 part C): that there is one, never which or whose.
  "friend_programme.received": { category: "membership" },
  "friend_programme.reported": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "ops.friend_programme.reported": { category: "club_admin", immediate: true },
  // Programmes that a leader gives (P3.38 part B). Fixed texts: never which
  // programme, why, or that it is for one person alone.
  "given_programme.received": { category: "membership" },
  "given_programme.changed": { category: "membership" },
  "given_programme.reported": { category: "club_admin", mandatoryEmail: true, immediate: true },
  // A plan for one person's development (P3.41): an offer; it waits for a yes;
  // something new in it, to the person's side and to the leaders; somebody new
  // reads it; it has been turned off. Fixed texts: never a name or what was written.
  "development_plan.offered": { category: "membership" },
  "development_plan.waiting": { category: "membership" },
  "development_plan.news": { category: "membership" },
  "development_plan.leader_news": { category: "leader" },
  "development_plan.new_leader": { category: "membership" },
  "development_plan.turned_off": { category: "membership" },
  "development_plan.adult": { category: "membership" },
  // The day somebody chose for the next follow-up (part C), to both sides.
  "development_plan.followup": { category: "membership" },
  "development_plan.leader_followup": { category: "leader" },
  // Where the money goes (D.2): the day the members first see it; to those who
  // read the club's budget, once. No amounts.
  "money_flow.opening": { category: "club_admin" },
  // Facility booking (P3.15, ADR 0079): a request to decide and a reminder of
  // it, the answer, and a time taken away; to a group's leader or to the
  // person renting (always by e-mail). Place and time, never a name.
  "booking.requested": { category: "club_admin", immediate: true },
  "booking.waiting": { category: "club_admin", immediate: true },
  "booking.answered": { category: "leader" },
  "booking.cancelled": { category: "leader" },
  // The owner of the place took back a booked time, in another system (part
  // D): the activity may be without its hall. And a connection to such a
  // system that has stopped, once, to those who manage it. Fixed text.
  "booking.displaced": { category: "leader", immediate: true },
  // It no longer lists a booked time: to be checked with the owner.
  "booking.missing": { category: "leader", immediate: true },
  "integration.stopped": { category: "club_admin", immediate: true },
  // A team's matches from the federation's system (P3.43): what a check
  // changed, what it asks about, and that it cannot be read. To the leaders.
  "match_calendar.changed": { category: "leader" },
  "match_calendar.asked": { category: "leader" },
  "match_calendar.failing": { category: "leader" },
  // Moving a match between clubs (P3.42 part D): asked about another time,
  // answered, reminded, decided or over. To those who plan the team's
  // activities. Fixed texts, never a reason, the words or a name.
  "match_move.asked": { category: "leader" },
  "match_move.reminder": { category: "leader" },
  "match_move.answered": { category: "leader" },
  "match_move.decided": { category: "leader", immediate: true },
  "match_move.ended": { category: "leader" },
  "rental.answered": { category: "account", mandatoryEmail: true, immediate: true },
  "rental.cancelled": { category: "account", mandatoryEmail: true, immediate: true },
  // Shared training content (P3.13, ADR 0078): an operator hid what the club
  // shares, or shows it again; to those who share. Its title, never a name.
  "training.hidden": { category: "club_admin", immediate: true },
  "training.restored": { category: "club_admin", immediate: true },
  // Paying claims (P3.9): a claim was paid (to the claimant); a payout
  // account was added or changed (to its owner, always by e-mail: a changed
  // account is the classic fraud). Fixed texts, never a number or an amount.
  "fee.invoice_covered": { category: "account", mandatoryEmail: true, immediate: true },
  "expense.paid": { category: "carpool" },
  "expense.payout_account_changed": { category: "account", mandatoryEmail: true, immediate: true },
  // The provider has not said how a payout ended: to those who pay claims,
  // who can look in Swish. Fixed text.
  "expense.payout_needs_attention": { category: "club_admin", immediate: true },
  // A duty bought out (P3.9): to the group's planners, or to the family when a
  // planner cancelled it. Fixed texts, never a name.
  "duty.buyout": { category: "duties" },
  "document.signature_requested": { category: "documents", immediate: true },
  // Volunteer duties (P2.6): the reminder the day before, a planner's
  // assignment, swaps (asked of the holder, done, declined). Fixed texts,
  // never a name in push.
  "duty.reminder": { category: "duties", immediate: true },
  // Grant reports (P2.7 part C): a deadline 14 and 3 days ahead, to those
  // who lock and export the club's reports.
  "grant.deadline": { category: "club_admin" },
  // Bookkeeping (P3.5): a reopening waits for one's signature; a reopening
  // ended (to its signers and the treasurers). Fixed texts.
  "accounting.reopening_requested": { category: "club_admin", immediate: true },
  "accounting.reopening_decided": { category: "club_admin" },
  // Retention (#28): a fiscal year is deleted on a date 90 days away; those
  // who read the books may export it (SIE) first. Fixed text, no amounts.
  "accounting.fiscal_year_purge_soon": { category: "club_admin" },
  // The last fiscal year ends without a next one (issue 69): 30 days before,
  // on its last day and once after, to those who may make the next.
  "accounting.fiscal_year_ending": { category: "club_admin" },
  // Payments (P3.6): a receipt and a refund, to the payer, always by e-mail
  // too (proof of payment). Fixed texts with a link, never an amount or a
  // name in push.
  "payment.receipt": { category: "account", mandatoryEmail: true, immediate: true },
  "payment.refunded": { category: "account", mandatoryEmail: true, immediate: true },
  // A payment or refund without an answer from the provider: to those who
  // refund (the treasurers), who can look in Swish. Fixed text.
  "payment.needs_attention": { category: "club_admin", immediate: true },
  // Member fees (P3.7): an invoice, a credit note and a reminder to the
  // payer (a guardian for a child), always by e-mail too. Fixed texts with a
  // link, never an amount or a name.
  "fee.invoice": { category: "account", mandatoryEmail: true, immediate: true },
  "fee.credit_note": { category: "account", mandatoryEmail: true, immediate: true },
  "fee.reminder": { category: "account", mandatoryEmail: true, immediate: true },
  // A friendly notice before the due date: membership, not account, so that
  // one can turn it off ("account" stays e-mail only, every type mandatory).
  "fee.due_soon": { category: "membership" },
  // Team cash desks (P3.8): a contribution asked for and a keeper's
  // reminder, to the payer or the guardians (never a child); fixed texts
  // with a link, never an amount or a name.
  "cash_desk.contribution": { category: "account", mandatoryEmail: true, immediate: true },
  "cash_desk.contribution_reminder": {
    category: "account",
    mandatoryEmail: true,
    immediate: true,
  },
  // Background checks (P2.8): one's own check ends soon; the club's
  // follow-up (counts, never names) to those who follow up.
  "background_check.expiring": { category: "account", mandatoryEmail: true },
  "background_check.follow_up": { category: "club_admin" },
  // Automations (P3.18, ADR 0066): a club's message (the text is on its
  // page, never in the notice); a welcome, one per membership, is always
  // emailed (maintainer decision 3); an installation paused, to its managers.
  "automation.message": { category: "club" },
  "automation.welcome": { category: "club", mandatoryEmail: true, immediate: true },
  "automation.notice": { category: "club_admin" },
  "automation.paused": { category: "club_admin", immediate: true },
  "duty.assigned": { category: "duties" },
  // The public page (P3.11 part B, ADR 0077): a post or picture to look at
  // (at once, to those who may publish), one's own post published or sent
  // back, a picture that is not shown, and that one (or one's child) is
  // shown there. Fixed texts: never a title, a name or why in push.
  "public_post.waiting": { category: "website", immediate: true },
  "public_post.reported": { category: "website", immediate: true },
  "public_post.published": { category: "website" },
  "public_post.returned": { category: "website" },
  "public_picture.held": { category: "website" },
  "public_page.shown": { category: "website" },
  // Posts inside the club (P3.29, ADR 0094): to read first, reported, one's
  // own is out, a new one in a group (only for those who asked), and one by
  // somebody under age, to the group's leaders. Fixed texts here too.
  "post.waiting": { category: "website", immediate: true },
  "post.reported": { category: "website", immediate: true },
  "post.published": { category: "website" },
  "post.new": { category: "website" },
  "post.by_child": { category: "website" },
  "duty.swap": { category: "duties", immediate: true },
  // Questions about personal data (P3.31, ADR 0091): fixed texts, never what
  // was asked, by whom or about whom. A deadline is behind them, so the
  // emails cannot be turned off.
  "privacy_case.received": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "privacy_case.due_soon": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "privacy_case.overdue": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "privacy_case.answered": { category: "account", mandatoryEmail: true, immediate: true },
  "privacy_case.opened": { category: "account", mandatoryEmail: true, immediate: true },
  "privacy_case.extended": { category: "account", mandatoryEmail: true, immediate: true },
  // Assessments (part B) wait for people, not for a day the law sets.
  "privacy_assessment.asked": { category: "club_admin" },
  "privacy_assessment.written": { category: "club_admin" },
  "privacy_assessment.advised": { category: "club_admin" },
  "privacy_assessment.decided": { category: "club_admin" },
  // Personal data breaches (part C): 72 hours, and never what happened.
  "privacy_breach.recorded": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "privacy_breach.due_soon": { category: "club_admin", mandatoryEmail: true, immediate: true },
  "privacy_breach.overdue": { category: "club_admin", mandatoryEmail: true, immediate: true },
  // Announcements (P2.3, ADR 0053): emailed at once; important ones to
  // everyone whatever their settings (never to an address that bounced).
  "announcement.sent": { category: "announcements", immediate: true },
  "announcement.important": { category: "announcements", mandatoryEmail: true, immediate: true },
  "family.accepted": { category: "family" },
  "family.own_login_age": { category: "family" },
  "family.adult": { category: "family" },
  "family.adult_ended": { category: "family" },
  "account.email.changed": { category: "account", mandatoryEmail: true, immediate: true },
  "privacy.export.ready": { category: "account", mandatoryEmail: true, immediate: true },
  "account.deletion.scheduled": { category: "account", mandatoryEmail: true, immediate: true },
  "account.deletion.blocked": { category: "account", mandatoryEmail: true, immediate: true },
  "person.erasure.scheduled": { category: "family", mandatoryEmail: true, immediate: true },
  // Another full guardian turned a child's protection off (P1.12).
  "family.protection.removed": { category: "family", mandatoryEmail: true, immediate: true },
  // Calendar subscriptions (P1.11, decision 10): the system revoked a feed.
  "calendar.feed.revoked": { category: "account", mandatoryEmail: true, immediate: true },
  // Groups for one occasion (P3.39 part C): a question to a team's leaders, the
  // answer to those who asked, and that a team is no longer in it.
  "occasion.group.asked": { category: "leader", immediate: true },
  "occasion.group.joined": { category: "leader" },
  "occasion.group.declined": { category: "leader" },
  "occasion.group.left": { category: "leader", immediate: true },
  // Waiting lists (P1.10a, P1.10b, ADR 0043). The offer's email cannot be
  // turned off (a deadline); the others follow the category's settings.
  "waitlist.entry.created": { category: "waitlist" },
  // To those who may admit (P1.14).
  "waitlist.entry.received": { category: "waitlist" },
  "waitlist.offer.sent": { category: "waitlist", mandatoryEmail: true, immediate: true },
  "waitlist.offer.expired": { category: "waitlist", immediate: true },
  "waitlist.admitted": { category: "waitlist", immediate: true },
  "waitlist.entry.closed": { category: "waitlist", immediate: true },
} as const satisfies Record<string, NotificationTypeInfo>;
export type NotificationType = keyof typeof NOTIFICATION_TYPES;
export const NOTIFICATION_TYPE_NAMES = Object.keys(NOTIFICATION_TYPES) as NotificationType[];

export const isNotificationType = (value: string): value is NotificationType =>
  Object.hasOwn(NOTIFICATION_TYPES, value);

export function notificationTypeInfo(type: NotificationType): NotificationTypeInfo {
  return NOTIFICATION_TYPES[type];
}

/** Categories with a type whose email cannot be turned off. */
export const MANDATORY_EMAIL_CATEGORIES: readonly NotificationCategory[] = [
  ...new Set(
    Object.values(NOTIFICATION_TYPES as Record<string, NotificationTypeInfo>)
      .filter((t) => t.mandatoryEmail)
      .map((t) => t.category),
  ),
];

/** The daily email goes out at this local time (decision 16, not a setting). */
export const DIGEST_LOCAL_TIME = "17:00";
/** Every notice reaches the person at least this long before what it is about (decision 17). */
export const NOTICE_LEAD_HOURS = 24;
/** Changes, cancellations and moves of activities further ahead are not news yet. */
export const NOTICE_HORIZON_DAYS = 14;

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/** `accounts.notification_settings`: missing keys mean the defaults, so `{}` is valid. */
export const NotificationSettingsSchema = z
  .object({
    categories: z
      .partialRecord(
        z.enum(NOTIFICATION_CATEGORIES),
        z.object({ email: z.enum(EMAIL_MODES), push: z.boolean() }).partial(),
      )
      .optional(),
    /** Push is held during these hours (recipient's time zone); null: off. */
    quietHours: z.object({ from: clock, to: clock }).nullable().optional(),
    /** Off: push notifications say only "New notification from Laganda". */
    pushPreview: z.boolean().optional(),
  })
  .openapi("NotificationSettings");
export type NotificationSettings = z.infer<typeof NotificationSettingsSchema>;

export const DEFAULT_QUIET_HOURS = { from: "21:00", to: "07:00" } as const;

export interface EffectiveSettings {
  categories: Record<NotificationCategory, CategoryDefaults>;
  quietHours: { from: string; to: string } | null;
  pushPreview: boolean;
}

/** The settings with the defaults filled in; mandatory email categories keep email on. */
export function effectiveSettings(
  stored: unknown,
  sinceLevels: readonly NotificationCategory[] = CATEGORIES_SINCE_LEVELS,
): EffectiveSettings {
  const parsed = NotificationSettingsSchema.safeParse(stored ?? {});
  const settings: NotificationSettings = parsed.success ? parsed.data : {};
  const categories = Object.fromEntries(
    NOTIFICATION_CATEGORIES.map((category) => [
      category,
      { ...CATEGORY_DEFAULTS[category], ...settings.categories?.[category] },
    ]),
  ) as Record<NotificationCategory, CategoryDefaults>;
  const unchosen = sinceLevels.filter((category) => !settings.categories?.[category]);
  if (unchosen.length > 0) {
    const level = noticeLevelOf(
      NOTIFICATION_CATEGORIES.filter((category) => !unchosen.includes(category)).map(
        (category) => ({ category, ...categories[category] }),
      ),
    );
    if (level) for (const c of unchosen) categories[c] = levelChoice(level, c);
  }
  return {
    categories,
    quietHours: settings.quietHours === undefined ? DEFAULT_QUIET_HOURS : settings.quietHours,
    pushPreview: settings.pushPreview ?? true,
  };
}

// --- API ---------------------------------------------------------------------------

export const NotificationSchema = z
  .object({
    id: z.uuid(),
    type: z.string(),
    category: z.string(),
    club: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    /** Where the notice leads in the apps (a path with IDs only). */
    link: z.string(),
    /** The people it is about (wards, a player); hidden people are left out. */
    about: z.array(PersonSummarySchema),
    title: z.string(),
    body: z.string(),
    createdAt: z.iso.datetime({ offset: true }),
    readAt: z.iso.datetime({ offset: true }).nullable(),
  })
  .openapi("Notification");
export type NotificationItem = z.infer<typeof NotificationSchema>;

export const NotificationListQuerySchema = z.object({
  cursor: z.uuid().optional(),
  unread: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  category: z.enum(NOTIFICATION_CATEGORIES).optional(),
});
export type NotificationListQuery = z.infer<typeof NotificationListQuerySchema>;

export const NotificationListSchema = z
  .object({ items: z.array(NotificationSchema), nextCursor: z.uuid().nullable() })
  .openapi("NotificationList");
export type NotificationList = z.infer<typeof NotificationListSchema>;

/** At most this many are counted (the badge shows "99+"). */
export const UNREAD_COUNT_CAP = 100;

export const UnreadCountSchema = z
  .object({ count: z.number().int().min(0).max(UNREAD_COUNT_CAP) })
  .openapi("UnreadNotificationCount");

export const MarkNotificationsReadSchema = z
  .union([
    z.object({ ids: z.array(z.uuid()).min(1).max(100) }).strict(),
    z.object({ before: z.uuid() }).strict(),
  ])
  .openapi("MarkNotificationsRead");
export type MarkNotificationsReadInput = z.infer<typeof MarkNotificationsReadSchema>;

export const NotificationSettingsResponseSchema = z
  .object({
    categories: z.array(
      z.object({
        category: z.enum(NOTIFICATION_CATEGORIES),
        email: z.enum(EMAIL_MODES),
        push: z.boolean(),
        /** The email cannot be turned off for some of its notices. */
        emailMandatory: z.boolean(),
      }),
    ),
    quietHours: z.object({ from: clock, to: clock }).nullable(),
    pushPreview: z.boolean(),
    /** Channels this server has (push only with a push provider). */
    channels: z.array(z.enum(NOTIFICATION_CHANNELS)),
  })
  .openapi("NotificationSettingsResponse");
export type NotificationSettingsResponse = z.infer<typeof NotificationSettingsResponseSchema>;

/**
 * What the clubs' automations send me or my children by themselves (P3.10):
 * the automations' names per club, for those with any (at most 100 a club).
 */
export const MessageAutomationsSchema = z
  .object({
    clubs: z.array(
      z.object({
        club: z.object({ id: z.uuid(), name: z.string() }),
        automations: z.array(z.object({ name: z.string(), group: z.string().nullable() })),
      }),
    ),
  })
  .openapi("MessageAutomations");
export type MessageAutomations = z.infer<typeof MessageAutomationsSchema>;

export const UpdateNotificationSettingsSchema = z
  .object({
    categories: z.array(
      z.object({
        category: z.enum(NOTIFICATION_CATEGORIES),
        email: z.enum(EMAIL_MODES),
        push: z.boolean(),
      }),
    ),
    quietHours: z.object({ from: clock, to: clock }).nullable(),
    pushPreview: z.boolean(),
  })
  .strict()
  .openapi("UpdateNotificationSettings");
export type UpdateNotificationSettingsInput = z.infer<typeof UpdateNotificationSettingsSchema>;

export const PUSH_PLATFORMS = ["ios", "android"] as const;

export const RegisterPushDeviceSchema = z
  .object({
    /** The Expo push token ("ExponentPushToken[…]"). */
    token: z.string().min(10).max(200),
    platform: z.enum(PUSH_PLATFORMS),
    appVariant: z.string().max(40).default("production"),
  })
  .strict()
  .openapi("RegisterPushDevice");
export type RegisterPushDeviceInput = z.input<typeof RegisterPushDeviceSchema>;

export const PushDeviceSchema = z
  .object({
    id: z.uuid(),
    platform: z.enum(PUSH_PLATFORMS),
    appVariant: z.string(),
    lastSeenAt: z.iso.datetime({ offset: true }),
  })
  .openapi("PushDevice");

export const PushDeviceListSchema = z
  .object({ items: z.array(PushDeviceSchema) })
  .openapi("PushDeviceList");

const unsubscribeTokenSchema = z.string().min(20).max(300);

/**
 * The unsubscribe page posts the token as JSON; mail clients' one-click
 * unsubscribe (RFC 8058) posts "List-Unsubscribe=One-Click" as a form with
 * the token in the query.
 */
export const UnsubscribeSchema = z
  .object({
    token: unsubscribeTokenSchema.optional(),
    "List-Unsubscribe": z.literal("One-Click").optional(),
  })
  .strict()
  .openapi("Unsubscribe");
export type UnsubscribeInput = z.infer<typeof UnsubscribeSchema>;

export const UnsubscribeQuerySchema = z.object({ token: unsubscribeTokenSchema.optional() });

export const UnsubscribeResultSchema = z
  .object({ category: z.enum(NOTIFICATION_CATEGORIES) })
  .openapi("UnsubscribeResult");

export const PushDeviceParamsSchema = z.object({ deviceId: z.uuid() });
