// SPDX-License-Identifier: AGPL-3.0-only
// The outbox handler of notifications (P1.7, ADR 0039): turns domain events
// into notices for the people concerned and their guardians. Debounced
// kinds (changes of an activity or series, a late "not coming") are
// enqueued as `notifications:fanout` jobs with a job key, so a burst of
// changes gives one notice that reads the state when it runs.
//
// The account-bound emails of P1.1–P1.6 (decisions on requests, managers,
// exports, imports, family, offered places) moved here: their recipients
// come from the original email code (mail.ts, captured instead of sent),
// they get an inbox entry and push, and their email is rendered by that
// code when the delivery is sent, unchanged. Emails to an address without
// an account (invitations) stay in mail.ts.

import {
  operatorInvitationWait,
  type OutboxEvent,
  type OutboxHandler,
  sql,
  type Tx,
} from "@laganda/db";
import { localeOf, roleDisplayName } from "@laganda/i18n";
import {
  DOMAIN_EVENTS,
  type DomainEventType,
  NOTICE_HORIZON_DAYS,
  NOTICE_LEAD_HOURS,
  type NotificationType,
} from "@laganda/shared";

import { clubHolders } from "../holders.ts";
import { mailHandler, type MailHandlerOptions, memoryMailProvider } from "../mail.ts";
import { fiscalYearPurgeDate } from "../tasks/accounting.ts";
import { type Channels, createNotices, debounce, type Notice } from "./fanout.ts";
import { forumNotices } from "./forum.ts";
import { MATCH_MOVE_EVENTS, matchMoveNotices } from "./match-moves.ts";
import {
  activeOperators,
  type ActivityFacts,
  activityFacts,
  activityParams,
  assessmentPeople,
  bookingRequestFacts,
  breachPeople,
  developmentConversationToTell,
  developmentPlanReaders,
  dutyShiftFacts,
  eventAudience,
  eventFacts,
  eventParams,
  filmAudience,
  groupLeaders,
  groupPlanners,
  insidePostApprovers,
  insidePostReaders,
  matchCalendar,
  offeredDevelopmentPlan,
  participants,
  postReach,
  privacyCaseAsker,
  privacyCasePeople,
  publicPostApprovers,
  publicPostPeople,
  registrants,
  RIGHTS,
  toldOfActivities,
  trainingPeople,
  useClub,
  waitingDevelopmentPlan,
  withGuardians,
  workoutComment,
} from "./recipients.ts";
import {
  adultFriendReportNotices,
  friendCommentNotices,
  friendProgrammeNotices,
  friendshipNotices,
} from "./training-friends.ts";
import { reportNotices } from "./waiting-reports.ts";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
export const ACTIVITY_DEBOUNCE_MS = 10 * MINUTE_MS;
export const LATE_DECLINE_DEBOUNCE_MS = 5 * MINUTE_MS;

/** Events whose (account-bound) email moved into notifications. */
export const MOVED_EVENTS = [
  "join_request.decided",
  "club_creation_request.decided",
  "club.manager.changed",
  "members.exported",
  "members.import.finished",
  "guardianship.invitation.accepted",
  "guardianship.ward.own_login_age",
  "guardianship.ward.adult",
  "guardianship.adult.ended",
  "event.offer.made",
] as const satisfies readonly DomainEventType[];
type MovedEvent = (typeof MOVED_EVENTS)[number];

export interface NotificationsOptions {
  channels: Channels;
  /** The email code of the moved events (webUrl, invitation key); needed with or without SMTP. */
  mail: Omit<MailHandlerOptions, "provider">;
  now?: () => Date;
}

/** For one notice: who gets the original email, the original event kept to render it again. */
export interface MovedOrigin {
  type: MovedEvent;
  payload: Record<string, unknown>;
  idempotencyKey: string;
}

/**
 * Runs the original email code of a moved event without sending: the
 * messages it would send, by recipient person. Used to find the recipients
 * (fan-out) and to render a recipient's email (delivery).
 */
export async function movedEmails(
  tx: Tx,
  options: Omit<MailHandlerOptions, "provider">,
  origin: MovedOrigin,
): Promise<Map<string, { to: string; subject: string; text: string; messageId: string }>> {
  const capture = memoryMailProvider();
  await mailHandler({ ...options, provider: capture }).handle(
    { id: origin.idempotencyKey, clubId: null, ...origin } as unknown as OutboxEvent,
    tx,
  );
  return new Map(capture.sent.map((m) => [m.messageId.slice(m.messageId.lastIndexOf(".") + 1), m]));
}

/**
 * Whether the member (`cm`) has a notice of being named in the chat after what
 * they have read: its key holds the message (notifications_dedupe_unique).
 */
/** Work on the server (P3.26 parts E and E2): a new version, or the rest. */
const NOTICE_OF_SERVER = {
  version: { ok: "platform.server.updated", failed: "platform.server.update_failed" },
  rest: { ok: "platform.server.maintained", failed: "platform.server.maintenance_failed" },
} as const;

const toldOfUnreadName = (chatId: string) => sql`EXISTS (
  SELECT 1 FROM public.notifications n WHERE n.recipient_person_id = cm.person_id
    AND n.dedupe_key > (${`chat.mention:${chatId}:`}::text || coalesce(cm.last_read_message_id::text, ''))
    AND n.dedupe_key < ${`chat.mention:${chatId}:g`})`;

/**
 * Notices to those a message names with "@" (P3.44): unless they have turned
 * the chat's notices off, also when an earlier notice from the chat is unread,
 * but one of these per chat until they have read what it was about. Which
 * chat, never by whom or what was written (ADR 0047 rule 13). With
 * `mentionIds` only those: an edit names somebody new, maybe in a message they
 * have read; then one until they read further.
 */
async function namedInChat(
  tx: Tx,
  event: { clubId: string; chatId: string; messageId: string; mentionIds?: string[] },
): Promise<Notice[]> {
  const { clubId, chatId, messageId, mentionIds } = event;
  // Two messages at once must not both find that nothing has been told.
  await tx.execute(sql`
    SELECT pg_advisory_xact_lock(hashtextextended(${`chat.mention:${chatId}`}, 0))
    WHERE EXISTS (SELECT 1 FROM public.chat_message_mentions WHERE message_id = ${messageId}::uuid)`);
  const { rows } = await tx.execute<{
    person_id: string;
    about: string;
    name: string | null;
    kind: string;
  }>(sql`
    SELECT cm.person_id, greatest(m.id::text, cm.last_read_message_id::text) AS about, c.name, c.kind
    FROM public.chat_messages m
    JOIN public.chats c ON c.id = m.chat_id
    JOIN public.chat_members cm ON cm.chat_id = m.chat_id AND cm.person_id IN (
      SELECT x.person_id FROM public.chat_message_mentions x WHERE x.message_id = m.id
        ${mentionIds ? sql`AND x.id = ANY (${`{${mentionIds.join(",")}}`}::uuid[])` : sql``})
    WHERE m.id = ${messageId}::uuid AND m.chat_id = ${chatId}::uuid AND m.hidden_at IS NULL
      AND cm.status = 'active' AND cm.push <> 'off'
      AND cm.person_id IS DISTINCT FROM m.sender_person_id
      ${mentionIds ? sql`` : sql`AND (cm.last_read_message_id IS NULL OR cm.last_read_message_id < m.id)`}
      AND NOT ${toldOfUnreadName(chatId)}`);
  return rows.map((r) => ({
    recipientPersonId: r.person_id,
    clubId,
    type: "chat.mention" as const,
    subjectType: "chat",
    subjectId: chatId,
    about: [],
    params: { chatName: r.kind === "direct" ? null : r.name, direct: r.kind === "direct" },
    dedupeKey: `chat.mention:${chatId}:${r.about}`,
  }));
}

/** The person's time zone for dates in notices (the account's, else Stockholm). */
async function accountTimeZone(tx: Tx, personId: string): Promise<string> {
  const { rows } = await tx.execute<{ time_zone: string | null }>(
    sql`SELECT time_zone FROM public.accounts WHERE person_id = ${personId}`,
  );
  return rows[0]?.time_zone ?? "Europe/Stockholm";
}

/** The club's administrators and the chair (P1.15 A3), distinct. */
export async function administratorsAndChair(tx: Tx, clubId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    ${clubHolders(clubId, "club.roles.manage")}
    UNION
    ${clubHolders(clubId, "club.managers.claim")}`);
  return rows.map((r) => r.person_id);
}

/**
 * Who hears of something new in a support case (P3.26 part D). The club: the
 * one who wrote it, or everybody who may write to the support once they no
 * longer may. The support: whoever handles it, or all of it before anybody
 * does; never the one who wrote it.
 */
async function supportCaseRecipients(
  tx: Tx,
  clubId: string,
  caseId: string,
  to: "support" | "club",
): Promise<string[]> {
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    WITH c AS (SELECT created_by_person_id AS author, handled_by_person_id AS handler
      FROM public.support_cases WHERE id = ${caseId}::uuid AND club_id = ${clubId}::uuid),
    able AS (${
      to === "club"
        ? clubHolders(clubId, "club.support.manage")
        : sql`SELECT o.person_id FROM public.platform_operators o
            JOIN public.platform_operator_capabilities k ON k.person_id = o.person_id
            CROSS JOIN c WHERE o.valid_to IS NULL AND k.valid_to IS NULL AND k.capability = 'support'
              AND o.person_id IS DISTINCT FROM c.author`
    })
    SELECT able.person_id FROM able CROSS JOIN c
    WHERE able.person_id = ${to === "club" ? sql`c.author` : sql`c.handler`}
      OR NOT EXISTS (SELECT 1 FROM able a WHERE a.person_id = ${to === "club" ? sql`c.author` : sql`c.handler`})`);
  return rows.map((r) => r.person_id);
}

async function suspensionFacts(
  tx: Tx,
  suspensionId: string,
): Promise<{
  target: string;
  requestedBy: string;
  confirmedBy: string | null;
  reason: string;
} | null> {
  const { rows } = await tx.execute<{
    target_person_id: string;
    requested_by_person_id: string;
    confirmed_by_person_id: string | null;
    reason: string;
  }>(sql`
    SELECT target_person_id, requested_by_person_id, confirmed_by_person_id, reason
    FROM public.administrator_suspensions WHERE id = ${suspensionId}`);
  const row = rows[0];
  return row
    ? {
        target: row.target_person_id,
        requestedBy: row.requested_by_person_id,
        confirmedBy: row.confirmed_by_person_id,
        reason: row.reason,
      }
    : null;
}

async function graceOf(tx: Tx, clubId: string): Promise<Date | null> {
  const { rows } = await tx.execute<{ grace_until: string | null }>(sql`
    SELECT administrators_grace_until AS grace_until FROM public.clubs WHERE id = ${clubId}`);
  return rows[0]?.grace_until ? new Date(rows[0].grace_until) : null;
}

/** Notices created per statement for an announcement's audience (P2.3). */
const ANNOUNCEMENT_BATCH = 1000;

/** The waiting-list events that become notices (P1.10a, P1.10b). */
const WAITLIST_EVENTS = [
  "waitlist.entry.created",
  "waitlist.offer.sent",
  "waitlist.offer.expired",
  "waitlist.admitted",
  "waitlist.entry.closed",
] as const;

export function notificationsHandler(options: NotificationsOptions): OutboxHandler {
  const now = () => options.now?.() ?? new Date();
  const notify = (tx: Tx, notices: Notice[]) =>
    createNotices(tx, notices, { channels: options.channels, now: now() });

  return {
    name: "notifications",
    types: [
      "activity.changed",
      "activity_series.changed",
      "activity.invitees.changed",
      // A call-up taken back (P2.10).
      "activity.callup.revoked",
      // "Done" in attendance (P3.33).
      "attendance.done",
      "activity.response.changed",
      "event.changed",
      "event.registration.changed",
      "account.email.changed",
      "membership.left",
      "assignment.ended",
      // Groups for one occasion (P3.39 part C).
      "occasion.group.asked",
      "occasion.group.answered",
      // Club-defined roles (P1.15 A2).
      "roles.manager_split",
      "role.changed",
      "role.updated",
      "role.self_assigned",
      "role.unassigned",
      // At least two administrators (P1.15 A3).
      "administrator.suspension.requested",
      "administrator.suspended",
      "administrator.suspension.closed",
      "administrator.added",
      "club.administrators.grace_started",
      // Child safety in chat (P2.1 part B).
      "chat.report.created",
      "chat.report.read_requested",
      "chat.message.moderated",
      "chat.member.muted",
      "chat.message.created",
      "chat.message.named",
      // Documents (P2.2 part B).
      "document.published",
      "document.deletion_soon",
      // Governing documents (P2.4): adopted, a signature requested.
      "document.adopted",
      "document.signature_requested",
      // Car pooling (P2.5).
      "carpool.changed",
      // Volunteer duties (P2.6).
      "duty.changed",
      "expense_claim.submitted",
      "expense_claim.decided",
      // Facility booking (P3.15): to decide, waiting, answered, taken away.
      "booking_request.created",
      "booking_request.waiting",
      "booking_request.answered",
      "booking.cancelled",
      // A place in another system (P3.15 part D): taken back, and a stop.
      "booking.displaced",
      "booking.missing",
      "integration.stopped",
      // A team's calendar link (P3.43): new and changed matches, questions, a stop.
      "match_calendar.changed",
      "match_calendar.asked",
      "match_calendar.failing",
      // Moving a match between clubs (P3.42 part D): never the reason or a name.
      ...MATCH_MOVE_EVENTS,
      // Sponsors (P3.12): an agreement ends soon.
      "sponsor_agreement.ending",
      // Film for the team's own learning (P4.1).
      "film.ready",
      "film.agreement.asked",
      "member.question.asked",
      "film.agreement.answered",
      "film.requested",
      "film.turned_on",
      // Sharing workouts with a team's leaders (P3.25 part D).
      "workout_share.new_leader",
      "workout_comment.written",
      "workout_comment.reported",
      "training_tip.sent",
      // Friends (P3.25 part E).
      "training_friend.asked",
      "training_friend.accepted",
      "training_friend.code_used",
      "friend_comment.written",
      "friend_comment.reported",
      "friend_programme.given",
      "friend_programme.reported",
      // Programmes that a leader gives (P3.38 part B).
      "given_programme.given",
      "given_programme.changed",
      "given_programme.reported",
      // Plans for one person's development (P3.41).
      "development_plan.offered",
      "development_plan.waiting",
      "development_plan.written",
      "development_plan.message_written",
      "development_plan.adult",
      "development_plan.followup_day",
      "development_plan.new_leader",
      "development_plan.turned_off",
      // Where the money goes (D.2): the members see it in 30 days.
      "money_flow.announced",
      // Shared training content that an operator hid or shows again (P3.13).
      "shared_content.hidden",
      "shared_content.restored",
      // Paying claims and buying out duties (P3.9).
      "expense_claim.paid",
      "expense_payout.needs_attention",
      "expense_payout_account.changed",
      "duty.buyout",
      // The public page (P3.11 part B): to look at, published, sent back, a
      // picture held back, and being shown there.
      "public_post.waiting",
      "public_post.reported",
      "public_post.published",
      "public_post.returned",
      "public_picture.held",
      "public_post.shown",
      "public_post.inside",
      // Questions about personal data (P3.31).
      "privacy_case.received",
      "privacy_case.due_soon",
      "privacy_case.overdue",
      "privacy_case.answered",
      "privacy_case.opened",
      "privacy_case.extended",
      "privacy_assessment.asked",
      "privacy_assessment.written",
      "privacy_assessment.advised",
      "privacy_assessment.decided",
      "privacy_breach.recorded",
      "privacy_breach.due_soon",
      "privacy_breach.overdue",
      // Grant reports (P2.7 part C): a deadline near.
      "grant.deadline.near",
      // Bookkeeping (P3.5): a reopening requested or ended.
      "accounting.reopening.requested",
      "accounting.reopening.decided",
      // Retention (#28): a fiscal year is deleted in 90 days.
      "accounting.fiscal_year.purge_soon",
      // The last fiscal year ends without a next one (issue 69).
      "accounting.fiscal_year.ending",
      // Payments (P3.6): the receipt, a refund.
      "payment.paid",
      "payment.refunded",
      "payment.needs_attention",
      // Member fees (P3.7): an invoice or credit note, a reminder, a notice before the due date.
      "invoice.issued",
      "invoice.reminded",
      "invoice.due_soon",
      // Team cash desks (P3.8): a contribution asked for, a keeper's reminder.
      "cash_desk.contribution_requested",
      "cash_desk.contribution_reminded",
      // Background checks (P2.8): a check ends soon; the club's weekly follow-up.
      "background_check.expiring",
      "background_check.follow_up",
      // Announcements (P2.3).
      "announcement.sent",
      "announcement.withdrawn",
      ...WAITLIST_EVENTS,
      // An operator's invitation to become manager (P3.26).
      "club.manager.invited",
      "club.manager.invitation_accepted",
      // A case with the support (P3.26 part D): something new for the other side.
      "support.case.changed",
      "platform.server.updated",
      // The forum (P3.42 part B): never what was written, or by whom.
      "forum.post.written",
      "forum.decision.made",
      "forum.decision.answered",
      "forum.report.written",
      "forum.decision.objected",
      "forum.moderator.asked",
      "forum.moderator.left",
      "forum.waiting.raised",
      "forum.request.written",
      "forum.member.let_in",
      "forum.club.invited",
      "forum.chat.written",
      "club.privacy_policy.published",
      // The money for running the installation (D.1).
      "ops.costs.low",
      // The room for training programmes' pictures and films (P3.38).
      "ops.storage.low",
      // A known vulnerability that may matter (S.8).
      "ops.vulnerability.found",
      // A function of the installation, on or off (P3.46).
      "ops.feature.changed",
      // Somebody asks to start a club (ADR 0018).
      "club_creation_request.created",
      "ops.secret.changed",
      "privacy.export.ready",
      "privacy.erasure.scheduled",
      "privacy.erasure.blocked",
      "calendar.feed.revoked",
      "person.protection.changed",
      // Profile pictures (P3.3): a leader took one away.
      "person.picture.removed",
      "person.birth_date.added",
      // Billing (P1.13; published only with billing on).
      "billing.invoice.issued",
      "billing.invoice.overdue",
      "billing.subscription.changed",
      "billing.card.failed",
      // Automations (P3.18): a club's messages and notices, a paused installation.
      "automation.messages.created",
      "automation.paused",
      ...MOVED_EVENTS,
    ],
    async handle(event, tx) {
      const at = now();
      switch (event.type) {
        case "activity.changed": {
          const { clubId, activityId, change } = DOMAIN_EVENTS["activity.changed"].parse(
            event.payload,
          );
          if (change === "updated") {
            await debounce(
              tx,
              `notify:activity:${activityId}`,
              { kind: "activity", clubId, activityId },
              ACTIVITY_DEBOUNCE_MS,
              at,
            );
            return;
          }
          if (change === "deleted") return;
          const a = await activityFacts(tx, clubId, activityId);
          if (!a || a.startsAt.getTime() <= at.getTime()) return;
          const withinHorizon = a.startsAt.getTime() <= at.getTime() + NOTICE_HORIZON_DAYS * DAY_MS;
          let type: NotificationType;
          if (change === "created") {
            // Sessions of a series are announced with the series, not one by one.
            if (a.seriesId || a.status !== "scheduled") return;
            if (!withinHorizon && a.responseMode !== "requested") return;
            type = "activity.added";
          } else {
            if (!withinHorizon) return;
            type = change === "cancelled" ? "activity.cancelled" : "activity.restored";
          }
          const people = await withGuardians(tx, await participants(tx, a.id), RIGHTS.schedule);
          await notify(
            tx,
            [...people].map(([recipient, about]) => ({
              recipientPersonId: recipient,
              clubId,
              type,
              subjectType: "activity",
              subjectId: a.id,
              about,
              params: activityParams(a),
              dedupeKey: `activity:${a.id}:${change}:${a.sequence}`,
              dueAt: a.respondBy && change === "created" ? a.respondBy : a.startsAt,
            })),
          );
          return;
        }
        case "activity_series.changed": {
          const { clubId, seriesId, change } = DOMAIN_EVENTS["activity_series.changed"].parse(
            event.payload,
          );
          // New series: their groups see them in the calendar; changes are news.
          if (change === "created") return;
          await debounce(
            tx,
            `notify:series:${seriesId}`,
            { kind: "series", clubId, seriesId },
            ACTIVITY_DEBOUNCE_MS,
            at,
          );
          return;
        }
        case "activity.invitees.changed": {
          const { clubId, activityId, added, removed } = DOMAIN_EVENTS[
            "activity.invitees.changed"
          ].parse(event.payload);
          const a = await activityFacts(tx, clubId, activityId);
          if (!a || a.status !== "scheduled" || a.startsAt.getTime() <= at.getTime()) return;
          // At once, however far ahead (decision 7): people answer early.
          const notices: Notice[] = [];
          for (const [change, ids] of [
            ["added", added],
            ["removed", removed],
          ] as const) {
            const people = await withGuardians(tx, ids, RIGHTS.schedule);
            for (const [recipient, about] of people) {
              notices.push({
                recipientPersonId: recipient,
                clubId,
                type: change === "added" ? "callup.added" : "callup.removed",
                subjectType: "activity",
                subjectId: a.id,
                about,
                params: activityParams(a),
                dedupeKey: `callup:${a.id}:${change}:${event.idempotencyKey}`,
                dueAt: a.respondBy ?? a.startsAt,
              });
            }
          }
          await notify(tx, notices);
          return;
        }
        case "activity.callup.revoked": {
          // The person and their guardians (view_schedule), at once. The
          // reason is free text, so it is shown in the app, never in the
          // notice; one notice per person for a series' change (P2.10).
          const { clubId, activityIds, personIds } = DOMAIN_EVENTS["activity.callup.revoked"].parse(
            event.payload,
          );
          const coming: ActivityFacts[] = [];
          for (const id of activityIds) {
            const a = await activityFacts(tx, clubId, id);
            if (a && a.status === "scheduled" && a.startsAt.getTime() > at.getTime())
              coming.push(a);
          }
          coming.sort((x, y) => x.startsAt.getTime() - y.startsAt.getTime());
          const first = coming[0];
          if (!first) return;
          const people = await withGuardians(tx, personIds, RIGHTS.schedule);
          await notify(
            tx,
            [...people].map(([recipient, about]) => ({
              recipientPersonId: recipient,
              clubId,
              type: "callup.revoked" as const,
              // The first session (also for a series): its page shows the reason.
              subjectType: "activity",
              subjectId: first.id,
              about,
              params: { ...activityParams(first), count: coming.length },
              dedupeKey: `callup:revoked:${event.idempotencyKey}`,
              dueAt: first.startsAt,
            })),
          );
          return;
        }
        case "attendance.done": {
          // To the guardians only (never the child, nor the leader who said
          // so), each for themselves: nothing says who else was told. Held
          // over the night only once the activity is over.
          const p = DOMAIN_EVENTS["attendance.done"].parse(event.payload);
          const a = await activityFacts(tx, p.clubId, p.activityId);
          if (!a) return;
          const notices: Notice[] = [];
          for (const change of ["absent", "arrived"] as const) {
            for (const [recipient, about] of await withGuardians(tx, p[change], RIGHTS.schedule)) {
              if (about.length === 0 || recipient === p.byPersonId) continue;
              notices.push({
                recipientPersonId: recipient,
                clubId: p.clubId,
                type: `attendance.${change}`,
                subjectType: "activity",
                subjectId: a.id,
                about,
                params: activityParams(a),
                dedupeKey: `attendance:${a.id}:${change}:${event.idempotencyKey}`,
                dueAt: a.endsAt.getTime() > at.getTime() ? a.endsAt : null,
              });
            }
          }
          await notify(tx, notices);
          return;
        }
        case "activity.response.changed": {
          const { clubId, activityId, personId, change } = DOMAIN_EVENTS[
            "activity.response.changed"
          ].parse(event.payload);
          if (change !== "set") return;
          const a = await activityFacts(tx, clubId, activityId);
          if (!a || a.status !== "scheduled" || a.startsAt.getTime() <= at.getTime()) return;
          const late =
            (a.respondBy !== null && a.respondBy.getTime() < at.getTime()) ||
            a.startsAt.getTime() - at.getTime() <= NOTICE_LEAD_HOURS * HOUR_MS;
          if (!late) return;
          // The job reads the answer when it runs: changed back within 5 minutes, nothing.
          await debounce(
            tx,
            `notify:late:${activityId}:${personId}`,
            { kind: "late", clubId, activityId, personId },
            LATE_DECLINE_DEBOUNCE_MS,
            at,
          );
          return;
        }
        case "event.changed": {
          const { clubId, eventId, change } = DOMAIN_EVENTS["event.changed"].parse(event.payload);
          if (change !== "published" && change !== "cancelled") return;
          const e = await eventFacts(tx, clubId, eventId);
          if (!e || e.startsAt.getTime() <= at.getTime()) return;
          const people =
            change === "published" ? await eventAudience(tx, e) : await registrants(tx, e.id);
          const recipients = await withGuardians(tx, people, RIGHTS.events);
          await notify(
            tx,
            [...recipients].map(([recipient, about]) => ({
              recipientPersonId: recipient,
              clubId,
              type: change === "published" ? "event.published" : "event.cancelled",
              subjectType: "event",
              subjectId: e.id,
              about,
              params: eventParams(e),
              dedupeKey: `event:${e.id}:${change}`,
              dueAt: change === "published" ? e.closesAt : e.startsAt,
            })),
          );
          return;
        }
        case "event.registration.changed": {
          const { clubId, eventId, registrationId, personId } = DOMAIN_EVENTS[
            "event.registration.changed"
          ].parse(event.payload);
          const e = await eventFacts(tx, clubId, eventId);
          if (!e) return;
          const { rows } = await tx.execute<{
            status: string;
            registered_by_person_id: string;
            fresh: boolean;
            decided: boolean;
          }>(sql`
            SELECT status, registered_by_person_id, decided_by_person_id IS NOT NULL AS decided,
              updated_at - created_at < interval '1 minute' AS fresh
            FROM public.event_registrations WHERE id = ${registrationId}`);
          const reg = rows[0];
          if (!reg) return;
          // A new sign-up tells the other guardians (not the one who signed up);
          // places given from the queue come as offers (event.offer.made).
          const type: NotificationType | null =
            reg.status === "removed" && reg.decided
              ? "event.registration.removed"
              : reg.fresh && reg.status === "confirmed"
                ? "event.registration.confirmed"
                : reg.fresh && reg.status === "waitlisted"
                  ? "event.registration.waitlisted"
                  : null;
          if (!type) return;
          const recipients = await withGuardians(tx, [personId], RIGHTS.events);
          if (type !== "event.registration.removed") recipients.delete(reg.registered_by_person_id);
          await notify(
            tx,
            [...recipients].map(([recipient, about]) => ({
              recipientPersonId: recipient,
              clubId,
              type,
              subjectType: "event",
              subjectId: e.id,
              about,
              params: eventParams(e),
              dedupeKey: `event:${e.id}:registration:${registrationId}:${reg.status}:${event.idempotencyKey}`,
              dueAt: e.startsAt,
            })),
          );
          return;
        }
        case "account.email.changed": {
          const { accountId, personId } = DOMAIN_EVENTS["account.email.changed"].parse(
            event.payload,
          );
          // The old address is read from the account's history when the email is sent.
          await notify(tx, [
            {
              recipientPersonId: personId,
              clubId: null,
              type: "account.email.changed",
              subjectType: "account",
              subjectId: accountId,
              about: [],
              params: {},
              dedupeKey: `account:${event.idempotencyKey}`,
            },
          ]);
          return;
        }
        // Privacy (P1.8a): a member left; someone stepped down; a new policy.
        case "membership.left": {
          const { clubId, personId } = DOMAIN_EVENTS["membership.left"].parse(event.payload);
          await useClub(tx, clubId);
          // Those who manage memberships (registrars) and administer the club
          // (club managers, P1.15 A2).
          const { rows } = await tx.execute<{ person_id: string }>(sql`
            SELECT DISTINCT h.person_id FROM (
              ${clubHolders(clubId, "club.members.manage")}
              UNION ${clubHolders(clubId, "club.roles.manage")}) h
            WHERE h.person_id <> ${personId}`);
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.person_id,
              clubId,
              type: "membership.left" as const,
              subjectType: "club_membership",
              subjectId: null,
              about: [personId],
              params: {},
              dedupeKey: `membership.left:${event.idempotencyKey}`,
            })),
          );
          return;
        }
        // Club-defined roles (P1.15 A2): never naming a person in the texts.
        case "roles.manager_split": {
          const { clubId } = DOMAIN_EVENTS["roles.manager_split"].parse(event.payload);
          await useClub(tx, clubId);
          const { rows } = await tx.execute<{ person_id: string }>(
            sql`${clubHolders(clubId, "club.roles.manage")}`,
          );
          // eslint-disable-next-line laganda/no-role-names -- names the template role that took the work (a label)
          const registrar = await roleNameOfKey(tx, clubId, "registrar");
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.person_id,
              clubId,
              type: "roles.manager_split" as const,
              subjectType: "club_roles",
              subjectId: clubId,
              about: [],
              params: { role: registrar },
              dedupeKey: `roles.manager_split:${clubId}`,
            })),
          );
          return;
        }
        // Somebody got or lost a role: a report may have waited for them, or
        // waits for somebody from now on.
        case "role.changed": {
          const { clubId } = DOMAIN_EVENTS["role.changed"].parse(event.payload);
          await useClub(tx, clubId);
          await notify(tx, await reportNotices(tx, clubId));
          return;
        }
        case "role.updated": {
          const { clubId, roleId, added, removed } = DOMAIN_EVENTS["role.updated"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          if ([...added, ...removed].includes("club.safeguarding.handle")) {
            await notify(tx, await reportNotices(tx, clubId));
          }
          if (removed.length === 0) return;
          const { rows } = await tx.execute<{ person_id: string }>(sql`
            SELECT person_id FROM public.club_role_assignments
            WHERE club_id = ${clubId} AND role_id = ${roleId} AND valid_to IS NULL
            UNION
            SELECT person_id FROM public.group_memberships
            WHERE club_id = ${clubId} AND role_id = ${roleId} AND valid_to IS NULL`);
          const role = await roleName(tx, clubId, roleId);
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.person_id,
              clubId,
              type: "role.permissions.removed" as const,
              subjectType: "my_roles",
              subjectId: roleId,
              about: [],
              params: { role, count: removed.length },
              dedupeKey: `role.permissions.removed:${event.idempotencyKey}`,
            })),
          );
          return;
        }
        case "role.self_assigned": {
          const { clubId, personId, roleId } = DOMAIN_EVENTS["role.self_assigned"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          // The other administrators and the chair (decision 3).
          const { rows } = await tx.execute<{ person_id: string }>(sql`
            ${clubHolders(clubId, "club.roles.manage")}
            UNION
            ${clubHolders(clubId, "club.managers.claim")}`);
          const role = await roleName(tx, clubId, roleId);
          await notify(
            tx,
            rows
              .filter((r) => r.person_id !== personId)
              .map((r) => ({
                recipientPersonId: r.person_id,
                clubId,
                type: "role.self_assigned" as const,
                subjectType: "club_roles",
                subjectId: clubId,
                about: [personId],
                params: { role },
                dedupeKey: `role.self_assigned:${event.idempotencyKey}`,
              })),
          );
          return;
        }
        case "administrator.suspension.requested":
        case "administrator.suspended": {
          const type = event.type;
          const { clubId, suspensionId } = DOMAIN_EVENTS[type].parse(event.payload);
          await useClub(tx, clubId);
          const suspension = await suspensionFacts(tx, suspensionId);
          if (!suspension) return;
          // The target (told at once, so that a mistaken or malicious request
          // is visible), every administrator and the chair; not the one who acted.
          const actor =
            type === "administrator.suspended" ? suspension.confirmedBy : suspension.requestedBy;
          const recipients = new Set([
            suspension.target,
            ...(await administratorsAndChair(tx, clubId)),
          ]);
          if (actor) recipients.delete(actor);
          await notify(
            tx,
            [...recipients].map((recipient) => ({
              recipientPersonId: recipient,
              clubId,
              type,
              subjectType: "club_administrators",
              subjectId: clubId,
              about: recipient === suspension.target ? [] : [suspension.target],
              params: { reason: suspension.reason, self: recipient === suspension.target },
              dedupeKey: `${type}:${suspensionId}`,
            })),
          );
          return;
        }
        // Child safety in chat (P2.1 part B): the safeguarding officers get a
        // report at once and a request to read (another officer must
        // confirm); never who reported or what was written, and never the one
        // it is about. When nobody else is an officer: see waiting-reports.ts.
        case "chat.report.created": {
          const { clubId, reportId } = DOMAIN_EVENTS[event.type].parse(event.payload);
          await useClub(tx, clubId);
          await notify(tx, await reportNotices(tx, clubId, reportId));
          return;
        }
        case "chat.report.read_requested": {
          const type = event.type;
          const { clubId, reportId, readId } = DOMAIN_EVENTS[type].parse(event.payload);
          await useClub(tx, clubId);
          const { rows } = await tx.execute<{
            reason: string;
            has_children: boolean;
            person_id: string;
          }>(sql`
            SELECT r.reason, c.has_children, h.person_id
            FROM public.chat_reports r JOIN public.chats c ON c.id = r.chat_id
            CROSS JOIN (${clubHolders(clubId, "club.safeguarding.handle")}) h
            WHERE r.id = ${reportId}::uuid
              AND h.person_id IS DISTINCT FROM r.reported_person_id
              AND h.person_id IS DISTINCT FROM (SELECT x.requested_by_person_id
                FROM public.chat_report_reads x WHERE x.id = ${readId}::uuid)`);
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.person_id,
              clubId,
              type,
              subjectType: "chat_report",
              subjectId: reportId,
              about: [],
              params: { reportReason: r.reason, children: r.has_children },
              dedupeKey: `${type}:${readId}`,
            })),
          );
          return;
        }
        // A new message (P2.1 part C): the chat's active members other than the
        // sender, per their push setting ("mentions": replies to their own
        // messages, and being named, which `namedInChat` tells whoever has
        // not turned the chat off). One notice per chat until the member
        // reads further (the dedupe key holds their read pointer). A leader
        // with protected identity, offered what is written to the group's
        // leaders, is told too (P3.33). Never the
        // text or the sender's name, in every chat (ADR 0047 rule 13).
        case "chat.message.created": {
          const { clubId, chatId, messageId } = DOMAIN_EVENTS["chat.message.created"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          await notify(tx, await namedInChat(tx, { clubId, chatId, messageId }));
          const { rows } = await tx.execute<{
            person_id: string;
            last_read: string | null;
            name: string | null;
            kind: string;
            has_children: boolean;
          }>(sql`
            WITH msg AS (
              SELECT m.sender_person_id,
                (SELECT r.sender_person_id FROM public.chat_messages r
                 WHERE r.id = m.reply_to_message_id) AS replied_to
              FROM public.chat_messages m WHERE m.id = ${messageId}::uuid)
            SELECT cm.person_id, cm.last_read_message_id AS last_read, c.name, c.kind, c.has_children
            FROM public.chat_members cm
            JOIN public.chats c ON c.id = cm.chat_id
            CROSS JOIN msg
            WHERE cm.chat_id = ${chatId}::uuid
              AND (cm.status = 'active' OR (cm.status = 'offered' AND cm.reason = 'group_leader'))
              AND cm.person_id IS DISTINCT FROM msg.sender_person_id
              AND (cm.push = 'all' OR (cm.push = 'mentions' AND cm.person_id = msg.replied_to))
              AND (cm.last_read_message_id IS NULL OR cm.last_read_message_id < ${messageId}::uuid)
              AND NOT EXISTS (SELECT 1 FROM public.chat_message_mentions x
                WHERE x.message_id = ${messageId}::uuid AND x.person_id = cm.person_id)
              AND NOT ${toldOfUnreadName(chatId)}`);
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.person_id,
              clubId,
              type: "chat.message" as const,
              subjectType: "chat",
              subjectId: chatId,
              about: [],
              params: {
                chatName: r.kind === "direct" ? null : r.name,
                direct: r.kind === "direct",
                children: r.has_children,
              },
              dedupeKey: `chat.message:${chatId}:${r.last_read ?? "none"}`,
            })),
          );
          return;
        }
        // An edit named somebody new (P3.44).
        case "chat.message.named": {
          const named = DOMAIN_EVENTS["chat.message.named"].parse(event.payload);
          await useClub(tx, named.clubId);
          await notify(tx, await namedInChat(tx, named));
          return;
        }
        // The sender of a hidden message and a muted member are told (ADR 0047 rule 11).
        case "chat.message.moderated": {
          const { clubId, chatId, messageId, personId } = DOMAIN_EVENTS[
            "chat.message.moderated"
          ].parse(event.payload);
          await useClub(tx, clubId);
          // In a plan's conversation (P3.41) there is no chat to open.
          const { rows: plans } = await tx.execute<{ id: string }>(sql`
            SELECT id FROM public.development_plans
            WHERE club_id = ${clubId}::uuid AND chat_id = ${chatId}::uuid`);
          await notify(tx, [
            {
              recipientPersonId: personId,
              clubId,
              type: "chat.message.moderated",
              subjectType: plans[0] ? "development_conversation" : "chat",
              subjectId: plans[0]?.id ?? chatId,
              about: [],
              params: {},
              dedupeKey: `chat.message.moderated:${messageId}`,
            },
          ]);
          return;
        }
        // A new document, when its uploader asked (ADR 0049 decision 9): to
        // the people its audience includes (with guardians), never naming the
        // file or folder (free text); the group's name at most.
        case "document.published": {
          const { clubId, documentId, versionId } = DOMAIN_EVENTS["document.published"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          const { rows: facts } = await tx.execute<{
            group_name: string | null;
            uploader: string | null;
          }>(sql`
            SELECT g.name AS group_name, v.uploaded_by_person_id AS uploader
            FROM public.documents d
            JOIN public.document_versions v ON v.id = ${versionId}::uuid
            LEFT JOIN public.groups g ON g.id = d.group_id
            WHERE d.id = ${documentId}::uuid AND d.deleted_at IS NULL`);
          const fact = facts[0];
          if (!fact) return;
          const { rows } = await tx.execute<{ person_id: string }>(sql`
            SELECT person_id FROM app.audience_people(app.document_audience(${documentId}::uuid))
            WHERE person_id IS DISTINCT FROM ${fact.uploader}::uuid`);
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.person_id,
              clubId,
              type: "document.added" as const,
              subjectType: "document",
              subjectId: documentId,
              about: [],
              params: { group: fact.group_name ?? "" },
              dedupeKey: `document.added:${versionId}`,
            })),
          );
          return;
        }
        // A governing document was adopted (P2.4): its audience is told with
        // a fixed text per series kind, never the document's name.
        case "document.adopted": {
          const { clubId, documentId, versionId } = DOMAIN_EVENTS["document.adopted"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          const { rows: facts } = await tx.execute<{
            group_name: string | null;
            series_kind: string | null;
            recorder: string | null;
          }>(sql`
            SELECT g.name AS group_name, f.series_kind, v.adopted_by_person_id AS recorder
            FROM public.documents d
            JOIN public.document_folders f ON f.id = d.folder_id
            JOIN public.document_versions v ON v.id = ${versionId}::uuid
            LEFT JOIN public.groups g ON g.id = d.group_id
            WHERE d.id = ${documentId}::uuid AND d.deleted_at IS NULL`);
          const fact = facts[0];
          if (!fact) return;
          const { rows } = await tx.execute<{ person_id: string }>(sql`
            SELECT person_id FROM app.audience_people(app.document_audience(${documentId}::uuid))
            WHERE person_id IS DISTINCT FROM ${fact.recorder}::uuid`);
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.person_id,
              clubId,
              type: "document.adopted" as const,
              subjectType: "governing_document",
              subjectId: documentId,
              about: [],
              params: { group: fact.group_name ?? "", kind: fact.series_kind ?? "other" },
              dedupeKey: `document.adopted:${versionId}`,
            })),
          );
          return;
        }
        // A car pool changed (P2.5): the API names whom to tell; fixed texts
        // per kind, never a name (the app shows the driver to a guardian).
        case "carpool.changed": {
          const { clubId, kind, activityId, personIds } = DOMAIN_EVENTS["carpool.changed"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          const type =
            kind === "confirm"
              ? ("carpool.confirm" as const)
              : kind === "booked"
                ? ("carpool.booking" as const)
                : ("carpool.changed" as const);
          await notify(
            tx,
            personIds.map((personId) => ({
              recipientPersonId: personId,
              clubId,
              type,
              subjectType: "activity",
              subjectId: activityId,
              about: [],
              params: { kind },
              dedupeKey: `carpool:${activityId}:${kind}:${personId}:${event.idempotencyKey}`,
            })),
          );
          return;
        }
        // A shift changed hands (P2.6): the API names whom to tell; their
        // guardians who see the schedule are told too (children without a
        // login). Fixed texts with the shift's title and time, never a name.
        case "duty.changed": {
          const { clubId, kind, shiftId, personIds } = DOMAIN_EVENTS["duty.changed"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          const shift = await dutyShiftFacts(tx, shiftId);
          if (!shift) return;
          const recipients = await withGuardians(tx, personIds, RIGHTS.schedule);
          const type =
            kind === "assigned" || kind === "unassigned"
              ? ("duty.assigned" as const)
              : ("duty.swap" as const);
          await notify(
            tx,
            [...recipients].map(([recipient, about]) => ({
              recipientPersonId: recipient,
              clubId,
              type,
              subjectType: "duty_shift",
              subjectId: shiftId,
              about,
              params: {
                kind,
                title: shift.title,
                startsAt: shift.startsAt,
                timeZone: shift.timeZone,
              },
              dedupeKey: `duty:${shiftId}:${kind}:${recipient}:${event.idempotencyKey}`,
            })),
          );
          return;
        }
        // A mileage claim was submitted (P2.5): whom it was routed to, else the
        // group's attesters and owners, else the club's (never the claimant).
        // Fixed texts.
        // A grant report's deadline is near (P2.7 part C): those who lock and
        // export the club's reports (club.grants.report through a club role).
        case "grant.deadline.near": {
          const payload = DOMAIN_EVENTS["grant.deadline.near"].parse(event.payload);
          await useClub(tx, payload.clubId);
          const { rows } = await tx.execute<{ person_id: string; time_zone: string }>(sql`
            SELECT DISTINCT r.person_id, c.time_zone
            FROM public.club_role_assignments r
            JOIN public.role_permissions rp ON rp.club_id = r.club_id AND rp.role_id = r.role_id
              AND rp.permission = 'club.grants.report'
            JOIN public.clubs c ON c.id = r.club_id
            WHERE r.club_id = ${payload.clubId}::uuid AND r.valid_to IS NULL`);
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.person_id,
              clubId: payload.clubId,
              type: "grant.deadline" as const,
              subjectType: "grant_report",
              subjectId: null,
              about: [],
              params: {
                pluginId: payload.pluginId,
                scheme: payload.scheme,
                period: payload.period,
                date: `${payload.deadline}T12:00:00Z`,
                timeZone: r.time_zone,
                count: payload.days,
              },
              dedupeKey: `grant.deadline:${payload.pluginId}:${payload.scheme}:${payload.period}:${payload.days}`,
            })),
          );
          return;
        }
        // A reopening of an adopted year (P3.5 decision 16): its named
        // signers who have not answered are asked, at once.
        case "accounting.reopening.requested": {
          const { clubId, reopeningId } = DOMAIN_EVENTS["accounting.reopening.requested"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          const { rows } = await tx.execute<{ signer_person_id: string }>(sql`
            SELECT s.signer_person_id FROM public.accounting_year_reopening_signatures s
            JOIN public.accounting_year_reopenings r ON r.id = s.reopening_id AND r.status = 'pending'
            WHERE s.reopening_id = ${reopeningId}::uuid AND s.signed_at IS NULL`);
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.signer_person_id,
              clubId,
              type: "accounting.reopening_requested" as const,
              subjectType: "accounting_reopening",
              subjectId: reopeningId,
              about: [],
              params: {},
              dedupeKey: `accounting.reopening_requested:${reopeningId}:${r.signer_person_id}`,
            })),
          );
          return;
        }
        // A reopening ended: its signers and those who close the club's years.
        case "accounting.reopening.decided": {
          const { clubId, reopeningId } = DOMAIN_EVENTS["accounting.reopening.decided"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          const { rows } = await tx.execute<{ person_id: string; status: string }>(sql`
            SELECT DISTINCT p.person_id, r.status
            FROM public.accounting_year_reopenings r
            CROSS JOIN LATERAL (
              SELECT s.signer_person_id AS person_id FROM public.accounting_year_reopening_signatures s
              WHERE s.reopening_id = r.id
              UNION
              SELECT a.person_id FROM public.club_role_assignments a
              JOIN public.role_permissions rp ON rp.club_id = a.club_id AND rp.role_id = a.role_id
                AND rp.permission = 'club.accounting.close'
              WHERE a.club_id = r.club_id AND a.valid_to IS NULL
            ) p
            WHERE r.id = ${reopeningId}::uuid AND r.status <> 'pending'`);
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.person_id,
              clubId,
              type: "accounting.reopening_decided" as const,
              subjectType: "accounting_reopening",
              subjectId: reopeningId,
              about: [],
              params: { status: r.status },
              dedupeKey: `accounting.reopening_decided:${reopeningId}`,
            })),
          );
          return;
        }
        // A fiscal year is deleted in 90 days (#28): those who read the books
        // (the treasurer, the club manager) may export it first.
        case "accounting.fiscal_year.purge_soon": {
          const { clubId, fiscalYearId } = DOMAIN_EVENTS["accounting.fiscal_year.purge_soon"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          const { rows: years } = await tx.execute<{
            starts_on: string;
            ends_on: string;
            country: string;
          }>(sql`
            SELECT y.starts_on::text, y.ends_on::text, c.country
            FROM public.accounting_fiscal_years y JOIN public.clubs c ON c.id = y.club_id
            WHERE y.id = ${fiscalYearId}::uuid`);
          const year = years[0];
          const purgeOn = year ? fiscalYearPurgeDate(year.country, year.ends_on) : null;
          if (!year || !purgeOn) return;
          const { rows } = await tx.execute<{ person_id: string }>(
            clubHolders(clubId, "club.accounting.read"),
          );
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.person_id,
              clubId,
              type: "accounting.fiscal_year_purge_soon" as const,
              subjectType: "accounting_fiscal_year",
              subjectId: fiscalYearId,
              about: [],
              params: { date: purgeOn, startsOn: year.starts_on, endsOn: year.ends_on },
              dedupeKey: `accounting.fiscal_year_purge_soon:${fiscalYearId}`,
            })),
          );
          return;
        }
        // The last fiscal year ends without a next one (issue 69): those who
        // may make the next; not if somebody did meanwhile.
        case "accounting.fiscal_year.ending": {
          const { clubId, fiscalYearId, stage } = DOMAIN_EVENTS[
            "accounting.fiscal_year.ending"
          ].parse(event.payload);
          await useClub(tx, clubId);
          const { rows: years } = await tx.execute<{ ends_on: string }>(sql`
            SELECT y.ends_on::text FROM public.accounting_fiscal_years y
            WHERE y.id = ${fiscalYearId}::uuid AND NOT EXISTS (
              SELECT 1 FROM public.accounting_fiscal_years n
              WHERE n.club_id = y.club_id AND n.starts_on > y.ends_on)`);
          const year = years[0];
          if (!year) return;
          const { rows } = await tx.execute<{ person_id: string }>(
            clubHolders(clubId, "club.accounting.manage"),
          );
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.person_id,
              clubId,
              type: "accounting.fiscal_year_ending" as const,
              subjectType: "accounting_next_year",
              subjectId: fiscalYearId,
              about: [],
              params: { stage, endsOn: year.ends_on },
              dedupeKey: `accounting.fiscal_year_ending:${fiscalYearId}:${stage}`,
            })),
          );
          return;
        }
        // Payments (P3.6): the receipt and a refund, to the one who paid.
        case "payment.paid":
        case "payment.refunded": {
          const { clubId, paymentId } = DOMAIN_EVENTS[event.type].parse(event.payload);
          await useClub(tx, clubId);
          const { rows } = await tx.execute<{ request_id: string; payer: string | null }>(sql`
            SELECT p.request_id, coalesce(p.paid_by_person_id, p.started_by_person_id) AS payer
            FROM public.payments p WHERE p.id = ${paymentId}::uuid AND p.status = 'paid'`);
          const row = rows[0];
          if (!row?.payer) return;
          const refundId =
            event.type === "payment.refunded"
              ? DOMAIN_EVENTS["payment.refunded"].parse(event.payload).refundId
              : null;
          await notify(tx, [
            {
              recipientPersonId: row.payer,
              clubId,
              type: event.type === "payment.paid" ? "payment.receipt" : "payment.refunded",
              subjectType: "payment_request",
              subjectId: row.request_id,
              about: [],
              params: {},
              dedupeKey: refundId ? `payment.refunded:${refundId}` : `payment.receipt:${paymentId}`,
            },
          ]);
          return;
        }
        // No answer from the provider, or one that does not fit: the treasurers.
        case "payment.needs_attention": {
          const { clubId, paymentId, refundId } = DOMAIN_EVENTS["payment.needs_attention"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          const { rows } = await tx.execute<{ person_id: string }>(
            clubHolders(clubId, "club.payments.manage"),
          );
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.person_id,
              clubId,
              type: "payment.needs_attention" as const,
              subjectType: "club_payment",
              subjectId: paymentId,
              about: [],
              params: {},
              dedupeKey: `payment.needs_attention:${refundId ?? paymentId}`,
            })),
          );
          return;
        }
        // Member fees (P3.7): to the payer (a guardian pays a child's fees,
        // so the child is never told), with a link to the invoice.
        case "invoice.issued":
        case "invoice.due_soon": {
          const { clubId, invoiceIds } = DOMAIN_EVENTS[event.type].parse(event.payload);
          await useClub(tx, clubId);
          const { rows } = await tx.execute<{
            id: string;
            kind: "invoice" | "credit_note";
            covered: boolean;
            payer_person_id: string;
          }>(sql`
            SELECT i.id, i.kind, i.payer_person_id,
              -- Paid by what the payer had left from before (P3.9): nothing to pay.
              i.kind = 'invoice' AND i.status = 'paid' AS covered
            FROM public.fee_invoices i
            WHERE i.id = ANY (${`{${invoiceIds.join(",")}}`}::uuid[])
              AND (${event.type} = 'invoice.issued' OR i.status IN ('open', 'partly_paid'))`);
          const type = (kind: string, covered: boolean) =>
            event.type === "invoice.due_soon"
              ? ("fee.due_soon" as const)
              : kind === "credit_note"
                ? ("fee.credit_note" as const)
                : covered
                  ? ("fee.invoice_covered" as const)
                  : ("fee.invoice" as const);
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.payer_person_id,
              clubId,
              type: type(r.kind, r.covered),
              subjectType: "fee_invoice",
              subjectId: r.id,
              about: [],
              params: {},
              dedupeKey: `${type(r.kind, r.covered)}:${r.id}`,
            })),
          );
          return;
        }
        case "invoice.reminded": {
          const { clubId, reminderIds } = DOMAIN_EVENTS["invoice.reminded"].parse(event.payload);
          await useClub(tx, clubId);
          const { rows } = await tx.execute<{
            id: string;
            invoice_id: string;
            payer_person_id: string;
          }>(sql`
            SELECT r.id, r.invoice_id, i.payer_person_id
            FROM public.fee_invoice_reminders r
            JOIN public.fee_invoices i ON i.id = r.invoice_id
            WHERE r.id = ANY (${`{${reminderIds.join(",")}}`}::uuid[])`);
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.payer_person_id,
              clubId,
              type: "fee.reminder" as const,
              subjectType: "fee_invoice",
              subjectId: r.invoice_id,
              about: [],
              params: {},
              dedupeKey: `fee.reminder:${r.id}`,
            })),
          );
          return;
        }
        // Team cash desks (P3.8): to the chosen payer, else the guardians who
        // act for the person, else the (adult) person; never to a child, no
        // amounts and no names (the request's page has them).
        case "cash_desk.contribution_requested":
        case "cash_desk.contribution_reminded": {
          const payload = DOMAIN_EVENTS[event.type].parse(event.payload);
          const shareIds =
            event.type === "cash_desk.contribution_reminded"
              ? DOMAIN_EVENTS["cash_desk.contribution_reminded"].parse(event.payload).shareIds
              : null;
          await useClub(tx, payload.clubId);
          const { rows } = await tx.execute<{
            id: string;
            person_id: string;
            request_id: string;
            payer_person_id: string | null;
          }>(sql`
            SELECT s.id, s.person_id, s.payment_request_id AS request_id, r.payer_person_id
            FROM public.cash_desk_contribution_shares s
            JOIN public.payment_requests r ON r.id = s.payment_request_id
            WHERE s.contribution_id = ${payload.contributionId}::uuid AND s.status = 'open'
              AND (${shareIds === null} OR s.id = ANY (${`{${(shareIds ?? []).join(",")}}`}::uuid[]))`);
          const family = await withGuardians(
            tx,
            rows.filter((r) => !r.payer_person_id).map((r) => r.person_id),
            ["act_on_behalf"],
          );
          const guardiansOf = new Map<string, string[]>();
          for (const [recipient, wards] of family) {
            for (const ward of wards) {
              guardiansOf.set(ward, [...(guardiansOf.get(ward) ?? []), recipient]);
            }
          }
          const reminder = event.type === "cash_desk.contribution_reminded";
          const type = reminder
            ? ("cash_desk.contribution_reminder" as const)
            : ("cash_desk.contribution" as const);
          const day = at.toISOString().slice(0, 10);
          await notify(
            tx,
            rows.flatMap((r) => {
              const to = r.payer_person_id
                ? [r.payer_person_id]
                : (guardiansOf.get(r.person_id) ?? [r.person_id]);
              return to.map((recipient) => ({
                recipientPersonId: recipient,
                clubId: payload.clubId,
                type,
                subjectType: "payment_request",
                subjectId: r.request_id,
                about: [],
                params: {},
                dedupeKey: reminder ? `${type}:${r.id}:${day}` : `${type}:${r.id}`,
              }));
            }),
          );
          return;
        }
        // A person's background check ends in 60 or 14 days (P2.8): to them.
        case "background_check.expiring": {
          const payload = DOMAIN_EVENTS["background_check.expiring"].parse(event.payload);
          await useClub(tx, payload.clubId);
          const { rows } = await tx.execute<{ time_zone: string }>(sql`
            SELECT time_zone FROM public.clubs WHERE id = ${payload.clubId}::uuid`);
          await notify(tx, [
            {
              recipientPersonId: payload.personId,
              clubId: payload.clubId,
              type: "background_check.expiring" as const,
              subjectType: "my_background_check",
              subjectId: null,
              about: [],
              params: {
                date: `${payload.expiresOn}T12:00:00Z`,
                timeZone: rows[0]?.time_zone ?? "UTC",
                count: payload.days,
              },
              dedupeKey: `background_check.expiring:${payload.personId}:${payload.expiresOn}:${payload.days}`,
            },
          ]);
          return;
        }
        // The club's weekly follow-up (P2.8): those who follow up checks
        // (club.background_checks.manage through a club role); counts only.
        case "background_check.follow_up": {
          const payload = DOMAIN_EVENTS["background_check.follow_up"].parse(event.payload);
          await useClub(tx, payload.clubId);
          const { rows } = await tx.execute<{ person_id: string }>(sql`
            SELECT DISTINCT r.person_id
            FROM public.club_role_assignments r
            JOIN public.role_permissions rp ON rp.club_id = r.club_id AND rp.role_id = r.role_id
              AND rp.permission = 'club.background_checks.manage'
            WHERE r.club_id = ${payload.clubId}::uuid AND r.valid_to IS NULL`);
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.person_id,
              clubId: payload.clubId,
              type: "background_check.follow_up" as const,
              subjectType: "club_background_checks",
              subjectId: null,
              about: [],
              params: { count: payload.missing + payload.expiring },
              dedupeKey: `background_check.follow_up:${payload.clubId}:${payload.week}`,
            })),
          );
          return;
        }
        case "expense_claim.submitted": {
          const { clubId, claimId } = DOMAIN_EVENTS["expense_claim.submitted"].parse(event.payload);
          await useClub(tx, clubId);
          const { rows } = await tx.execute<{ person_id: string }>(sql`
            WITH RECURSIVE c AS (
              SELECT id, club_id, group_id, claimant_person_id, routed_to_person_id
              FROM public.expense_claims WHERE id = ${claimId}::uuid AND status = 'submitted'
            ), up AS (
              SELECT g.id, g.parent_group_id FROM c JOIN public.groups g ON g.id = c.group_id
              UNION
              SELECT p.id, p.parent_group_id FROM public.groups p JOIN up ON p.id = up.parent_group_id
            ), grp AS (
              SELECT DISTINCT gm.person_id FROM c
              JOIN public.group_memberships gm ON gm.club_id = c.club_id AND gm.group_id = c.group_id
                AND gm.valid_to IS NULL
              JOIN public.role_permissions rp ON rp.club_id = gm.club_id AND rp.role_id = gm.role_id
                AND rp.permission = 'group.expenses.attest'
              WHERE gm.person_id <> c.claimant_person_id
              UNION
              -- The owners of the group or of a group above it.
              SELECT o.person_id FROM up
              JOIN public.group_owners o ON o.group_id = up.id AND o.valid_to IS NULL
              WHERE o.person_id <> (SELECT claimant_person_id FROM c)
            ), clb AS (
              SELECT DISTINCT r.person_id FROM c
              JOIN public.club_role_assignments r ON r.club_id = c.club_id AND r.valid_to IS NULL
              JOIN public.role_permissions rp ON rp.club_id = r.club_id AND rp.role_id = r.role_id
                AND rp.permission = 'club.expenses.attest'
              WHERE r.person_id <> c.claimant_person_id
            )
            SELECT routed_to_person_id AS person_id FROM c WHERE routed_to_person_id IS NOT NULL
            UNION
            SELECT person_id FROM grp WHERE NOT EXISTS (SELECT 1 FROM c WHERE routed_to_person_id IS NOT NULL)
            UNION
            SELECT person_id FROM clb WHERE NOT EXISTS (SELECT 1 FROM c WHERE routed_to_person_id IS NOT NULL)
              AND NOT EXISTS (SELECT 1 FROM grp)`);
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.person_id,
              clubId,
              type: "expense.submitted" as const,
              subjectType: "expense_claim",
              subjectId: claimId,
              about: [],
              params: {},
              dedupeKey: `expense.submitted:${claimId}`,
            })),
          );
          return;
        }
        // A claim was approved or rejected: the claimant is told (the app shows which).
        case "expense_claim.decided": {
          const { clubId, claimId } = DOMAIN_EVENTS["expense_claim.decided"].parse(event.payload);
          await useClub(tx, clubId);
          const { rows } = await tx.execute<{ claimant_person_id: string; status: string }>(sql`
            SELECT claimant_person_id, status FROM public.expense_claims WHERE id = ${claimId}::uuid`);
          const claim = rows[0];
          if (!claim) return;
          await notify(tx, [
            {
              recipientPersonId: claim.claimant_person_id,
              clubId,
              type: "expense.decided",
              subjectType: "expense_claim",
              subjectId: claimId,
              about: [],
              params: { status: claim.status },
              dedupeKey: `expense.decided:${claimId}`,
            },
          ]);
          return;
        }
        // The public page (P3.11 part B): something waits for somebody who may
        // publish, or was reported. Never the writer, a title, a name or why.
        // Questions about personal data (P3.31, ADR 0091): to whoever answers
        // them, and after the last day also to the club managers. Never what
        // was asked, by whom or about whom.
        case "privacy_case.received":
        case "privacy_case.due_soon":
        case "privacy_case.overdue": {
          const { type } = event;
          const { clubId, caseId } = DOMAIN_EVENTS[type].parse(event.payload);
          await useClub(tx, clubId);
          const { outside, handlers, others } = await privacyCasePeople(
            tx,
            clubId,
            caseId,
            type === "privacy_case.overdue",
          );
          // Many questions from outside in an hour are one notice.
          const once =
            type === "privacy_case.received" && outside
              ? `outside:${clubId}:${Math.floor(now().getTime() / HOUR_MS)}`
              : event.idempotencyKey;
          const notice = (recipientPersonId: string) => ({
            recipientPersonId,
            clubId,
            type,
            about: [],
            params: {},
            dedupeKey: `${type}:${once}:${recipientPersonId}`,
          });
          await notify(tx, [
            ...handlers.map((id) => ({
              ...notice(id),
              subjectType: "privacy_case",
              subjectId: caseId,
            })),
            // They see that one is late, not which: it is not theirs to read.
            ...others.map((id) => ({
              ...notice(id),
              subjectType: "privacy_cases",
              subjectId: clubId,
            })),
          ]);
          return;
        }
        // The asker: an answer, and that a protected person's case was opened.
        case "privacy_case.answered":
        case "privacy_case.extended":
        case "privacy_case.opened": {
          const { type } = event;
          const { clubId, caseId } = DOMAIN_EVENTS["privacy_case.opened"].parse(event.payload);
          await useClub(tx, clubId);
          const asker = await privacyCaseAsker(tx, clubId, caseId);
          if (!asker) return;
          await notify(tx, [
            {
              recipientPersonId: asker,
              clubId,
              type,
              subjectType: "my_privacy_case",
              subjectId: caseId,
              about: [],
              params: {},
              dedupeKey: `${type}:${event.idempotencyKey}:${asker}`,
            },
          ]);
          return;
        }
        // Assessments and breaches: fixed texts, the page says the rest.
        case "privacy_assessment.asked":
        case "privacy_assessment.written":
        case "privacy_assessment.advised":
        case "privacy_assessment.decided": {
          const { type } = event;
          const { clubId, assessmentId } = DOMAIN_EVENTS[type].parse(event.payload);
          await useClub(tx, clubId);
          const step = type.slice("privacy_assessment.".length) as
            "asked" | "written" | "advised" | "decided";
          const people = await assessmentPeople(tx, clubId, assessmentId, step);
          await notify(
            tx,
            people.map((recipientPersonId) => ({
              recipientPersonId,
              clubId,
              type,
              subjectType: "privacy_assessments",
              subjectId: assessmentId,
              about: [],
              params: {},
              dedupeKey: `${type}:${event.idempotencyKey}:${recipientPersonId}`,
            })),
          );
          return;
        }
        case "privacy_breach.recorded":
        case "privacy_breach.due_soon":
        case "privacy_breach.overdue": {
          const { type } = event;
          const { clubId, breachId } = DOMAIN_EVENTS[type].parse(event.payload);
          await useClub(tx, clubId);
          const people = await breachPeople(
            tx,
            clubId,
            breachId,
            type !== "privacy_breach.recorded",
          );
          await notify(
            tx,
            people.map((recipientPersonId) => ({
              recipientPersonId,
              clubId,
              type,
              subjectType: "privacy_breach",
              subjectId: breachId,
              about: [],
              params: {},
              dedupeKey: `${type}:${event.idempotencyKey}:${recipientPersonId}`,
            })),
          );
          return;
        }
        case "public_post.waiting":
        case "public_post.reported": {
          const { clubId, postId } = DOMAIN_EVENTS["public_post.waiting"].parse(event.payload);
          await useClub(tx, clubId);
          const inside = await postReach(tx, postId);
          if (inside === null) return;
          const reported = event.type === "public_post.reported";
          const recipients =
            inside === "public"
              ? await publicPostApprovers(tx, clubId, postId)
              : await insidePostApprovers(tx, clubId, postId, reported);
          await notify(
            tx,
            recipients.map((recipientPersonId) => ({
              recipientPersonId,
              clubId,
              type:
                inside === "public"
                  ? (event.type as "public_post.waiting" | "public_post.reported")
                  : reported
                    ? ("post.reported" as const)
                    : ("post.waiting" as const),
              subjectType: "public_post",
              subjectId: postId,
              about: [],
              params: {},
              dedupeKey: `${event.type}:${event.idempotencyKey}:${recipientPersonId}`,
            })),
          );
          return;
        }
        // One's own post is out or was sent back, or a picture in it is not
        // shown: never that somebody in it is protected or has not said yes.
        case "public_post.published":
        case "public_post.returned":
        case "public_picture.held": {
          const { clubId, postId } = DOMAIN_EVENTS["public_post.published"].parse(event.payload);
          await useClub(tx, clubId);
          const { rows } = await tx.execute<{ author_person_id: string | null; reach: string }>(sql`
            SELECT author_person_id, reach FROM public.public_posts WHERE id = ${postId}::uuid`);
          const author = rows[0]?.author_person_id;
          if (!author) return;
          const inside = event.type === "public_post.published" && rows[0]!.reach !== "public";
          await notify(tx, [
            {
              recipientPersonId: author,
              clubId,
              type: inside ? "post.published" : event.type,
              subjectType: inside ? "post" : "public_post",
              subjectId: postId,
              about: [],
              params: {},
              dedupeKey: `${event.type}:${event.idempotencyKey}`,
            },
          ]);
          return;
        }
        // A new post inside the club (P3.29): to those in its group who asked,
        // and, when somebody under age wrote it for the group, to its leaders.
        case "public_post.inside": {
          const { clubId, postId } = DOMAIN_EVENTS["public_post.inside"].parse(event.payload);
          await useClub(tx, clubId);
          const { followers, leaders } = await insidePostReaders(tx, clubId, postId);
          const notices = [
            ...leaders.map((id) => ({ id, type: "post.by_child" as const })),
            ...followers
              .filter((id) => !leaders.includes(id))
              .map((id) => ({ id, type: "post.new" as const })),
          ];
          await notify(
            tx,
            notices.map(({ id, type }) => ({
              recipientPersonId: id,
              clubId,
              type,
              subjectType: "post",
              subjectId: postId,
              about: [],
              params: {},
              dedupeKey: `post.new:${postId}:${id}`,
            })),
          );
          return;
        }
        // Those written about or in a picture that is shown, and the guardians
        // of those below the publication age: once for a post.
        case "public_post.shown": {
          const { clubId, postId } = DOMAIN_EVENTS["public_post.shown"].parse(event.payload);
          await useClub(tx, clubId);
          const recipients = await publicPostPeople(tx, clubId, postId);
          await notify(
            tx,
            recipients.map((recipientPersonId) => ({
              recipientPersonId,
              clubId,
              type: "public_page.shown" as const,
              subjectType: "public_appearance",
              subjectId: postId,
              about: [],
              params: {},
              dedupeKey: `public_page.shown:${postId}:${recipientPersonId}`,
            })),
          );
          return;
        }
        // Facility booking (P3.15, ADR 0079): a request to decide, or one that
        // still waits: those who decide, but not whoever asked. Place and time
        // only: never who rents.
        case "booking_request.created":
        case "booking_request.waiting": {
          const reminder =
            event.type === "booking_request.waiting"
              ? DOMAIN_EVENTS["booking_request.waiting"].parse(event.payload).reminder
              : null;
          const { clubId, requestId } = DOMAIN_EVENTS["booking_request.created"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          const request = await bookingRequestFacts(tx, requestId);
          if (request?.status !== "requested") return;
          const { rows } = await tx.execute<{ person_id: string }>(
            clubHolders(clubId, "club.bookings.decide"),
          );
          await notify(
            tx,
            rows
              .filter((r) => r.person_id !== request.requestedBy)
              .map((r) => ({
                recipientPersonId: r.person_id,
                clubId,
                type: reminder ? ("booking.waiting" as const) : ("booking.requested" as const),
                subjectType: "booking_request",
                subjectId: requestId,
                about: [],
                params: { ...request.params, ...(reminder ? { kind: reminder } : {}) },
                dedupeKey: `booking:${requestId}:${reminder ?? "requested"}:${r.person_id}`,
              })),
          );
          return;
        }
        // The owner of the place took back booked times in their own system
        // (P3.15 part D), or it no longer lists them: whoever asked for them. A request for the whole
        // hall may have lost one time of ten, so the count is of the lost.
        case "booking.displaced":
        case "booking.missing": {
          const { type } = event;
          const { clubId, requestId, bookingIds } = DOMAIN_EVENTS[type].parse(event.payload);
          await useClub(tx, clubId);
          const request = await bookingRequestFacts(tx, requestId, bookingIds);
          const recipient = request?.renter ?? request?.requestedBy;
          if (!request || !recipient) return;
          await notify(tx, [
            {
              recipientPersonId: recipient,
              clubId,
              type,
              subjectType: "booking_request",
              subjectId: requestId,
              about: [],
              params: { ...request.params, count: bookingIds.length },
              dedupeKey: `${type}:${requestId}:${event.idempotencyKey}`,
            },
          ]);
          return;
        }
        // A connection has stopped: those who can connect it again, once for
        // each stop. Why is on the page it leads to.
        case "integration.stopped": {
          const { clubId, connectionId } = DOMAIN_EVENTS["integration.stopped"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          const { rows } = await tx.execute<{ person_id: string }>(
            clubHolders(clubId, "club.plugins.manage"),
          );
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.person_id,
              clubId,
              type: "integration.stopped" as const,
              subjectType: "integration_connection",
              subjectId: connectionId,
              about: [],
              params: {},
              dedupeKey: `${event.idempotencyKey}:${r.person_id}`,
            })),
          );
          return;
        }
        // A team's matches from a calendar link (P3.43): its leaders, once for
        // each check, about the matches nobody else has told them of. Who
        // takes part, or has a child who does, hears of each as always.
        case "match_calendar.changed": {
          const { clubId, calendarId, addedIds, changedIds, byPersonId } = DOMAIN_EVENTS[
            "match_calendar.changed"
          ].parse(event.payload);
          const link = await matchCalendar(tx, clubId, calendarId);
          if (!link) return;
          const matches = [...addedIds, ...changedIds];
          const told = await toldOfActivities(tx, clubId, matches, at);
          const people = (await groupLeaders(tx, clubId, [link.groupId])).filter(
            (id) => id !== byPersonId,
          );
          await notify(
            tx,
            people
              .map((recipient) => ({
                recipient,
                count: matches.length - (told.get(recipient) ?? 0),
              }))
              .filter(({ count }) => count > 0)
              .map(({ recipient, count }) => ({
                recipientPersonId: recipient,
                clubId,
                type: "match_calendar.changed" as const,
                subjectType: "group_match_calendars",
                subjectId: link.groupId,
                about: [],
                params: { from: link.name, group: link.groupName, count },
                dedupeKey: `match_calendar:${calendarId}:${event.idempotencyKey}`,
              })),
          );
          return;
        }
        case "match_calendar.asked":
        case "match_calendar.failing": {
          const p =
            event.type === "match_calendar.asked"
              ? DOMAIN_EVENTS["match_calendar.asked"].parse(event.payload)
              : { ...DOMAIN_EVENTS["match_calendar.failing"].parse(event.payload), entryIds: [] };
          const byPersonId = "byPersonId" in p ? p.byPersonId : null;
          const link = await matchCalendar(tx, p.clubId, p.calendarId);
          if (!link) return;
          const type =
            event.type === "match_calendar.asked" ? event.type : "match_calendar.failing";
          await notify(
            tx,
            (await groupLeaders(tx, p.clubId, [link.groupId]))
              .filter((id) => id !== byPersonId)
              .map((recipient) => ({
                recipientPersonId: recipient,
                clubId: p.clubId,
                type,
                subjectType: "group_match_calendars",
                subjectId: link.groupId,
                about: [],
                params: { from: link.name, group: link.groupName, count: p.entryIds.length },
                dedupeKey: `match_calendar:${p.calendarId}:${event.idempotencyKey}`,
              })),
          );
          return;
        }
        // Moving a match between clubs (P3.42 part D): those who plan it.
        case "match_move.asked":
        case "match_move.reminder":
        case "match_move.ended":
        case "match_move.decided":
        case "match_move.answered":
        case "match_move.closed":
          await notify(tx, await matchMoveNotices(tx, event));
          return;
        // Sponsors (P3.12): an agreement ends soon, to those who manage
        // sponsors. A private donor is a person and is not named.
        case "sponsor_agreement.ending": {
          const { clubId, agreementId } = DOMAIN_EVENTS["sponsor_agreement.ending"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          const { rows: found } = await tx.execute<{
            sponsor_id: string;
            name: string;
            kind: string;
            ends_on: string;
          }>(sql`
            SELECT s.id AS sponsor_id, s.name, s.kind, a.ends_on::text
            FROM public.sponsor_agreements a
            JOIN public.sponsors s ON s.club_id = a.club_id AND s.id = a.sponsor_id
            WHERE a.club_id = ${clubId} AND a.id = ${agreementId} AND a.status = 'active'
              AND s.archived_at IS NULL`);
          const agreement = found[0];
          if (!agreement) return;
          const { rows } = await tx.execute<{ person_id: string }>(
            clubHolders(clubId, "club.sponsors.manage"),
          );
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.person_id,
              clubId,
              type: "sponsor.ending" as const,
              subjectType: "sponsor",
              subjectId: agreement.sponsor_id,
              about: [],
              params: {
                kind: agreement.kind,
                ...(agreement.kind === "company" ? { title: agreement.name } : {}),
                date: `${agreement.ends_on}T12:00:00Z`,
              },
              dedupeKey: `sponsor:${agreementId}:ending:${agreement.ends_on}:${r.person_id}`,
            })),
          );
          return;
        }
        // Film for the team's own learning (P4.1). Never a name, nor why a
        // film is hidden: whoever cannot see it yet is told when it is shown.
        case "film.ready": {
          const { clubId, filmId } = DOMAIN_EVENTS["film.ready"].parse(event.payload);
          await useClub(tx, clubId);
          const audience = await filmAudience(tx, clubId, filmId);
          if (!audience) return;
          await notify(
            tx,
            audience.people.map((recipient) => ({
              recipientPersonId: recipient,
              clubId,
              type: "film.new" as const,
              subjectType: "activity_films",
              subjectId: audience.activityId,
              about: [],
              params: { kind: audience.kind },
              dedupeKey: `film:${filmId}`,
            })),
          );
          return;
        }
        case "film.agreement.asked": {
          const { clubId, groupId, agreementId } = DOMAIN_EVENTS["film.agreement.asked"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          await notify(
            tx,
            (await groupLeaders(tx, clubId, [groupId])).map((recipient) => ({
              recipientPersonId: recipient,
              clubId,
              type: "film.question" as const,
              subjectType: "group_film",
              subjectId: groupId,
              about: [],
              params: {},
              dedupeKey: `film:question:${agreementId}`,
            })),
          );
          return;
        }
        // Before invoicing (P3.40): is somebody still in the group? The text
        // says neither who nor why, and those who would answer about
        // themselves or their own child are not told. A treasurer asks about
        // several people one after the other: one notice an hour is enough.
        case "member.question.asked": {
          const { clubId, groupId, questionId } = DOMAIN_EVENTS["member.question.asked"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          const { rows } = await tx.execute<{ person_id: string; hour: string }>(sql`
            SELECT l.person_id, to_char(g.asked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24') AS hour
            FROM public.fee_run_people_groups g
            JOIN public.fee_run_people p ON p.club_id = g.club_id AND p.id = g.run_person_id
            JOIN public.fee_invoice_runs r ON r.club_id = p.club_id AND r.id = p.run_id
              AND r.status <> 'confirmed'
            CROSS JOIN LATERAL app.member_question_leaders(g.club_id, g.group_id, p.person_id) l
            WHERE g.club_id = ${clubId} AND g.id = ${questionId} AND g.group_id = ${groupId}
              AND g.asked_at IS NOT NULL AND g.answer IS NULL`);
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.person_id,
              clubId,
              type: "member.question" as const,
              subjectType: "group_member_questions",
              subjectId: groupId,
              about: [],
              params: {},
              dedupeKey: `member:question:${groupId}:${r.hour}`,
            })),
          );
          return;
        }
        // That there is an answer: the page says which, and what else is
        // missing. A yes that does not hold, because somebody of theirs "ska
        // inte filmas", tells nobody: the page says "asked", and a notice
        // beside it would say that somebody refuses. Nor is there one when it
        // begins to hold: it would say the same afterwards.
        case "film.agreement.answered": {
          const { clubId, agreementId } = DOMAIN_EVENTS["film.agreement.answered"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          const { rows } = await tx.execute<{
            activity_id: string;
            holds: boolean;
            groups: string[];
          }>(sql`
            SELECT g.activity_id,
              g.answer IS NOT NULL AND (g.answer = 'no' OR coalesce(
                (app.film_facts(g.club_id, g.activity_id) #>> '{agreement,otherRefuses}')
                  = 'false', false)) AS holds,
              ARRAY(SELECT ag.group_id FROM public.activity_groups ag
              WHERE ag.club_id = g.club_id AND ag.activity_id = g.activity_id) AS groups
            FROM public.film_agreements g WHERE g.club_id = ${clubId} AND g.id = ${agreementId}`);
          const asked = rows[0];
          if (!asked?.holds) return;
          await notify(
            tx,
            (await groupLeaders(tx, clubId, asked.groups)).map((recipient) => ({
              recipientPersonId: recipient,
              clubId,
              type: "film.answered" as const,
              subjectType: "activity_films",
              subjectId: asked.activity_id,
              about: [],
              params: {},
              dedupeKey: `film:answered:${event.idempotencyKey}`,
            })),
          );
          return;
        }
        // A report goes to those who handle safeguarding, and to nobody else.
        case "film.requested": {
          const { clubId, requestId } = DOMAIN_EVENTS["film.requested"].parse(event.payload);
          await useClub(tx, clubId);
          await notify(tx, await reportNotices(tx, clubId, requestId));
          const { rows } = await tx.execute<{ person_id: string }>(sql`
            SELECT DISTINCT h.person_id FROM public.film_removal_requests r
            CROSS JOIN LATERAL (
              SELECT x.person_id FROM (${clubHolders(clubId, "club.safeguarding.handle")}) x
              UNION
              SELECT y.person_id FROM (${clubHolders(clubId, "club.settings.update")}) y) h
            WHERE r.club_id = ${clubId} AND r.id = ${requestId} AND r.closed_at IS NULL
              AND r.kind = 'removal'
              AND h.person_id IS DISTINCT FROM r.asked_by_person_id`);
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.person_id,
              clubId,
              type: "film.request" as const,
              subjectType: "film_requests",
              subjectId: requestId,
              about: [],
              params: {},
              dedupeKey: `film:request:${requestId}`,
            })),
          );
          return;
        }
        // The group begins to film: its members and the children's guardians
        // are told, and that they may say no.
        case "film.turned_on": {
          const { clubId, groupId } = DOMAIN_EVENTS["film.turned_on"].parse(event.payload);
          await useClub(tx, clubId);
          const { rows } = await tx.execute<{ person_id: string; name: string }>(sql`
            SELECT DISTINCT gm.person_id, g.name FROM public.groups g
            JOIN public.group_memberships gm ON gm.club_id = g.club_id AND gm.valid_to IS NULL
              AND NOT gm.guest AND gm.group_id IN (SELECT ga.group_id FROM public.group_ancestors ga
                WHERE ga.club_id = g.club_id AND ga.ancestor_id = g.id)
            WHERE g.club_id = ${clubId} AND g.id = ${groupId} AND g.archived_at IS NULL`);
          const people = await withGuardians(
            tx,
            rows.map((r) => r.person_id),
            RIGHTS.messages,
          );
          await notify(
            tx,
            [...people].map(([recipient, about]) => ({
              recipientPersonId: recipient,
              clubId,
              type: "film.turned_on" as const,
              subjectType: "my_film_objections",
              subjectId: groupId,
              about,
              params: { group: rows[0]?.name ?? null },
              dedupeKey: `film:turned_on:${event.idempotencyKey}`,
            })),
          );
          return;
        }
        // Sharing workouts with a team's leaders (P3.25 part D). Fixed texts:
        // never what is shared, what was written, or a name.
        case "workout_share.new_leader": {
          const { clubId, shareId } = DOMAIN_EVENTS["workout_share.new_leader"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          const { rows } = await tx.execute<{ person_id: string }>(
            sql`SELECT person_id FROM public.workout_shares WHERE id = ${shareId}`,
          );
          await notify(
            tx,
            [
              ...(await trainingPeople(
                tx,
                rows.map((r) => r.person_id),
              )),
            ].map(([recipient, about]) => ({
              recipientPersonId: recipient,
              clubId,
              type: "workout_share.new_leader" as const,
              subjectType: "workout_shares",
              subjectId: null,
              about,
              params: {},
              dedupeKey: `workout_share:new_leader:${event.idempotencyKey}`,
            })),
          );
          return;
        }
        // A leader's comment to the person and a child's guardians; an answer
        // to those leaders who wrote there and still lead the team.
        case "workout_comment.written": {
          const { clubId, commentId } = DOMAIN_EVENTS["workout_comment.written"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          const comment = await workoutComment(tx, commentId);
          if (!comment) return;
          const { workoutId, groupId } = comment;
          await notify(tx, [
            ...[...comment.people].map(([recipient, about]) => ({
              recipientPersonId: recipient,
              clubId,
              type: "workout_comment.received" as const,
              subjectType: "workout",
              subjectId: workoutId,
              about,
              params: {},
              dedupeKey: `workout_comment:${commentId}`,
            })),
            ...comment.leaders.map((recipient) => ({
              recipientPersonId: recipient,
              clubId,
              type: "workout_comment.answered" as const,
              subjectType: "shared_workout",
              subjectId: workoutId,
              about: [],
              params: { groupId },
              dedupeKey: `workout_comment:${commentId}`,
            })),
          ]);
          return;
        }
        // To the safeguarding officers, never to the one it is about.
        case "workout_comment.reported": {
          const { clubId, reportId } = DOMAIN_EVENTS[event.type].parse(event.payload);
          await useClub(tx, clubId);
          await notify(tx, await reportNotices(tx, clubId, reportId));
          return;
        }
        // Friends (P3.25 part E). Fixed texts: never who, or what was written.
        case "training_friend.asked":
        case "training_friend.accepted":
        case "training_friend.code_used": {
          const { friendshipId } = DOMAIN_EVENTS[event.type].parse(event.payload);
          await notify(tx, await friendshipNotices(tx, event.type, friendshipId));
          return;
        }
        case "friend_comment.written": {
          const { commentId } = DOMAIN_EVENTS[event.type].parse(event.payload);
          await notify(tx, await friendCommentNotices(tx, commentId));
          return;
        }
        // Under 18: the club's officers; between adults: the operators who
        // moderate. Never the one it is about.
        case "friend_comment.reported": {
          const { clubId, reportId } = DOMAIN_EVENTS[event.type].parse(event.payload);
          if (clubId) await useClub(tx, clubId);
          await notify(
            tx,
            clubId
              ? await reportNotices(tx, clubId, reportId)
              : await adultFriendReportNotices(tx, "comment", reportId),
          );
          return;
        }
        // A programme between friends (P3.38 part C): to the friend alone, and
        // a report as the one of a comment.
        case "friend_programme.given": {
          const { friendProgrammeId } = DOMAIN_EVENTS[event.type].parse(event.payload);
          await notify(tx, await friendProgrammeNotices(tx, friendProgrammeId));
          return;
        }
        case "friend_programme.reported": {
          const { clubId, reportId } = DOMAIN_EVENTS[event.type].parse(event.payload);
          if (clubId) await useClub(tx, clubId);
          await notify(
            tx,
            clubId
              ? await reportNotices(tx, clubId, reportId)
              : await adultFriendReportNotices(tx, "programme", reportId),
          );
          return;
        }
        case "training_tip.sent": {
          const { clubId, tipId } = DOMAIN_EVENTS["training_tip.sent"].parse(event.payload);
          await useClub(tx, clubId);
          const { rows } = await tx.execute<{ person_id: string }>(
            sql`SELECT person_id FROM app.workout_tip_recipients(${tipId})`,
          );
          await notify(
            tx,
            [
              ...(await trainingPeople(
                tx,
                rows.map((r) => r.person_id),
              )),
            ].map(([recipient, about]) => ({
              recipientPersonId: recipient,
              clubId,
              type: "training_tip.received" as const,
              subjectType: "training_tip",
              subjectId: tipId,
              about,
              params: {},
              dedupeKey: `training_tip:${tipId}`,
            })),
          );
          return;
        }
        // That there is one, never which, from whom or why. A change is not told
        // to those who put it aside, and at most once a day.
        case "given_programme.given":
        case "given_programme.changed": {
          const { clubId, givenProgrammeId } = DOMAIN_EVENTS[event.type].parse(event.payload);
          await useClub(tx, clubId);
          const { rows } = await tx.execute<{ person_id: string; author_person_id: string }>(sql`
            SELECT r.person_id, r.author_person_id
            FROM app.given_programme_recipients(${givenProgrammeId}) r
            WHERE r.person_id <> r.author_person_id AND NOT EXISTS (
              SELECT 1 FROM public.given_programme_answers a
              WHERE a.given_programme_id = ${givenProgrammeId} AND a.person_id = r.person_id
                AND a.answer = 'put_aside')`);
          const type =
            event.type === "given_programme.given"
              ? ("given_programme.received" as const)
              : ("given_programme.changed" as const);
          const people = await trainingPeople(
            tx,
            rows.map((r) => r.person_id),
          );
          // A leader who gave it to a team where their own child plays knows.
          if (rows[0]) people.delete(rows[0].author_person_id);
          await notify(
            tx,
            [...people].map(([recipient, about]) => ({
              recipientPersonId: recipient,
              clubId,
              type,
              subjectType: "given_programme",
              subjectId: givenProgrammeId,
              about,
              params: {},
              dedupeKey:
                type === "given_programme.changed"
                  ? // eslint-disable-next-line laganda/no-utc-today -- a key for "once a day", nobody's date
                    `${type}:${givenProgrammeId}:${new Date().toISOString().slice(0, 10)}`
                  : `${type}:${event.idempotencyKey}`,
            })),
          );
          return;
        }
        // To the safeguarding officers, never to the one it is about.
        case "given_programme.reported": {
          const { clubId, reportId } = DOMAIN_EVENTS[event.type].parse(event.payload);
          await useClub(tx, clubId);
          await notify(tx, await reportNotices(tx, clubId, reportId));
          return;
        }
        // Plans for one person's development (P3.41). Fixed texts: never a
        // name, what was written or who asks.
        case "development_plan.offered": {
          const { clubId, offerId } = DOMAIN_EVENTS["development_plan.offered"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          await notify(
            tx,
            [...(await offeredDevelopmentPlan(tx, offerId))].map(([recipient, about]) => ({
              recipientPersonId: recipient,
              clubId,
              type: "development_plan.offered" as const,
              subjectType: "development_plan_offer",
              subjectId: offerId,
              about,
              params: {},
              dedupeKey: `development_plan_offer:${offerId}`,
            })),
          );
          return;
        }
        case "development_plan.waiting": {
          const { clubId, planId } = DOMAIN_EVENTS["development_plan.waiting"].parse(event.payload);
          await useClub(tx, clubId);
          await notify(
            tx,
            (await waitingDevelopmentPlan(tx, planId)).map(({ recipient, about }) => ({
              recipientPersonId: recipient,
              clubId,
              type: "development_plan.waiting" as const,
              subjectType: "development_plan",
              subjectId: planId,
              about,
              params: {},
              dedupeKey: `development_plan:waiting:${event.idempotencyKey}`,
            })),
          );
          return;
        }
        // To everybody else who reads it, at most once a day for each plan.
        case "development_plan.written": {
          const { clubId, planId, byPersonId } = DOMAIN_EVENTS["development_plan.written"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          // eslint-disable-next-line laganda/no-utc-today -- a key for "once a day", nobody's date
          const day = new Date().toISOString().slice(0, 10);
          await notify(
            tx,
            (await developmentPlanReaders(tx, [planId]))
              .filter((r) => r.recipient !== byPersonId)
              .map(({ recipient, about, leader }) => ({
                recipientPersonId: recipient,
                clubId,
                type: leader
                  ? ("development_plan.leader_news" as const)
                  : ("development_plan.news" as const),
                subjectType: "development_plan",
                subjectId: planId,
                about,
                params: {},
                dedupeKey: `development_plan:news:${planId}:${day}`,
              })),
          );
          return;
        }
        // Its conversation: the same words, once until the reader has read further.
        case "development_plan.message_written": {
          const { clubId, planId, messageId, byPersonId } = DOMAIN_EVENTS[
            "development_plan.message_written"
          ].parse(event.payload);
          await useClub(tx, clubId);
          await notify(
            tx,
            (await developmentConversationToTell(tx, planId, messageId))
              .filter((r) => r.recipient !== byPersonId)
              .map(({ recipient, about, leader, lastRead }) => ({
                recipientPersonId: recipient,
                clubId,
                type: leader
                  ? ("development_plan.leader_news" as const)
                  : ("development_plan.news" as const),
                subjectType: "development_conversation",
                subjectId: planId,
                about,
                params: {},
                dedupeKey: `development_plan:talk:${planId}:${lastRead ?? "none"}`,
              })),
          );
          return;
        }
        // Turned 18: the guardians read it no longer. To the person alone.
        case "development_plan.adult": {
          const { clubId, planId } = DOMAIN_EVENTS["development_plan.adult"].parse(event.payload);
          await useClub(tx, clubId);
          const { rows } = await tx.execute<{ person_id: string }>(sql`
            SELECT person_id FROM public.development_plans
            WHERE id = ${planId}::uuid AND status = 'open'`);
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.person_id,
              clubId,
              type: "development_plan.adult" as const,
              subjectType: "development_plan",
              subjectId: planId,
              about: [],
              params: {},
              dedupeKey: `development_plan:adult:${planId}`,
            })),
          );
          return;
        }
        // The day chosen for the next follow-up, once to everybody who reads the
        // plan now. Not when it was moved, done or taken away meanwhile.
        case "development_plan.followup_day": {
          const { clubId, planId, day } = DOMAIN_EVENTS["development_plan.followup_day"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          const { rows } = await tx.execute(sql`
            SELECT 1 FROM public.development_plans p JOIN public.people pe ON pe.id = p.person_id
            WHERE p.id = ${planId}::uuid AND p.next_on = ${day}::date
              AND NOT app.development_plan_closed(p)
              AND app.development_plan_agreed(pe.birth_date, p.person_yes_at IS NOT NULL,
                p.guardian_yes_at IS NOT NULL)`);
          if (rows.length === 0) return;
          await notify(
            tx,
            (await developmentPlanReaders(tx, [planId])).map(({ recipient, about, leader }) => ({
              recipientPersonId: recipient,
              clubId,
              type: leader
                ? ("development_plan.leader_followup" as const)
                : ("development_plan.followup" as const),
              subjectType: "development_plan",
              subjectId: planId,
              about,
              params: {},
              dedupeKey: `development_plan:followup:${planId}:${day}`,
            })),
          );
          return;
        }
        case "development_plan.new_leader": {
          const { clubId, planId } = DOMAIN_EVENTS["development_plan.new_leader"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          await notify(
            tx,
            (await developmentPlanReaders(tx, [planId]))
              .filter((r) => !r.leader)
              .map(({ recipient, about }) => ({
                recipientPersonId: recipient,
                clubId,
                type: "development_plan.new_leader" as const,
                subjectType: "development_plan",
                subjectId: planId,
                about,
                params: {},
                dedupeKey: `development_plan:new_leader:${event.idempotencyKey}`,
              })),
          );
          return;
        }
        // 90 days to download it; only when nobody has turned it on again.
        case "development_plan.turned_off": {
          const { clubId, groupId } = DOMAIN_EVENTS["development_plan.turned_off"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          const { rows } = await tx.execute<{ id: string }>(sql`
            SELECT p.id FROM public.development_plans p
            WHERE p.club_id = ${clubId} AND p.status = 'open'
              AND app.development_plan_closed(p)
              ${
                groupId
                  ? sql`AND EXISTS (SELECT 1 FROM public.development_plan_groups pg
                      WHERE pg.plan_id = p.id AND pg.group_id = ${groupId})`
                  : sql``
              } ORDER BY p.id`);
          for (const { id: planId } of rows) {
            await notify(
              tx,
              (await developmentPlanReaders(tx, [planId]))
                .filter((r) => !r.leader)
                .map(({ recipient, about }) => ({
                  recipientPersonId: recipient,
                  clubId,
                  type: "development_plan.turned_off" as const,
                  subjectType: "development_plan",
                  subjectId: planId,
                  about,
                  params: {},
                  dedupeKey: `development_plan:turned_off:${event.idempotencyKey}`,
                })),
            );
          }
          return;
        }
        // Where the money goes (D.2): the board sees the page 30 days before
        // the members do; to those who read the club's budget, once.
        case "money_flow.announced": {
          const { clubId } = DOMAIN_EVENTS["money_flow.announced"].parse(event.payload);
          await useClub(tx, clubId);
          const { rows } = await tx.execute<{ person_id: string; visible_from: string }>(sql`
            SELECT h.person_id, s.visible_from::text FROM public.money_flow_settings s
            CROSS JOIN (${clubHolders(clubId, "club.budget.read")}) h
            WHERE s.club_id = ${clubId} AND s.audience = 'members'
              AND s.visible_from >= current_date`);
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.person_id,
              clubId,
              type: "money_flow.opening" as const,
              subjectType: "money_flow",
              subjectId: clubId,
              about: [],
              params: { date: `${r.visible_from}T12:00:00Z` },
              dedupeKey: `money_flow:${clubId}:opening:${r.person_id}`,
            })),
          );
          return;
        }
        // Shared training content (P3.13, ADR 0078): an operator hid it or shows
        // it again. To those who share in the club; the reason is on its page.
        case "shared_content.hidden":
        case "shared_content.restored": {
          const { clubId, sharedItemId } = DOMAIN_EVENTS["shared_content.hidden"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          const { rows: items } = await tx.execute<{ item_id: string; title: string }>(sql`
            SELECT p.item_id, i.title FROM public.training_publications p
            JOIN public.shared_training_items i ON i.id = p.shared_item_id
            WHERE p.shared_item_id = ${sharedItemId} LIMIT 1`);
          const item = items[0];
          if (!item) return;
          const { rows } = await tx.execute<{ person_id: string }>(
            clubHolders(clubId, "club.training_library.share"),
          );
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.person_id,
              clubId,
              type:
                event.type === "shared_content.hidden" ? "training.hidden" : "training.restored",
              subjectType: "training_item",
              subjectId: item.item_id,
              about: [],
              params: { title: item.title },
              dedupeKey: `${event.idempotencyKey}:${r.person_id}`,
            })),
          );
          return;
        }
        // The answer (decided or expired) and times taken away: whoever asked
        // for the group, or the person renting.
        case "booking_request.answered":
        case "booking.cancelled": {
          const bookingIds =
            event.type === "booking.cancelled"
              ? DOMAIN_EVENTS["booking.cancelled"].parse(event.payload).bookingIds
              : null;
          const { clubId, requestId } = DOMAIN_EVENTS["booking_request.answered"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          const request = await bookingRequestFacts(tx, requestId, bookingIds);
          const recipient = request?.renter ?? request?.requestedBy;
          if (!request || !recipient) return;
          const kind = bookingIds ? "cancelled" : "answered";
          await notify(tx, [
            {
              recipientPersonId: recipient,
              clubId,
              type: request.renter ? (`rental.${kind}` as const) : (`booking.${kind}` as const),
              subjectType: "booking_request",
              subjectId: requestId,
              about: [],
              params: {
                ...request.params,
                status: request.status,
                count: bookingIds ? bookingIds.length : request.confirmed,
              },
              dedupeKey: `booking:${requestId}:${kind}:${event.idempotencyKey}`,
            },
          ]);
          return;
        }
        // Claims were paid (P3.9): each claimant is told once per claim, never the amount.
        case "expense_claim.paid": {
          const { clubId, claimIds } = DOMAIN_EVENTS["expense_claim.paid"].parse(event.payload);
          await useClub(tx, clubId);
          const { rows } = await tx.execute<{ id: string; claimant_person_id: string }>(sql`
            SELECT id, claimant_person_id FROM public.expense_claims
            WHERE id = ANY (${`{${claimIds.join(",")}}`}::uuid[]) AND status = 'paid'`);
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.claimant_person_id,
              clubId,
              type: "expense.paid" as const,
              subjectType: "expense_claim",
              subjectId: r.id,
              about: [],
              params: {},
              dedupeKey: `expense.paid:${r.id}`,
            })),
          );
          return;
        }
        // No certain answer about a payout: those who pay the club's claims.
        case "expense_payout.needs_attention": {
          const { clubId, batchId, payoutId } = DOMAIN_EVENTS[
            "expense_payout.needs_attention"
          ].parse(event.payload);
          await useClub(tx, clubId);
          const { rows } = await tx.execute<{ person_id: string }>(
            clubHolders(clubId, "club.expenses.pay"),
          );
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.person_id,
              clubId,
              type: "expense.payout_needs_attention" as const,
              subjectType: "expense_payout_batch",
              subjectId: batchId,
              about: [],
              params: {},
              dedupeKey: `expense.payout_needs_attention:${payoutId}`,
            })),
          );
          return;
        }
        // A payout account was added or changed (P3.9): its owner is told by
        // e-mail, in case it was not them. Never a number.
        case "expense_payout_account.changed": {
          const { clubId, personId } = DOMAIN_EVENTS["expense_payout_account.changed"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          await notify(tx, [
            {
              recipientPersonId: personId,
              clubId,
              type: "expense.payout_account_changed",
              subjectType: "payout_account",
              subjectId: null,
              about: [],
              params: {},
              dedupeKey: `expense.payout_account_changed:${personId}:${event.idempotencyKey}`,
            },
          ]);
          return;
        }
        // A duty was bought out (P3.9): the group's planners (a planned
        // shift needs someone new); cancelled by a planner: the family.
        case "duty.buyout": {
          const { clubId, buyoutId, kind, byPersonId } = DOMAIN_EVENTS["duty.buyout"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          const { rows } = await tx.execute<{
            person_id: string;
            shift: boolean;
          }>(
            kind === "cancelled"
              ? sql`
                SELECT coalesce(r.payer_person_id, b.created_by_person_id, b.counts_for_person_id)
                    AS person_id, b.assignment_id IS NOT NULL AS shift
                FROM public.duty_buyouts b
                LEFT JOIN public.payment_requests r ON r.id = b.payment_request_id
                WHERE b.id = ${buyoutId}::uuid`
              : sql`
                WITH RECURSIVE b AS (
                  SELECT club_id, group_id, assignment_id IS NOT NULL AS shift
                  FROM public.duty_buyouts WHERE id = ${buyoutId}::uuid
                ), up AS (
                  SELECT g.id, g.parent_group_id FROM b JOIN public.groups g ON g.id = b.group_id
                  UNION
                  SELECT p.id, p.parent_group_id FROM public.groups p JOIN up ON p.id = up.parent_group_id
                ), grp AS (
                  SELECT gm.person_id FROM b
                  JOIN public.group_memberships gm ON gm.club_id = b.club_id
                    AND gm.group_id = b.group_id AND gm.valid_to IS NULL
                  JOIN public.role_permissions rp ON rp.club_id = gm.club_id
                    AND rp.role_id = gm.role_id AND rp.permission = 'group.duties.manage'
                  UNION
                  SELECT o.person_id FROM up
                  JOIN public.group_owners o ON o.group_id = up.id AND o.valid_to IS NULL
                )
                SELECT DISTINCT grp.person_id, (SELECT shift FROM b) AS shift FROM grp`,
          );
          await notify(
            tx,
            rows
              .filter((r) => r.person_id !== byPersonId)
              .map((r) => ({
                recipientPersonId: r.person_id,
                clubId,
                type: "duty.buyout" as const,
                subjectType: "duty_buyout",
                subjectId: buyoutId,
                about: [],
                params: { kind: kind === "cancelled" ? "cancelled" : r.shift ? "shift" : "shares" },
                dedupeKey: `duty.buyout:${buyoutId}:${kind}`,
              })),
          );
          return;
        }
        // Signers were named (P2.4): each is asked to sign, at once.
        case "document.signature_requested": {
          const { clubId, signatureIds } = DOMAIN_EVENTS["document.signature_requested"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          const { rows } = await tx.execute<{
            id: string;
            signer_person_id: string;
            document_id: string;
            series_kind: string | null;
          }>(sql`
            SELECT s.id, s.signer_person_id, v.document_id, f.series_kind
            FROM public.document_signatures s
            JOIN public.document_versions v ON v.id = s.version_id
            JOIN public.documents d ON d.id = v.document_id AND d.deleted_at IS NULL
            JOIN public.document_folders f ON f.id = d.folder_id
            WHERE s.id = ANY (${`{${signatureIds.join(",")}}`}::uuid[]) AND s.signed_at IS NULL`);
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.signer_person_id,
              clubId,
              type: "document.signature_requested" as const,
              subjectType: "governing_document",
              subjectId: r.document_id,
              about: [],
              params: { kind: r.series_kind ?? "other" },
              dedupeKey: `document.signature_requested:${r.id}`,
            })),
          );
          return;
        }
        // A file's deletion date is a week away: its uploader is told.
        case "document.deletion_soon": {
          const { clubId, documentId } = DOMAIN_EVENTS["document.deletion_soon"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          const { rows } = await tx.execute<{
            created_by_person_id: string | null;
            delete_after: string | null;
          }>(sql`
            SELECT created_by_person_id, delete_after::text FROM public.documents
            WHERE id = ${documentId}::uuid AND deleted_at IS NULL`);
          const row = rows[0];
          if (!row?.created_by_person_id || !row.delete_after) return;
          await notify(tx, [
            {
              recipientPersonId: row.created_by_person_id,
              clubId,
              type: "document.deletion_soon",
              subjectType: "document",
              subjectId: documentId,
              about: [],
              params: { date: row.delete_after },
              dedupeKey: `document.deletion_soon:${documentId}:${row.delete_after}`,
            },
          ]);
          return;
        }
        // An announcement was sent (P2.3, ADR 0053): its audience's people
        // (with guardians who receive messages, never its writer) get a
        // notice by the channels it chose, in batches; push never carries
        // its text (only the group's or club's name). Board-only ones are
        // counted, nothing is sent. The counts go on the announcement.
        case "announcement.sent": {
          const { clubId, announcementId } = DOMAIN_EVENTS["announcement.sent"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          const { rows: facts } = await tx.execute<{
            audience_id: string;
            channels: string[];
            important: boolean;
            writer: string | null;
            from_name: string;
            withdrawn: boolean;
          }>(sql`
            SELECT a.audience_id, a.channels, a.important, a.created_by_person_id AS writer,
              coalesce(g.name, c.name) AS from_name, a.withdrawn_at IS NOT NULL AS withdrawn
            FROM public.announcements a
            JOIN public.clubs c ON c.id = a.club_id
            LEFT JOIN public.groups g ON g.id = a.group_id
            WHERE a.id = ${announcementId}::uuid AND a.sent_at IS NOT NULL`);
          const fact = facts[0];
          if (!fact || fact.withdrawn) return;
          const { rows: people } = await tx.execute<{ person_id: string }>(sql`
            SELECT person_id FROM app.audience_people(${fact.audience_id}::uuid)
            WHERE person_id IS DISTINCT FROM ${fact.writer}::uuid`);
          const push = fact.channels.includes("push");
          const email = fact.channels.includes("email");
          if (push || email) {
            const channels = {
              push: options.channels.push && push,
              email: options.channels.email && email,
            };
            const type = fact.important ? "announcement.important" : "announcement.sent";
            for (let i = 0; i < people.length; i += ANNOUNCEMENT_BATCH) {
              await createNotices(
                tx,
                people.slice(i, i + ANNOUNCEMENT_BATCH).map((r) => ({
                  recipientPersonId: r.person_id,
                  clubId,
                  type,
                  subjectType: "announcement",
                  subjectId: announcementId,
                  about: [],
                  params: { from: fact.from_name },
                  dedupeKey: `announcement:${announcementId}`,
                })),
                { channels, now: at },
              );
            }
          }
          await tx.execute(sql`
            UPDATE public.announcements a SET recipient_count = ${people.length},
              email_count = (SELECT count(*)::int FROM public.notifications n
                JOIN public.notification_deliveries d ON d.notification_id = n.id
                WHERE n.subject_type = 'announcement' AND n.subject_id = a.id AND d.channel = 'email'),
              push_count = (SELECT count(DISTINCT n.id)::int FROM public.notifications n
                JOIN public.notification_deliveries d ON d.notification_id = n.id
                WHERE n.subject_type = 'announcement' AND n.subject_id = a.id AND d.channel = 'push')
            WHERE a.id = ${announcementId}::uuid`);
          return;
        }
        // Withdrawn or deleted (P2.3): what is not delivered yet is not.
        case "announcement.withdrawn": {
          const { announcementId } = DOMAIN_EVENTS["announcement.withdrawn"].parse(event.payload);
          await tx.execute(sql`
            UPDATE public.notification_deliveries d SET status = 'skipped', skip_reason = 'obsolete'
            FROM public.notifications n
            WHERE d.notification_id = n.id AND n.subject_type = 'announcement'
              AND n.subject_id = ${announcementId}::uuid AND d.status IN ('queued', 'held')`);
          return;
        }
        case "chat.member.muted": {
          const { clubId, muteId, personId } = DOMAIN_EVENTS["chat.member.muted"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          const { rows } = await tx.execute<{ until: string }>(sql`
            SELECT until::text FROM public.chat_mutes WHERE id = ${muteId}::uuid`);
          if (!rows[0]) return;
          await notify(tx, [
            {
              recipientPersonId: personId,
              clubId,
              type: "chat.member.muted",
              subjectType: "chat_mute",
              subjectId: muteId,
              about: [],
              params: { until: new Date(rows[0].until).toISOString() },
              dedupeKey: `chat.member.muted:${muteId}`,
            },
          ]);
          return;
        }
        case "administrator.suspension.closed": {
          const { clubId, suspensionId, status } = DOMAIN_EVENTS[
            "administrator.suspension.closed"
          ].parse(event.payload);
          await useClub(tx, clubId);
          const suspension = await suspensionFacts(tx, suspensionId);
          if (!suspension) return;
          await notify(
            tx,
            [suspension.target, suspension.requestedBy].map((recipient) => ({
              recipientPersonId: recipient,
              clubId,
              type: "administrator.suspension.closed" as const,
              subjectType: "club_administrators",
              subjectId: clubId,
              about: recipient === suspension.target ? [] : [suspension.target],
              params: { status, self: recipient === suspension.target },
              dedupeKey: `administrator.suspension.closed:${suspensionId}`,
            })),
          );
          return;
        }
        case "administrator.added": {
          const { clubId, personId } = DOMAIN_EVENTS["administrator.added"].parse(event.payload);
          await useClub(tx, clubId);
          const recipients = (await administratorsAndChair(tx, clubId)).filter(
            (r) => r !== personId,
          );
          await notify(
            tx,
            recipients.map((recipient) => ({
              recipientPersonId: recipient,
              clubId,
              type: "administrator.added" as const,
              subjectType: "club_administrators",
              subjectId: clubId,
              about: [personId],
              params: {},
              dedupeKey: `administrator.added:${event.idempotencyKey}`,
            })),
          );
          return;
        }
        case "support.case.changed": {
          const { clubId, caseId, ref, to } = DOMAIN_EVENTS[event.type].parse(event.payload);
          await useClub(tx, clubId);
          const recipients = await supportCaseRecipients(tx, clubId, caseId, to);
          await notify(
            tx,
            recipients.map((recipientPersonId) => ({
              recipientPersonId,
              // An operator is nobody in the club; neither text says what the case is about.
              clubId: to === "club" ? clubId : null,
              type: to === "club" ? "support.case.answered" : "support.case.received",
              subjectType: to === "club" ? "support_case" : "ops_support_case",
              subjectId: caseId,
              about: [],
              params: {},
              dedupeKey: `support.case:${ref}`,
            })),
          );
          return;
        }
        case "platform.server.updated": {
          // An update of the server (P3.26 part E): to the operators who look
          // after it. A version and how it went; no person is in it.
          const { updateId } = DOMAIN_EVENTS[event.type].parse(event.payload);
          const { rows } = await tx.execute<{
            person_id: string;
            server: string;
            kind: string;
            version: string;
            result: string;
          }>(sql`
            SELECT o.person_id, u.server, u.kind, u.version, u.result FROM ops.server_updates u
            CROSS JOIN public.platform_operators o
            JOIN public.platform_operator_capabilities k ON k.person_id = o.person_id
            WHERE u.id = ${updateId}::uuid AND o.valid_to IS NULL AND k.valid_to IS NULL
              AND k.capability = 'maintenance'`);
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.person_id,
              clubId: null,
              type: NOTICE_OF_SERVER[r.kind === "deploy" ? "version" : "rest"][
                r.result === "ok" ? "ok" : "failed"
              ],
              params: {
                kind: r.kind === "deploy" ? r.server : r.kind,
                number: r.version,
                status: r.result,
              },
              subjectType: "server_update",
              subjectId: updateId,
              about: [],
              dedupeKey: `platform.server.updated:${updateId}`,
            })),
          );
          return;
        }
        case "forum.post.written": {
          // An answer, to whoever asked: not their own, nor from somebody
          // whose posts they have hidden, nor once they no longer read it.
          const { postId } = DOMAIN_EVENTS[event.type].parse(event.payload);
          const { rows } = await tx.execute<{ person_id: string; thread_id: string }>(sql`
            SELECT person_id, thread_id FROM app.forum_answered(${postId}::uuid)`);
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.person_id,
              clubId: null,
              type: "forum.answered" as const,
              subjectType: "forum_thread",
              subjectId: r.thread_id,
              about: [],
              params: {},
              dedupeKey: `forum.answered:${postId}`,
            })),
          );
          return;
        }
        case "forum.decision.made":
        case "forum.decision.answered": {
          // To the person it is about, who reads the reason and the answer there.
          const { decisionId } = DOMAIN_EVENTS[event.type].parse(event.payload);
          const { rows } = await tx.execute<{ person_id: string }>(sql`
            SELECT person_id FROM public.forum_decisions
            WHERE id = ${decisionId}::uuid AND person_id IS NOT NULL`);
          const made = event.type === "forum.decision.made";
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.person_id,
              clubId: null,
              type: made ? ("forum.decided" as const) : ("forum.objection.answered" as const),
              subjectType: "forum_decision",
              subjectId: decisionId,
              about: [],
              params: {},
              dedupeKey: `${event.type}:${decisionId}`,
            })),
          );
          return;
        }
        // To those who moderate a forum, those they ask or let in, and the
        // clubs they invite: never which forum it is, or who.
        case "forum.report.written":
        case "forum.decision.objected":
        case "forum.waiting.raised":
        case "forum.request.written":
        case "forum.moderator.asked":
        case "forum.member.let_in":
        case "forum.moderator.left":
        case "forum.club.invited":
        case "forum.chat.written":
          await notify(tx, await forumNotices(tx, event));
          return;
        case "ops.costs.low": {
          // To the operators with `billing` (D.1): how many months are left
          // and when the limit is reached; never an amount.
          const { rows } = await tx.execute<{
            person_id: string;
            months_left: number;
            limit_months: number;
            limit_month: string | null;
            reached: boolean;
          }>(sql`
            SELECT DISTINCT o.person_id, (s.margin_tenths / 10)::int AS months_left, c.limit_months,
              to_char(s.limit_month, 'YYYY-MM') AS limit_month,
              s.margin_tenths <= c.limit_months * 10 AS reached
            FROM ops.cost_status s CROSS JOIN ops.cost_settings c
            CROSS JOIN public.platform_operators o
            JOIN public.platform_operator_capabilities k ON k.person_id = o.person_id
            WHERE s.margin_tenths IS NOT NULL AND o.valid_to IS NULL
              AND k.valid_to IS NULL AND k.capability = 'billing'`);
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.person_id,
              clubId: null,
              type: "ops.costs.low" as const,
              subjectType: "ops_costs",
              subjectId: null,
              about: [],
              params: {
                monthsLeft: r.months_left,
                limitMonths: r.limit_months,
                limitMonth: r.limit_month,
                limitReached: r.reached,
              },
              dedupeKey: `ops.costs.low:${event.idempotencyKey}`,
            })),
          );
          return;
        }
        case "ops.vulnerability.found": {
          // To the operators with `maintenance` (S.8, ADR 0111): the library and
          // how serious. Nothing, if the version that runs no longer has it.
          const { advisory } = DOMAIN_EVENTS["ops.vulnerability.found"].parse(event.payload);
          const { rows } = await tx.execute<{
            person_id: string;
            library: string;
            severity: string;
          }>(sql`
            SELECT DISTINCT o.person_id, v.library, v.severity
            FROM (SELECT library, severity FROM ops.vulnerabilities
              WHERE advisory = ${advisory}
              ORDER BY NOT ops.vulnerability_matters(severity, places, judgement, judged_until),
                sort, library LIMIT 1) v
            CROSS JOIN public.platform_operators o
            JOIN public.platform_operator_capabilities k ON k.person_id = o.person_id
            WHERE o.valid_to IS NULL AND k.valid_to IS NULL AND k.capability = 'maintenance'`);
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.person_id,
              clubId: null,
              type: "ops.vulnerability.found" as const,
              subjectType: "ops_vulnerabilities",
              subjectId: null,
              about: [],
              params: { library: r.library, level: r.severity },
              dedupeKey: `ops.vulnerability.found:${event.idempotencyKey}`,
            })),
          );
          return;
        }
        case "ops.feature.changed": {
          // To the operators with `features` (P3.46), but for the one who chose.
          const { feature, on } = DOMAIN_EVENTS["ops.feature.changed"].parse(event.payload);
          const { rows } = await tx.execute<{ person_id: string }>(sql`
            SELECT DISTINCT o.person_id
            FROM public.platform_operators o
            JOIN public.platform_operator_capabilities k ON k.person_id = o.person_id
            WHERE o.valid_to IS NULL AND k.valid_to IS NULL AND k.capability = 'features'
              AND NOT EXISTS (SELECT 1 FROM ops.installation_features f
                WHERE f.feature = ${feature} AND f.changed_by_person_id = o.person_id)`);
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.person_id,
              clubId: null,
              type: "ops.feature.changed" as const,
              subjectType: "ops_features",
              subjectId: null,
              about: [],
              params: { feature, featureOn: on },
              dedupeKey: `ops.feature.changed:${event.idempotencyKey}`,
            })),
          );
          return;
        }
        case "club_creation_request.created": {
          // To the operators with `clubs` (ADR 0018), but for the one who
          // asks, while it waits. Never which club or who.
          const { requestId } = DOMAIN_EVENTS["club_creation_request.created"].parse(event.payload);
          const { rows } = await tx.execute<{ person_id: string }>(sql`
            SELECT DISTINCT o.person_id
            FROM public.club_creation_requests r
            CROSS JOIN public.platform_operators o
            JOIN public.platform_operator_capabilities k ON k.person_id = o.person_id
            WHERE r.id = ${requestId}::uuid AND r.status = 'pending'
              AND o.person_id <> r.requested_by_person_id
              AND o.valid_to IS NULL AND k.valid_to IS NULL AND k.capability = 'clubs'`);
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.person_id,
              clubId: null,
              type: "ops.club.requested" as const,
              subjectType: "ops_club_requests",
              subjectId: null,
              about: [],
              params: {},
              dedupeKey: `ops.club.requested:${requestId}`,
            })),
          );
          return;
        }
        case "ops.secret.changed": {
          // To every operator (P3.47), whoever did it too: the name only.
          const { name, source } = DOMAIN_EVENTS["ops.secret.changed"].parse(event.payload);
          await notify(
            tx,
            (await activeOperators(tx)).map((personId) => ({
              recipientPersonId: personId,
              clubId: null,
              type: "ops.secret.changed" as const,
              subjectType: "ops_secrets",
              subjectId: null,
              about: [],
              params: { secret: name, source },
              dedupeKey: `ops.secret.changed:${event.idempotencyKey}`,
            })),
          );
          return;
        }
        case "ops.storage.low": {
          // To the operators with `maintenance` (P3.38): per cent of the
          // total, never how much or whose.
          const { warning } = DOMAIN_EVENTS["ops.storage.low"].parse(event.payload);
          const { rows } = await tx.execute<{ person_id: string; percent: number }>(sql`
            SELECT DISTINCT o.person_id,
              (s.training_bytes * 100 / (c.training_total_gb * 1073741824::bigint))::int AS percent
            FROM ops.storage_status s CROSS JOIN ops.storage_settings c
            CROSS JOIN public.platform_operators o
            JOIN public.platform_operator_capabilities k ON k.person_id = o.person_id
            WHERE o.valid_to IS NULL AND k.valid_to IS NULL AND k.capability = 'maintenance'`);
          await notify(
            tx,
            rows.map((r) => ({
              recipientPersonId: r.person_id,
              clubId: null,
              type: "ops.storage.low" as const,
              subjectType: "ops_storage",
              subjectId: null,
              about: [],
              params: { percent: r.percent, storageFull: warning === "full" },
              dedupeKey: `ops.storage.low:${event.idempotencyKey}`,
            })),
          );
          return;
        }
        case "club.manager.invited":
        case "club.manager.invitation_accepted": {
          // An operator's invitation to become manager (P3.26): everyone who
          // administers the club is told; never by which operator, why or to
          // which address. A club without a manager has nobody to tell.
          const { clubId, invitationId } = DOMAIN_EVENTS["club.manager.invited"].parse(
            event.payload,
          );
          const accepted = event.type === "club.manager.invitation_accepted";
          await useClub(tx, clubId);
          const wait = accepted ? null : await operatorInvitationWait(tx, invitationId);
          const { rows } = await tx.execute<{ person_id: string }>(
            clubHolders(clubId, "club.roles.manage"),
          );
          const { rows: facts } = await tx.execute<{ sent: string; time_zone: string }>(sql`
            SELECT i.created_at::text AS sent, c.time_zone FROM public.invitations i
            JOIN public.clubs c ON c.id = i.club_id WHERE i.id = ${invitationId}`);
          if (!facts[0]) return;
          const params = {
            startsAt: new Date(facts[0].sent).toISOString(),
            timeZone: facts[0].time_zone,
            // Noon UTC: the same day in the club's time zone.
            ...(wait ? { date: `${wait.from}T12:00:00.000Z` } : {}),
          };
          const joined = accepted ? (event.payload as { personId?: unknown }).personId : null;
          await notify(
            tx,
            rows
              .filter((r) => r.person_id !== joined)
              .map((r) => ({
                recipientPersonId: r.person_id,
                clubId,
                type: event.type as "club.manager.invited" | "club.manager.invitation_accepted",
                subjectType: accepted ? "club_administrators" : "club_invitations",
                subjectId: clubId,
                about: [],
                params,
                dedupeKey: `${event.type}:${invitationId}`,
              })),
          );
          return;
        }
        case "club.administrators.grace_started": {
          const { clubId } = DOMAIN_EVENTS["club.administrators.grace_started"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          const graceUntil = await graceOf(tx, clubId);
          if (!graceUntil) return;
          await notify(
            tx,
            (await administratorsAndChair(tx, clubId)).map((recipient) => ({
              recipientPersonId: recipient,
              clubId,
              type: "club.administrators.grace_started" as const,
              subjectType: "club_administrators",
              subjectId: clubId,
              about: [],
              params: { graceUntil: graceUntil.toISOString() },
              dedupeKey: `club.administrators.grace_started:${clubId}`,
            })),
          );
          return;
        }
        case "role.unassigned": {
          const { clubId, personId, roleId } = DOMAIN_EVENTS["role.unassigned"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          await notify(tx, [
            {
              recipientPersonId: personId,
              clubId,
              type: "role.unassigned" as const,
              subjectType: "my_roles",
              subjectId: roleId,
              about: [],
              params: { role: await roleName(tx, clubId, roleId) },
              dedupeKey: `role.unassigned:${event.idempotencyKey}`,
            },
          ]);
          return;
        }
        case "assignment.ended": {
          const { clubId, personId, kind, groupId } = DOMAIN_EVENTS["assignment.ended"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          const { rows } = await tx.execute<{ person_id: string }>(sql`
            ${clubHolders(clubId, "club.roles.manage")}
            UNION
            SELECT person_id FROM public.group_owners
            WHERE club_id = ${clubId} AND group_id = ${groupId ?? null}::uuid AND valid_to IS NULL`);
          await notify(
            tx,
            rows
              .filter((r) => r.person_id !== personId)
              .map((r) => ({
                recipientPersonId: r.person_id,
                clubId,
                type: "assignment.ended" as const,
                subjectType: "club",
                subjectId: clubId,
                about: [personId],
                params: { kind },
                dedupeKey: `assignment.ended:${event.idempotencyKey}`,
              })),
          );
          return;
        }
        // Groups for one occasion (P3.39 part C): a team's leaders are asked;
        // the occasion's leaders are told the answer. When the team is taken
        // out by others than its own leaders, those are told too.
        case "occasion.group.asked":
        case "occasion.group.answered": {
          const asked = event.type === "occasion.group.asked";
          const answer = asked
            ? null
            : DOMAIN_EVENTS["occasion.group.answered"].parse(event.payload);
          const { clubId, occasionId, groupId } =
            answer ?? DOMAIN_EVENTS["occasion.group.asked"].parse(event.payload);
          await useClub(tx, clubId);
          const { rows } = await tx.execute<{
            title: string;
            group_name: string;
            open: boolean;
          }>(sql`
            SELECT o.name AS title, g.name AS group_name,
              EXISTS (SELECT 1 FROM public.group_occasion_groups x
                WHERE x.occasion_id = o.id AND x.group_id = g.id AND x.status = 'asked') AS open
            FROM public.groups o JOIN public.groups g ON g.club_id = o.club_id AND g.id = ${groupId}
            WHERE o.id = ${occasionId}`);
          const row = rows[0];
          // Answered or taken back before the notice was sent.
          if (!row || (asked && !row.open)) return;
          const params = { title: row.title, group: row.group_name };
          const type = !answer
            ? "occasion.group.asked"
            : answer.status === "in"
              ? "occasion.group.joined"
              : (`occasion.group.${answer.status}` as const);
          const by = answer?.byPersonId ?? null;
          const send = async (to: string, subjectType: string) =>
            notify(
              tx,
              (await groupPlanners(tx, clubId, to))
                .filter((id) => id !== by)
                .map((recipientPersonId) => ({
                  recipientPersonId,
                  clubId,
                  type,
                  subjectType,
                  subjectId: to,
                  about: [],
                  params,
                  dedupeKey: `${type}:${event.idempotencyKey}`,
                })),
            );
          if (!asked) await send(occasionId, "group");
          if (asked || type === "occasion.group.left") await send(groupId, "group_occasions");
          return;
        }
        // Waiting lists (P1.10a, P1.10b; ADR 0043): the applicant (if they
        // have a login) and whoever applied for them are told; an offer also
        // reaches the applicant's full guardians. The group's name, the
        // reason code and the deadline only: never a note.
        case "waitlist.entry.created":
        case "waitlist.offer.sent":
        case "waitlist.offer.expired":
        case "waitlist.admitted":
        case "waitlist.entry.closed": {
          const type = event.type;
          const { clubId, entryId } = DOMAIN_EVENTS[type].parse(event.payload);
          await useClub(tx, clubId);
          const { rows } = await tx.execute<{
            person_id: string;
            requested_by_person_id: string;
            closed_reason: string | null;
            offer_expires_at: Date | null;
            group_id: string;
            group_name: string;
            time_zone: string;
          }>(sql`
            SELECT w.person_id, w.requested_by_person_id, w.closed_reason, w.offer_expires_at,
              w.group_id, g.name AS group_name, c.time_zone
            FROM public.group_waitlist_entries w
            JOIN public.groups g ON g.id = w.group_id
            JOIN public.clubs c ON c.id = w.club_id
            WHERE w.id = ${entryId}`);
          const entry = rows[0];
          if (!entry) return;
          const recipients = new Set([entry.person_id, entry.requested_by_person_id]);
          if (type === "waitlist.offer.sent") {
            const family = await withGuardians(tx, [entry.person_id], ["act_on_behalf"]);
            for (const id of family.keys()) recipients.add(id);
          }
          await notify(
            tx,
            [...recipients].map((recipient) => ({
              recipientPersonId: recipient,
              clubId,
              type,
              subjectType: "group_waitlist_entry",
              subjectId: entryId,
              about: [entry.person_id],
              params: {
                group: entry.group_name,
                ...(type === "waitlist.entry.closed"
                  ? { closedReason: entry.closed_reason ?? "removed_by_owner" }
                  : {}),
                ...(type === "waitlist.offer.sent" && entry.offer_expires_at
                  ? { deadline: entry.offer_expires_at, timeZone: entry.time_zone }
                  : {}),
              },
              dedupeKey: `${type}:${entryId}`,
            })),
          );
          // P1.14: those who may admit learn of a new application: the
          // owners of the group or its ancestors, else the club managers.
          if (type === "waitlist.entry.created") {
            const admitters = (await waitlistAdmitters(tx, clubId, entryId)).filter(
              (id) => id !== entry.requested_by_person_id && id !== entry.person_id,
            );
            await notify(
              tx,
              admitters.map((recipient) => ({
                recipientPersonId: recipient,
                clubId,
                type: "waitlist.entry.received" as const,
                subjectType: "group_waitlist",
                subjectId: entry.group_id,
                about: [entry.person_id],
                params: { group: entry.group_name },
                dedupeKey: `waitlist.entry.received:${entryId}`,
              })),
            );
          }
          return;
        }
        case "club.privacy_policy.published": {
          const { clubId, policyId } = DOMAIN_EVENTS["club.privacy_policy.published"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          // Members and the full guardians of members (one statement each).
          const { rows } = await tx.execute<{ person_id: string }>(sql`
            SELECT m.person_id FROM public.club_memberships m
            WHERE m.club_id = ${clubId} AND m.valid_to IS NULL AND m.status IN ('active', 'paused')`);
          const recipients = await withGuardians(
            tx,
            rows.map((r) => r.person_id),
            ["act_on_behalf"],
          );
          await notify(
            tx,
            [...recipients.keys()].map((recipient) => ({
              recipientPersonId: recipient,
              clubId,
              type: "club.privacy_policy.updated" as const,
              subjectType: "club_privacy_policy",
              subjectId: policyId,
              about: [],
              params: {},
              dedupeKey: `club.privacy_policy:${policyId}`,
            })),
          );
          return;
        }
        // Privacy (P1.8b): a data file is ready; an erasure was scheduled or stopped.
        case "privacy.export.ready": {
          const { exportId, requestedByPersonId } = DOMAIN_EVENTS["privacy.export.ready"].parse(
            event.payload,
          );
          await notify(tx, [
            {
              recipientPersonId: requestedByPersonId,
              clubId: null,
              type: "privacy.export.ready",
              subjectType: "data_export",
              subjectId: exportId,
              about: [],
              params: {},
              dedupeKey: `privacy.export.ready:${exportId}`,
            },
          ]);
          return;
        }
        // Protected identity (P1.12): every club manager of the affected clubs
        // (the club; for the global flag every club where the person or a ward
        // of theirs is a member), never naming the person; when a guardian
        // turns a child's flag off, the other full guardians too.
        case "person.protection.changed": {
          const payload = DOMAIN_EVENTS["person.protection.changed"].parse(event.payload);
          if (payload.enabled === undefined) return;
          const by = payload.byPersonId ?? null;
          let clubIds: string[];
          if (payload.clubId) {
            clubIds = [payload.clubId];
          } else {
            const { rows } = await tx.execute<{ id: string }>(
              sql`SELECT privacy.person_club_ids(${payload.personId}) AS id`,
            );
            clubIds = rows.map((r) => r.id);
          }
          const notices: Notice[] = [];
          for (const clubId of clubIds) {
            await useClub(tx, clubId);
            const { rows } = await tx.execute<{ person_id: string }>(sql`
              SELECT DISTINCT h.person_id FROM (${clubHolders(clubId, "person.protection.set")}) h
              WHERE h.person_id <> ${payload.personId}
                AND h.person_id IS DISTINCT FROM ${by}::uuid`);
            for (const r of rows) {
              notices.push({
                recipientPersonId: r.person_id,
                clubId,
                type: "member.protection.changed",
                subjectType: "club_protected",
                subjectId: null,
                about: [],
                params: { change: payload.enabled ? "on" : "off" },
                dedupeKey: `member.protection.changed:${event.idempotencyKey}:${clubId}`,
              });
            }
          }
          await tx.execute(sql`SELECT set_config('app.club_id', '', true)`);
          if (!payload.enabled && !payload.clubId && by && by !== payload.personId) {
            const { rows } = await tx.execute<{ guardian_person_id: string }>(sql`
              SELECT guardian_person_id FROM public.guardianships
              WHERE ward_person_id = ${payload.personId} AND guardian_person_id <> ${by}
                AND kind IN ('parent', 'legal_guardian') AND status = 'active'
                AND valid_to IS NULL`);
            for (const g of rows) {
              notices.push({
                recipientPersonId: g.guardian_person_id,
                clubId: null,
                type: "family.protection.removed",
                subjectType: "guardianship",
                subjectId: null,
                about: [],
                params: {},
                dedupeKey: `family.protection.removed:${event.idempotencyKey}`,
              });
            }
          }
          await notify(tx, notices);
          return;
        }
        // The club filled in a missing birth date (ADR 0057): never which.
        case "person.birth_date.added": {
          const { clubId, personId } = DOMAIN_EVENTS["person.birth_date.added"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          const guardians = await withGuardians(tx, [personId], RIGHTS.messages);
          await notify(
            tx,
            [...guardians.keys()].map((recipient) => ({
              recipientPersonId: recipient,
              clubId,
              type: "birth_date.added",
              subjectType: "person",
              subjectId: personId,
              about: recipient === personId ? [] : [personId],
              params: {},
              dedupeKey: `birth_date.added:${event.idempotencyKey}:${recipient}`,
            })),
          );
          return;
        }
        // Profile pictures (P3.3, ADR 0061): the person and the guardians who
        // act for them are told why a leader took their picture away.
        case "person.picture.removed": {
          const { clubId, personId, reason } = DOMAIN_EVENTS["person.picture.removed"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          const guardians = await withGuardians(tx, [personId], RIGHTS.messages);
          await notify(
            tx,
            [...guardians.keys()].map((recipient) => ({
              recipientPersonId: recipient,
              clubId,
              type: "picture.removed",
              subjectType: "person",
              subjectId: personId,
              about: recipient === personId ? [] : [personId],
              params: { reason },
              dedupeKey: `picture.removed:${event.idempotencyKey}:${recipient}`,
            })),
          );
          return;
        }
        // Calendar subscriptions (P1.11): the owner is told when the system
        // revoked a feed (unused for a year, access lost); not when they
        // removed or replaced it themselves.
        // Billing (P1.13, ADR 0045): club managers and treasurers (the trial's
        // end: club managers) get a catalogue notice with the invoice number,
        // amount and dates; the invoice itself goes to the invoice address.
        case "billing.invoice.issued":
        case "billing.invoice.overdue":
        case "billing.subscription.changed":
        case "billing.card.failed": {
          const notices = await billingNotices(tx, event);
          await notify(tx, notices);
          return;
        }
        case "calendar.feed.revoked": {
          const { feedId, personId } = DOMAIN_EVENTS["calendar.feed.revoked"].parse(event.payload);
          const { rows } = await tx.execute<{ revoked_reason: string | null }>(sql`
            SELECT revoked_reason FROM public.calendar_feeds WHERE id = ${feedId}`);
          const reason = rows[0]?.revoked_reason;
          if (reason !== "unused" && reason !== "access_lost") return;
          await notify(tx, [
            {
              recipientPersonId: personId,
              clubId: null,
              type: "calendar.feed.revoked",
              subjectType: "calendar_feed",
              subjectId: feedId,
              about: [],
              params: { feedReason: reason },
              dedupeKey: `calendar.feed.revoked:${feedId}`,
            },
          ]);
          return;
        }
        case "privacy.erasure.scheduled":
        case "privacy.erasure.blocked": {
          const { requestId } = DOMAIN_EVENTS[event.type].parse(event.payload);
          const { rows } = await tx.execute<{
            person_id: string;
            requested_by_person_id: string;
            kind: string;
            scheduled_for: Date;
          }>(sql`
            SELECT person_id, requested_by_person_id, kind, scheduled_for
            FROM public.erasure_requests WHERE id = ${requestId}`);
          const request = rows[0];
          if (!request) return;
          const scheduledFor = new Date(request.scheduled_for).toISOString();
          if (event.type === "privacy.erasure.blocked") {
            await notify(tx, [
              {
                recipientPersonId: request.requested_by_person_id,
                clubId: null,
                type: "account.deletion.blocked",
                subjectType: "erasure_request",
                subjectId: requestId,
                about: request.kind === "ward_erasure" ? [request.person_id] : [],
                params: {},
                dedupeKey: `account.deletion.blocked:${requestId}`,
              },
            ]);
            return;
          }
          if (request.kind === "account_deletion") {
            const timeZone = await accountTimeZone(tx, request.person_id);
            await notify(tx, [
              {
                recipientPersonId: request.person_id,
                clubId: null,
                type: "account.deletion.scheduled",
                subjectType: "erasure_request",
                subjectId: requestId,
                about: [],
                params: { scheduledFor, timeZone },
                dedupeKey: `account.deletion.scheduled:${requestId}`,
              },
            ]);
            return;
          }
          // A ward's erasure: every other full guardian is told and may cancel.
          const { rows: guardians } = await tx.execute<{ guardian_person_id: string }>(sql`
            SELECT guardian_person_id FROM public.guardianships
            WHERE ward_person_id = ${request.person_id}
              AND guardian_person_id <> ${request.requested_by_person_id}
              AND kind IN ('parent', 'legal_guardian') AND status = 'active'
              AND valid_to IS NULL`);
          const notices: Notice[] = [];
          for (const g of guardians) {
            notices.push({
              recipientPersonId: g.guardian_person_id,
              clubId: null,
              type: "person.erasure.scheduled",
              subjectType: "erasure_request",
              subjectId: requestId,
              about: [request.person_id],
              params: { scheduledFor, timeZone: await accountTimeZone(tx, g.guardian_person_id) },
              dedupeKey: `person.erasure.scheduled:${requestId}`,
            });
          }
          await notify(tx, notices);
          return;
        }
        case "automation.messages.created": {
          const { clubId, messageIds } = DOMAIN_EVENTS["automation.messages.created"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          await notify(tx, await automationNotices(tx, clubId, messageIds));
          return;
        }
        case "automation.paused": {
          const { clubId, installationId } = DOMAIN_EVENTS["automation.paused"].parse(
            event.payload,
          );
          await useClub(tx, clubId);
          const { rows } = await tx.execute<{ person_id: string }>(
            clubHolders(clubId, "club.automations.manage"),
          );
          const notice = {
            clubId,
            type: "automation.paused" as const,
            about: [],
            params: {},
            dedupeKey: `automation.paused:${event.id}`,
          };
          const managers = rows.map((r) => r.person_id);
          // A group's automation (P3.10): also the leader who installed it,
          // whose page is the group's.
          const { rows: leaders } = await tx.execute<{ person_id: string; group_id: string }>(sql`
            SELECT run_as_person_id AS person_id, group_id FROM public.automation_installations
            WHERE id = ${installationId}::uuid AND group_id IS NOT NULL`);
          await notify(tx, [
            ...managers.map((id) => ({
              ...notice,
              recipientPersonId: id,
              subjectType: "club_automations",
              subjectId: installationId,
            })),
            ...leaders
              .filter((l) => !managers.includes(l.person_id))
              .map((l) => ({
                ...notice,
                recipientPersonId: l.person_id,
                subjectType: "group_automations",
                subjectId: l.group_id,
              })),
          ]);
          return;
        }
        default:
          if ((MOVED_EVENTS as readonly string[]).includes(event.type)) {
            await movedEvent(tx, event as OutboxEvent<MovedEvent>);
          }
      }
    },
  };

  async function movedEvent(tx: Tx, event: OutboxEvent<MovedEvent>): Promise<void> {
    const origin: MovedOrigin = {
      type: event.type,
      payload: event.payload,
      idempotencyKey: event.idempotencyKey,
    };
    const emails = await movedEmails(tx, options.mail, origin);
    if (emails.size === 0) return;
    const shape = await movedShape(tx, origin);
    if (!shape) return;
    await notify(
      tx,
      [...emails.keys()].map((recipient) => ({
        recipientPersonId: recipient,
        clubId: shape.clubId,
        type: shape.type,
        subjectType: shape.subjectType,
        subjectId: shape.subjectId,
        about: shape.about.filter((id) => id !== recipient),
        params: { ...shape.params, origin },
        dedupeKey: `${origin.type}:${event.idempotencyKey}`,
        dueAt: shape.dueAt ?? null,
      })),
    );
  }
}

/**
 * The notices of an automation's messages: to the subject and their
 * guardians who receive messages (ADR 0039/0047), or to a role's holders
 * or a group's owners.
 */
async function automationNotices(
  tx: Tx,
  clubId: string,
  messageIds: readonly string[],
): Promise<Notice[]> {
  const { rows } = await tx.execute<{
    id: string;
    kind: "subject" | "notice";
    welcome: boolean;
    titles: Record<string, string>;
    role_id: string | null;
    group_id: string | null;
    about_person_id: string | null;
  }>(sql`
    SELECT m.id, m.kind, m.welcome, m."values" -> 'titles' AS titles, m.role_id, m.group_id,
      m.about_person_id
    FROM public.automation_messages m
    WHERE m.id = ANY (${`{${messageIds.join(",")}}`}::uuid[]) AND m.club_id = ${clubId}::uuid`);
  const notices: Notice[] = [];
  for (const m of rows) {
    const base = {
      clubId,
      subjectType: "automation_message",
      subjectId: m.id,
      params: { titles: m.titles ?? {} },
      dedupeKey: `automation.message:${m.id}`,
    };
    if (m.kind === "subject") {
      if (!m.about_person_id) continue;
      const recipients = await withGuardians(tx, [m.about_person_id], RIGHTS.messages);
      for (const [recipient, wards] of recipients) {
        notices.push({
          ...base,
          recipientPersonId: recipient,
          type: m.welcome ? ("automation.welcome" as const) : ("automation.message" as const),
          about: wards,
        });
      }
      continue;
    }
    const { rows: holders } = await tx.execute<{ person_id: string }>(
      m.role_id
        ? sql`SELECT DISTINCT person_id FROM public.club_role_assignments
            WHERE club_id = ${clubId}::uuid AND role_id = ${m.role_id}::uuid AND valid_to IS NULL`
        : sql`SELECT DISTINCT person_id FROM public.group_owners
            WHERE group_id = ${m.group_id}::uuid AND valid_to IS NULL`,
    );
    for (const h of holders) {
      notices.push({
        ...base,
        recipientPersonId: h.person_id,
        type: "automation.notice" as const,
        about: m.about_person_id && m.about_person_id !== h.person_id ? [m.about_person_id] : [],
      });
    }
  }
  return notices;
}

interface MovedShape {
  type: NotificationType;
  clubId: string | null;
  subjectType: string;
  subjectId: string | null;
  about: string[];
  params: Record<string, unknown>;
  dueAt?: Date | null;
}

/** Type, subject and params (no names) of a moved event's notice. */
async function movedShape(tx: Tx, origin: MovedOrigin): Promise<MovedShape | null> {
  const p = origin.payload;
  const id = (key: string) => (typeof p[key] === "string" ? p[key] : null);
  switch (origin.type) {
    case "join_request.decided": {
      const clubId = id("clubId")!;
      await useClub(tx, clubId);
      const { rows } = await tx.execute<{ person_id: string; status: string }>(sql`
        SELECT person_id, status FROM public.join_requests WHERE id = ${id("joinRequestId")}`);
      return {
        type: "join_request.decided",
        clubId,
        subjectType: "club",
        subjectId: clubId,
        about: rows[0] ? [rows[0].person_id] : [],
        params: { status: rows[0]?.status ?? "" },
      };
    }
    case "club_creation_request.decided": {
      const { rows } = await tx.execute<{
        status: string;
        name: string;
        created_club_id: string | null;
      }>(sql`
        SELECT status, name, created_club_id FROM public.club_creation_requests WHERE id = ${id("requestId")}`);
      return {
        type: "club_creation.decided",
        clubId: null,
        subjectType: "club_creation_request",
        subjectId: id("requestId"),
        about: [],
        params: {
          status: rows[0]?.status ?? "",
          title: rows[0]?.name ?? "",
          createdClubId: rows[0]?.created_club_id ?? null,
        },
      };
    }
    case "club.manager.changed":
      return {
        type: "club.managers.changed",
        clubId: id("clubId"),
        subjectType: "club",
        subjectId: id("clubId"),
        about: id("personId") ? [id("personId")!] : [],
        params: { change: p.change ?? "" },
      };
    case "members.exported":
      return {
        type: "members.exported",
        clubId: id("clubId"),
        subjectType: "member_export",
        subjectId: id("exportId"),
        about: [],
        params: {},
      };
    case "members.import.finished": {
      const clubId = id("clubId")!;
      await useClub(tx, clubId);
      const { rows } = await tx.execute<{ status: string; counts: { imported?: number } }>(sql`
        SELECT status, counts FROM public.member_imports WHERE id = ${id("importId")}`);
      return {
        type: "members.import.finished",
        clubId,
        subjectType: "member_import",
        subjectId: id("importId"),
        about: [],
        params: {
          status: rows[0]?.status === "done" ? "done" : "failed",
          imported: rows[0]?.counts.imported ?? 0,
        },
      };
    }
    case "guardianship.invitation.accepted":
      return {
        type: "family.accepted",
        clubId: null,
        subjectType: "guardianship",
        subjectId: null,
        about: id("wardPersonId") ? [id("wardPersonId")!] : [],
        params: {},
      };
    case "guardianship.ward.own_login_age":
      return {
        type: "family.own_login_age",
        clubId: null,
        subjectType: "guardianship",
        subjectId: null,
        about: [id("wardPersonId")!],
        params: {},
      };
    case "guardianship.ward.adult":
      return {
        type: "family.adult",
        clubId: null,
        subjectType: "guardianship",
        subjectId: null,
        about: [id("wardPersonId")!],
        params: {},
      };
    case "guardianship.adult.ended":
      // No longer family: the notice does not name the young person.
      return {
        type: "family.adult_ended",
        clubId: null,
        subjectType: "guardianship",
        subjectId: null,
        about: [],
        params: {},
      };
    case "event.offer.made": {
      const clubId = id("clubId")!;
      const e = await eventFacts(tx, clubId, id("eventId")!);
      if (!e) return null;
      const { rows } = await tx.execute<{ offer_expires_at: string | null }>(sql`
        SELECT offer_expires_at FROM public.event_registrations WHERE id = ${id("registrationId")}`);
      const offered = p.kind === "offered";
      return {
        type: offered ? "event.offer.offered" : "event.offer.confirmed",
        clubId,
        subjectType: "event",
        subjectId: e.id,
        about: [id("personId")!],
        params: {
          ...eventParams(e),
          ...(offered && rows[0]?.offer_expires_at ? { deadline: rows[0].offer_expires_at } : {}),
        },
        dueAt: e.startsAt,
      };
    }
    default:
      return null;
  }
}

/**
 * Who gets billing notices: those who read the club's invoices (managers and
 * treasurers), or only those who choose the plan (managers).
 */
async function billingRecipients(tx: Tx, clubId: string, managersOnly: boolean): Promise<string[]> {
  const permission = managersOnly ? "billing.subscription.change" : "billing.invoices.read";
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    SELECT DISTINCT h.person_id FROM (${clubHolders(clubId, permission)}) h`);
  return rows.map((r) => r.person_id);
}

/** The notices of a billing event (none for changes nobody needs to hear about). */
async function billingNotices(tx: Tx, event: OutboxEvent): Promise<Notice[]> {
  const DAY = 86_400_000;
  let clubId: string;
  let type: NotificationType;
  let subjectId: string | null = null;
  let params: Record<string, unknown> = {};
  let managersOnly = false;
  if (
    event.type === "billing.invoice.issued" ||
    event.type === "billing.invoice.overdue" ||
    event.type === "billing.card.failed"
  ) {
    const p = DOMAIN_EVENTS["billing.invoice.issued"].parse(event.payload);
    clubId = p.clubId;
    await useClub(tx, clubId);
    const { rows } = await tx.execute<{
      number: string | null;
      kind: string;
      total_minor: string;
      currency: string;
      due_at: Date | null;
      time_zone: string;
    }>(sql`
      SELECT i.number, i.kind, i.total_minor, i.currency, i.due_at, c.time_zone
      FROM billing.invoices i JOIN public.clubs c ON c.id = i.club_id
      WHERE i.id = ${p.invoiceId}`);
    const invoice = rows[0];
    if (!invoice?.number) return [];
    subjectId = p.invoiceId;
    const level =
      event.type === "billing.invoice.overdue"
        ? DOMAIN_EVENTS["billing.invoice.overdue"].parse(event.payload).level
        : 0;
    type =
      event.type === "billing.card.failed"
        ? "billing.card.failed"
        : event.type === "billing.invoice.overdue"
          ? "billing.invoice.reminder"
          : "billing.invoice.issued";
    params = {
      number: invoice.number,
      kind: invoice.kind,
      amountMinor: Number(invoice.total_minor),
      currency: invoice.currency,
      level,
      ...(event.type === "billing.card.failed"
        ? { final: DOMAIN_EVENTS["billing.card.failed"].parse(event.payload).final ? "yes" : "no" }
        : {}),
      // The due date; for the second reminder the day the club becomes read-only.
      date: invoice.due_at
        ? new Date(new Date(invoice.due_at).getTime() + (level >= 2 ? 30 * DAY : 0)).toISOString()
        : null,
      timeZone: invoice.time_zone,
    };
  } else {
    const p = DOMAIN_EVENTS["billing.subscription.changed"].parse(event.payload);
    clubId = p.clubId;
    const types: Partial<Record<typeof p.change, NotificationType>> = {
      trial_ending: "billing.trial.ending",
      past_due: "billing.past_due",
      read_only: "billing.read_only",
      restored: "billing.restored",
    };
    const mapped = types[p.change];
    if (!mapped) return [];
    type = mapped;
    managersOnly = p.change === "trial_ending";
    await useClub(tx, clubId);
    const { rows } = await tx.execute<{ trial_ends_at: Date | null; time_zone: string }>(sql`
      SELECT s.trial_ends_at, c.time_zone FROM billing.subscriptions s
      JOIN public.clubs c ON c.id = s.club_id WHERE s.club_id = ${clubId}`);
    params = {
      date:
        p.change === "trial_ending" && rows[0]?.trial_ends_at
          ? new Date(rows[0].trial_ends_at).toISOString()
          : null,
      timeZone: rows[0]?.time_zone ?? null,
    };
  }
  const recipients = await billingRecipients(tx, clubId, managersOnly);
  return recipients.map((recipientPersonId) => ({
    recipientPersonId,
    clubId,
    type,
    subjectType: "club_billing",
    subjectId,
    about: [],
    params,
    dedupeKey: `${type}:${event.idempotencyKey}:${clubId}`,
  }));
}

/**
 * Who may admit to a group's waiting list (`group.waitlist.manage`): the
 * owners of the group or of its ancestors; the club managers when it has
 * none (P1.14).
 */
async function waitlistAdmitters(tx: Tx, clubId: string, entryId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    WITH RECURSIVE g AS (
      SELECT w.group_id AS id FROM public.group_waitlist_entries w WHERE w.id = ${entryId}
      UNION
      SELECT p.parent_group_id FROM public.groups p JOIN g ON p.id = g.id
      WHERE p.parent_group_id IS NOT NULL
    ), owners AS (
      SELECT DISTINCT o.person_id FROM public.group_owners o JOIN g ON o.group_id = g.id
      WHERE o.valid_to IS NULL
    )
    SELECT person_id FROM owners
    UNION
    SELECT h.person_id FROM (${clubHolders(clubId, "group.waitlist.manage")}) h
    WHERE NOT EXISTS (SELECT 1 FROM owners)`);
  return rows.map((r) => r.person_id);
}

/**
 * A role's name in the club's language (P1.15 A2): the club's own name, or
 * the catalogue's for a template role. Not personal data.
 */
async function roleName(tx: Tx, clubId: string, roleId: string): Promise<string> {
  const { rows } = await tx.execute<{
    names: Record<string, string> | null;
    template_key: string | null;
    scope: string;
    locale: string;
  }>(sql`
    SELECT r.names, r.template_key, r.scope, c.default_locale AS locale
    FROM public.roles r JOIN public.clubs c ON c.id = r.club_id
    WHERE r.club_id = ${clubId} AND r.id = ${roleId}`);
  const row = rows[0];
  if (!row) return "";
  return roleDisplayName(localeOf(row.locale) ?? "sv", {
    names: row.names,
    templateKey: row.template_key,
    scope: row.scope,
  });
}

async function roleNameOfKey(tx: Tx, clubId: string, templateKey: string): Promise<string> {
  const { rows } = await tx.execute<{ names: Record<string, string> | null; locale: string }>(sql`
    SELECT r.names, c.default_locale AS locale
    FROM public.roles r JOIN public.clubs c ON c.id = r.club_id
    WHERE r.club_id = ${clubId} AND r.scope = 'club' AND r.template_key = ${templateKey}`);
  const row = rows[0];
  return roleDisplayName(localeOf(row?.locale) ?? "sv", {
    names: row?.names ?? null,
    templateKey,
    scope: "club",
  });
}
