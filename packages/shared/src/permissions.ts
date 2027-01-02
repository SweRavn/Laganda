// SPDX-License-Identifier: AGPL-3.0-only
// Permission names (CLAUDE.md rule 2, ADR 0006). Every API endpoint declares
// one of these (or is public / for the logged-in person's own data); the
// authorization module (apps/api/src/modules/authorization) has exactly one
// policy per permission. docs/domain-model.md lists who has each.

export const PERMISSIONS = [
  "club.read",
  "club.settings.update",
  // How far a new club has come in its guide (ADR 0087).
  "club.setup.manage",
  // The club's own colours and logo (P3.32, ADR 0092).
  "club.look.manage",
  "club.roles.manage",
  // Club-defined roles (P1.15 A2): the roles page and who holds what.
  "club.roles.read",
  "club.members.read",
  "club.members.manage",
  "club.members.export",
  "club.members.add",
  "club.members.import",
  "group.read",
  "group.update",
  "club.groups.create",
  "group.owners.manage",
  "group.members.read",
  "group.members.manage",
  // Sections and collections (P3.20, ADR 0069): moving a group with its
  // subtree, a section's or collection's reached members (its leaders) and
  // its read-only money summary.
  "group.move",
  "group.reached_members.read",
  "group.money_summary.read",
  // Groups for one occasion (P3.39 part C, ADR 0101): making one; reading and
  // changing it (the occasion); answering for a team that is asked, and leaving.
  "club.occasions.create",
  "group.occasion.read",
  "group.occasion.manage",
  "group.occasions.answer",
  // Waiting lists (P1.10b): the group's list; the club-wide view.
  "group.waitlist.manage",
  "club.waitlists.read",
  "group.activities.read",
  "group.activities.manage",
  "activity.read",
  "activity.manage",
  "club.activities.read",
  "club.locations.manage",
  "club.locations.create",
  "activity.respond",
  "activity.responses.read",
  "activity.attendance.manage",
  "group.attendance.read",
  "club.events.read",
  "club.events.create",
  "event.read",
  "event.manage",
  "event.register",
  "event.registrations.read",
  "event.registrations.manage",
  "person.profile.read",
  "person.profile.update",
  "club.people.contact.edit",
  "person.protection.set",
  "person.access_log.read",
  "person.guardians.read",
  "person.guardians.manage",
  "person.merge",
  "person.own_login.invite",
  "person.consents.read",
  "person.consents.manage",
  "group.consents.read",
  "club.guardians.manage",
  "ops.backup.read",
  "club.access_state.update",
  "billing.plans.read",
  "billing.subscription.read",
  "billing.subscription.manage",
  "billing.subscription.change",
  "billing.account.manage",
  "billing.invoices.read",
  "billing.plans.manage",
  "billing.subscriptions.list",
  "billing.invoices.list",
  "billing.invoices.manage",
  "club.create",
  "club.creation.decide",
  "club.join_requests.manage",
  "club.invitations.manage",
  "club.handover.respond",
  "club.managers.claim",
  "club.managers.reassign",
  // At least two administrators (P1.15 A3): the two-person rule's
  // confirmation, and an operator extending a club's grace period.
  "club.administrators.confirm_suspension",
  "club.administrators.extend_grace",
  // Club types and their templates (P1.15 B): operators.
  "club_types.read",
  "club_types.manage",
  // History and audit (P1.9, ADR 0042): club managers and registrars only.
  "person.history.read",
  "group.history.read",
  "activity.history.read",
  "event.history.read",
  "club.history.read",
  "club.audit.read",
  "club.profile_views.read",
  "club.profile_views.configure",
  // Chat (P2.1, ADR 0047): channels in groups and the club, direct messages,
  // reading, writing and managing a chat (its members and rules decide).
  "group.channels.create",
  "club.channels.create",
  "club.chats.direct",
  "group.leaders.write",
  "chat.read",
  "chat.join",
  "chat.post",
  "chat.manage",
  // Child safety (P2.1 part B, ADR 0047 rule 7): reports, safeguarding cases
  // (reading under the two-person rule), hiding reported messages, muting.
  "club.safeguarding.handle",
  // The file archive (P2.2, ADR 0049): reading follows the audiences;
  // managing the club's or a group's folders and files.
  "club.documents.read",
  "club.documents.manage",
  "group.documents.read",
  "group.documents.manage",
  "folder.read",
  "folder.manage",
  "document.read",
  "document.manage",
  // Announcements (P2.3, ADR 0053): sending to the club or a group; reading
  // follows the audiences.
  "club.announcements.send",
  "group.announcements.send",
  "group.announcements.read",
  "announcement.read",
  "announcement.manage",
  // Governing documents (P2.4, ADR 0049 decision 1B): drafting series,
  // documents and templates; recording a document as adopted (MFA).
  "club.governing_documents.manage",
  "club.governing_documents.adopt",
  // Car pooling (P2.5, ADR 0048): deleting old car-pool data, the starting place.
  "club.carpools.manage",
  // Expense claims (P2.5 part B): attesting a group's claims, any claim of
  // the club (and the CSV export); the queue for either.
  "group.expenses.attest",
  "club.expenses.attest",
  "club.expenses.read",
  // P3.9: paying approved claims in batches (full account numbers; MFA).
  "club.expenses.pay",
  "club.payout_batches.read",
  // Volunteer duties (P2.6, ADR 0050): a group's shifts and quotas, every
  // group's and the club's own shifts, the catalogue of duty types; reading
  // the catalogue and the club's duty settings follows.
  "group.duties.manage",
  "club.duties.manage",
  "club.duty_types.manage",
  "club.duties.read",
  // Plugins (P2.7, ADR 0051): the installation's plugins (operators), a
  // club's plugins and their settings, grant reports (reading; locking,
  // exporting and submitting), background checks (records and requests).
  "ops.plugins.manage",
  "club.plugins.manage",
  "club.grants.read",
  "club.grants.report",
  "club.background_checks.manage",
  // P2.8: ticking off a shown certificate (registrar, safeguarding officer).
  "club.background_checks.verify",
  // The overview of who needs a check: those who follow up or tick off (derived).
  "club.background_checks.read",
  // Programmes and templates (P2.9, ADR 0054): club templates and programmes
  // in every group (club managers); using templates (anyone who plans a
  // group's activities, derived); a programme and a template as resources.
  "club.programmes.manage",
  "club.programmes.use",
  "programme.read",
  "programme.manage",
  "programme_template.use",
  "programme_template.manage",
  // Clothing sizes and jersey numbers (P2.11, ADR 0058): a group's sizes and
  // numbers (its leaders), setting jersey numbers, every member's sizes and
  // the export (Klädansvarig, club managers).
  "group.sizes.read",
  "group.jersey_numbers.manage",
  "club.sizes.read",
  // Profile pictures (P3.3, ADR 0061): taking an offensive picture away in
  // the club (club managers, registrars) or from a group's members (its
  // head coach, team manager and owners).
  "club.people.pictures.remove",
  "group.people.pictures.remove",
  // Dietary choices and allergies (P3.4, ADR 0062): a group's participants'
  // needs and the kitchen list (its leaders; owners derive it).
  "group.dietary.read",
  // Bookkeeping (P3.5, ADR 0063): reading the books and reports (the board,
  // the auditor), keeping them, closing and adopting years and moving
  // money between systems (SIE), signing a request to reopen an adopted year.
  "club.accounting.read",
  "club.accounting.manage",
  "club.accounting.close",
  "club.accounting.sign_reopening",
  // The auditor of the books: counts as the auditor when a reopening must
  // be signed by one (P3.5 decision 16; permissions decide, ADR 0046).
  "club.accounting.audit",
  // Payments (P3.6, ADR 0064): the club's payments (treasurer, club
  // manager), refunds (treasurer, MFA); paying a request (its payer, the
  // person or a guardian who acts for them) and reading a payment.
  "club.payments.read",
  "club.payments.manage",
  "payment.pay",
  "payment.read",
  // Member fees and invoices (P3.7, ADR 0065): who has paid (treasurer,
  // club manager, registrar); plans, runs, payments and credits
  // (treasurer); a group's players paid or not, without amounts (a group
  // permission in no template: a club gives it to its leaders); reading an
  // invoice (its payer, the people on it and their guardians).
  "club.fees.read",
  "club.fees.manage",
  "group.fees.read",
  "invoice.read",
  // Before invoicing (P3.40): the club asks a group's leaders who is still
  // there; answered by those who lead it and read its attendance (derived).
  "group.member_questions.answer",
  // Who pays a child's fees: their guardians who act for them, or the
  // treasurer (P3.7 decision 1).
  "person.fee_payer.manage",
  // Automations and applets (P3.18, ADR 0066): installing, building and
  // offering applets (club managers); reviewing offered applets and
  // blocking harmful ones (operators).
  "club.automations.manage",
  // Automations of one group (P3.10): whoever leads it, for the triggers they
  // have the group's permission for; and the club's managers of automations.
  "group.automations.manage",
  "ops.applets.review",
  // Reports of what clubs share (P3.13, ADR 0078): hiding it, keeping it or
  // showing it again (operators).
  "ops.shared_content.review",
  // Watches (P3.19 part A): reading the club's news from followed sources
  // (the board, communications); choosing sources and forwarding items as
  // announcement drafts; curating the source catalogue (operators).
  "club.watches.read",
  "club.watches.manage",
  "ops.sources.manage",
  // Anti-abuse (S.1 part B): the address ranges that always meet a challenge (operators).
  "ops.anti_abuse.manage",
  // The hosting organisation at the bottom of every web page (operators).
  "ops.hosting.manage",
  // What running the installation costs, and how long the money lasts (D.1).
  "ops.costs.manage",
  // How much pictures and films may take on the server (P3.38).
  "ops.storage.manage",
  // The installation's functions, on or off (P3.46).
  "ops.features.manage",
  // Who may start a club (ADR 0018).
  "ops.club_creation.manage",
  "ops.secrets.manage",
  // Team cash desks (P3.8): keeping a group's desk (team managers) and
  // reading it (head coaches); every desk of the club (treasurer manages;
  // chair, vice chair and auditors read); the families' summary of a desk
  // that shares it (the group's participants and their guardians).
  "group.cash_desk.manage",
  "group.cash_desk.read",
  "club.cash_desks.read",
  "club.cash_desks.manage",
  "cash_desk.summary.read",
  // Match documentation (P3.22, ADR 0072): line-ups and playing time (head
  // and assistant coaches only), the score (team managers too), and the club's sport formats and formations.
  // `activity.match.use` is whoever may use some tool of the match.
  "activity.match.use",
  "group.playing_time.manage",
  // Which forms the team plays: its coaches, and those who decide what the group does.
  "group.match_formats.choose",
  "group.match_score.record",
  "club.match_formats.read",
  "club.match_formats.manage",
  // Activity profiles (P3.23, ADR 0073).
  "club.activity_profiles.read",
  "club.activity_profiles.manage",
  // Badges (P3.23 part C): given by the group's leaders; read by them, the
  // person and the person's guardians.
  "group.badges.award",
  "person.badges.read",
  // Club budgets (P3.10, ADR 0076): the club's budgets and their follow-up,
  // and a group's own lines, which follow its cash desk's permissions.
  "club.budget.read",
  "club.budget.manage",
  "group.budget.read",
  "group.budget.manage",
  // Where the money goes (D.2, ADR 0083): totals per group, for every member.
  "club.money_flow.read",
  // Public club pages (P3.11, ADR 0077): the club's page and what teams may
  // show; a team's page. `public_marks.set` is whoever has one of them; the
  // thing marked decides which.
  "club.public_pages.manage",
  "group.public_page.manage",
  "club.public_marks.set",
  // Its posts (part B): published by those with `publish`; `write` follows
  // from keeping the score or being in a team that lets its members write.
  // One post: read by its writer and those who publish, approved by the
  // latter, taken away by either (and a young writer's guardian).
  "club.public_posts.publish",
  "group.public_posts.publish",
  "group.public_posts.write",
  "public_post.read",
  // The same post as its readers see it (P3.29).
  "post.read",
  "public_post.write",
  "public_post.approve",
  "public_post.withdraw",
  // Facility booking (P3.15, ADR 0079): which places are booked and how;
  // deciding requests and blocking times; reading every request; asking for
  // oneself (adult members, where a place allows it); one request.
  "club.facilities.manage",
  "club.bookings.decide",
  "club.bookings.read",
  "club.bookings.rent",
  "booking_request.read",
  "booking_request.decide",
  "booking_request.cancel",
  // Sponsors (P3.12): the register with agreements and amounts, and changing
  // it. Issuing their invoices is club.fees.manage.
  "club.sponsors.read",
  "club.sponsors.manage",
  // The training library (P3.13, ADR 0078): read and written by those who
  // plan some group's activities (derived); changing and archiving
  // everybody's items is the club managers'.
  "club.training_library.read",
  "club.training_library.contribute",
  "club.training_library.manage",
  // Sharing outside the club (part C): club managers and head coaches.
  "club.training_library.share",
  // Starting a forum on any subject (P3.42 part C1), and seeing what the club is
  // invited to: club managers and every leader.
  "club.forums.start",
  // Plans from it on an activity or a series: read and chosen by whoever
  // manages one of its groups' activities.
  "activity.training_plans.manage",
  // Questions about personal data (P3.31, ADR 0091): the data protection
  // contact's list, and the club managers' when nobody is appointed; a case
  // for whoever handles it, and for whoever asked.
  "club.privacy.cases.manage",
  "club.privacy.cases.ask",
  "privacy_case.handle",
  "privacy_case.follow",
  // Assessments before a sensitive function is turned on (P3.31 part B):
  // reading and writing for whoever advises, decides or turns it on.
  "club.privacy.assessments.write",
  "club.privacy.assessments.advise",
  "club.privacy.assessments.decide",
  // Film for the team's own learning (P4.1, ADR 0090): the club's switch and
  // the group's (its leaders); a training's or match's films for those who took
  // part and the leaders; making one by the group's setting; looking at one
  // again, keeping it and asking the other club (leaders); and requests to take
  // a film away, for the club managers and whoever handles safeguarding.
  "club.film.configure",
  "club.film_requests.handle",
  "group.film.configure",
  "group.film.make",
  "activity.films.read",
  "activity.film_agreement.ask",
  "film.send",
  "film.watch",
  "film.take_down",
  "film.keep",
  // The operator console (P3.26, ADR 0084): each for operators with one
  // capability (ops/console.ts, OPERATOR_PERMISSIONS); the first page for all.
  "ops.overview.read",
  "ops.clubs.read",
  "ops.clubs.manage",
  "ops.sessions.end",
  "ops.jobs.read",
  "ops.jobs.manage",
  "ops.database.read",
  "ops.operators.read",
  "ops.operators.manage",
  "ops.messages.read",
  "ops.messages.send",
  // Who may switch the app to the test server (S.4, ADR 0086).
  "ops.test_users.manage",
  // Support (P3.26 part D): writing to the support, and giving it access for
  // some hours (derived, with a second factor); reading and handling the
  // cases (operators with `support`). An operator confirms the suspension of
  // an administrator in a club with two or fewer (operators with `clubs`).
  "club.support.manage",
  "club.support.access",
  "ops.support.read",
  "ops.support.handle",
  "ops.suspensions.confirm",
  // A person's own workouts (P3.25, ADR 0082): the person, and a child's
  // parents and legal guardians. No role holds these.
  "workout.read",
  "workout.manage",
  // Their programmes, and the pictures and films in them (P3.38, ADR 0100).
  "training_programme.read",
  "training_programme.manage",
  "training_media.manage",
  // Sharing them with a team's leaders (P3.25 part D): the choice and the
  // comments are the person's; reading, and tips, are for whoever leads that
  // very team (no role of the club, no section above, no owner); the switch is
  // the club's.
  "workout.share",
  "workout.comment",
  "group.shared_workouts.read",
  "group.training_tips.send",
  "shared_workout.read",
  "shared_workout.comment",
  "club.workout_sharing.configure",
  // Friends (P3.25 part E): a friend's workout is read by the friend and the
  // guardians of one under 18, and written about by the friend alone; those in
  // the same team are whom one may ask. No role holds these.
  "friend_workout.read",
  "friend_workout.write",
  "group.training_friends.ask",
  // What a friend gave (P3.38 part C): opened by the two and the guardians of
  // one under 18; answered by whoever got it, and reported by them and their
  // guardians; changed and taken back by whoever gave it.
  "friend_programme.read",
  "friend_programme.answer",
  "friend_programme.report",
  "friend_programme.change",
  // Programmes that a leader gives (P3.38 part B): to the team they lead; to
  // one person, for those the club has let do it by their role in that very
  // group. What was given is opened by whom it is for, and changed by its writer.
  "group.given_programmes.read",
  "group.given_programmes.give",
  "group.person_programmes.write",
  "given_programme.read",
  "given_programme.change",
  "given_programme.take_back",
  // A plan for one person's development (P3.41 part A, ADR 0103): held in the
  // very group (no role of the club, no section above, no owner). The rest
  // follows from the plan: the person, the guardians of somebody under 18, and
  // the leaders of the teams it is with. The switch is the club's.
  "group.development_plans.lead",
  "development_plan.read",
  "development_plan.consent",
  "development_plan.decide",
  "development_plan.teams",
  "development_plan.propose",
  "development_plan.write",
  "development_plan.converse",
  "development_plan.draft",
  "development_plan.end",
  "development_plan.download",
  "club.development_plans.configure",
  // The forum (P3.42 part B, ADR 0104): from 18, where it is open for one's
  // club; one's own posts are changed and deleted whatever stops one from
  // writing. Moderating and news are the operators'.
  "forum.read",
  "forum.write",
  "forum.own_posts",
  // Forums on other subjects (part C1): seeing the name and the description of
  // one, joining it, and looking after one's own.
  "forum.see",
  "forum.join",
  "forum.moderate",
  // The chat for its members (part C2): a place in it, reading and writing.
  "forum.chat.join",
  "forum.chat.read",
  "forum.chat.write",
  "ops.forum.read",
  "ops.forum.manage",
  // Updates of the server (P3.26 part E): seeing them, and asking for one.
  "ops.maintenance.read",
  "ops.maintenance.run",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const isPermission = (value: string): value is Permission =>
  (PERMISSIONS as readonly string[]).includes(value);

/**
 * The caller's authorization version (P1.15 A2): it changes whenever what
 * they may do changes (a role, its permissions, a membership). Apps compare
 * it with the version they cached with and refresh their permissions.
 */
export const AUTHZ_VERSION_HEADER = "x-authz-version";

/** A guardian acting for a ward sends the ward's person ID in this header (ADR 0006). */
export const ON_BEHALF_OF_HEADER = "x-on-behalf-of";
