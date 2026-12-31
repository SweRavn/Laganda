// SPDX-License-Identifier: AGPL-3.0-only
// What one can do in the web app, for the search in the top bar: where each
// function is and what it needs. The texts are `functionSearch.items.<key>`
// in the catalogues: the title says what one does, `words` what else people
// call it. The list stays on the server; a person is sent only what they may
// do (functions.ts).
//
// A new page: add it here with its texts in sv, en and nb, or to
// NOT_FUNCTIONS with the reason (function-catalogue.test.ts fails otherwise).

import {
  type EntitlementFeature,
  MATCH_DOCUMENTATION_TOOLS,
  type Permission,
  type ShownFunctionKey,
} from "@laganda/shared";

import { ADMINISTRATION_PERMISSIONS } from "../components/administration.ts";

export interface FunctionEntry {
  /** [groupId]: in a group, asked for when there are several; else [clubId]: in the club; else the person's own. */
  href: string;
  /** Any one of them is enough: the club's, or the group's for a function in a group. */
  any?: readonly Permission[] | ReadonlySet<string>;
  /** What the installation or the club's plan must have; "billing": BILLING_ENABLED. */
  feature?: EntitlementFeature | "billing";
  /** A tool of the group's activity profile, or any of several. */
  tool?: string | readonly string[];
  /** A function that the group shows, or any of several (ADR 0093). */
  shows?: ShownFunctionKey | readonly ShownFunctionKey[];
  /**
   * Only groups with places, below others in the tree, that reach others, collections,
   * temporary groups, all but those, or groups with activities.
   */
  kinds?: "teams" | "tree" | "reach" | "collection" | "occasion" | "lasting" | "activities";
  operator?: true;
  /** What the server must have switched on for the person (`GET /me`, `GET /me/forums`, `GET /forums`). */
  mine?:
    "myTraining" | "trainingFriends" | "developmentPlans" | "forum" | "forums" | "startsForums";
}

export const FUNCTIONS = {
  // The person: also without a club.
  home: { href: "/" },
  myAccount: { href: "/me/profile" },
  myProfile: { href: "/me/profile" },
  myName: { href: "/me/profile" },
  myPicture: { href: "/me/profile" },
  myEmail: { href: "/me/profile" },
  myLanguage: { href: "/me/preferences" },
  myInbox: { href: "/me/notifications" },
  myNotificationSettings: { href: "/me/notifications/settings" },
  myCalendar: { href: "/me/calendar" },
  myPrivacy: { href: "/me/privacy" },
  myPrivacyQuestions: { href: "/me/privacy/questions" },
  myExport: { href: "/me/privacy#exports-title" },
  myDeletion: { href: "/me/privacy/delete" },
  myProtection: { href: "/me/privacy#protected-identity" },
  mySessions: { href: "/me/sessions" },
  mySecondFactor: { href: "/me/second-factor" },
  myPassword: { href: "/me/sessions#password" },
  myRoles: { href: "/me/roles" },
  myFamily: { href: "/me/family" },
  myAdult: { href: "/me/family/adult" },
  myChats: { href: "/me/chats" },
  myAnnouncements: { href: "/me/announcements" },
  myTasks: { href: "/me/tasks" },
  myCarpools: { href: "/me/carpools" },
  myExpenses: { href: "/me/expenses" },
  myPayoutAccount: { href: "/me/expenses#payout-account" },
  myDocuments: { href: "/me/documents" },
  myPayments: { href: "/me/payments" },
  myBookings: { href: "/me/bookings" },
  mySizes: { href: "/me/sizes" },
  myDietary: { href: "/me/dietary" },
  myTraining: { href: "/me/training", mine: "myTraining" },
  myTrainingGivenMedia: { href: "/me/training/given-media", mine: "myTraining" },
  myTrainingSharing: { href: "/me/training/sharing", mine: "myTraining" },
  myTrainingFriends: { href: "/me/training/friends", mine: "trainingFriends" },
  myTrainingFriendWorkouts: { href: "/me/training/friends/workouts", mine: "trainingFriends" },
  myTrainingFriendAsk: { href: "/me/training/friends/ask", mine: "trainingFriends" },
  myTrainingFriendCode: { href: "/me/training/friends/code", mine: "trainingFriends" },
  myBackgroundChecks: { href: "/me/background-checks" },
  myWaitlists: { href: "/me/waitlists" },
  myLeave: { href: "/me/privacy" },
  about: { href: "/about" },
  help: { href: "/help" },
  helpSupport: { href: "/support" },
  forum: { href: "/forum", mine: "forum" },
  forumMine: { href: "/forum/mine", mine: "forum" },
  forums: { href: "/forums", mine: "forums" },
  startForum: { href: "/forums/new", mine: "startsForums" },
  findClub: { href: "/clubs/find" },
  joinCode: { href: "/join" },
  createClub: { href: "/clubs/new" },
  // In the club: everyone.
  clubHome: { href: "/clubs/[clubId]", any: ["club.read"] },
  nearbyClubs: { href: "/clubs/[clubId]/nearby", any: ["club.read"] },
  clubGroups: { href: "/clubs/[clubId]/groups", any: ["club.read"] },
  clubEvents: { href: "/clubs/[clubId]/events", any: ["club.events.read"] },
  clubDocuments: {
    href: "/clubs/[clubId]/documents",
    any: ["club.documents.read"],
    feature: "documents",
  },
  clubGoverning: {
    href: "/clubs/[clubId]/governing",
    any: ["club.documents.read"],
    feature: "documents",
  },
  clubFacilities: {
    href: "/clubs/[clubId]/facilities",
    any: ["club.bookings.rent"],
    feature: "facility_booking",
  },
  clubPrivacy: { href: "/clubs/[clubId]/privacy", any: ["club.read"] },
  clubCalendar: { href: "/clubs/[clubId]/calendar", any: ["club.activities.read"] },
  clubMatchCalendars: {
    href: "/clubs/[clubId]/match-calendars",
    any: ["club.activities.read"],
  },
  clubProgrammes: {
    href: "/clubs/[clubId]/programmes",
    any: ["club.activities.read", "club.programmes.use"],
  },
  // Leaders.
  clubTraining: { href: "/clubs/[clubId]/training", any: ["club.training_library.read"] },
  clubTrainingNew: {
    href: "/clubs/[clubId]/training/new",
    any: ["club.training_library.contribute"],
  },
  clubTrainingShared: {
    href: "/clubs/[clubId]/training/shared",
    any: ["club.training_library.read"],
  },
  clubEventNew: { href: "/clubs/[clubId]/events/new", any: ["club.events.create"] },
  clubAnnouncements: { href: "/clubs/[clubId]/announcements", any: ["club.announcements.send"] },
  clubAnnouncementNew: {
    href: "/clubs/[clubId]/announcements/new",
    any: ["club.announcements.send"],
  },
  clubChannelNew: {
    href: "/clubs/[clubId]/chats/new",
    any: ["club.channels.create"],
    feature: "chat",
  },
  clubGroupNew: { href: "/clubs/[clubId]/groups/new", any: ["club.groups.create"] },
  clubOccasionNew: {
    href: "/clubs/[clubId]/groups/new-occasion",
    any: ["club.occasions.create"],
  },
  clubMatchFormats: { href: "/clubs/[clubId]/match-formats", any: ["club.match_formats.read"] },
  // Members.
  clubMembers: { href: "/clubs/[clubId]/members", any: ["club.members.read"] },
  clubMemberNew: { href: "/clubs/[clubId]/members/new", any: ["club.members.add"] },
  clubMemberImport: { href: "/clubs/[clubId]/members/import", any: ["club.members.import"] },
  clubMemberExport: { href: "/clubs/[clubId]/members/exports", any: ["club.members.export"] },
  clubInvitations: { href: "/clubs/[clubId]/invitations", any: ["club.invitations.manage"] },
  clubJoinRequests: { href: "/clubs/[clubId]/join-requests", any: ["club.join_requests.manage"] },
  clubWaitlists: { href: "/clubs/[clubId]/waitlists", any: ["club.waitlists.read"] },
  clubDuplicates: { href: "/clubs/[clubId]/duplicates", any: ["club.guardians.manage"] },
  clubSizes: { href: "/clubs/[clubId]/sizes", any: ["club.sizes.read"] },
  // Roles.
  clubRoleMatrix: { href: "/clubs/[clubId]/roles/matrix", any: ["club.roles.read"] },
  clubRoles: { href: "/clubs/[clubId]/roles", any: ["club.roles.read"] },
  clubRoleHolders: { href: "/clubs/[clubId]/roles/holders", any: ["club.roles.read"] },
  support: { href: "/clubs/[clubId]/support", any: ["club.support.manage"] },
  administrators: { href: "/clubs/[clubId]/administrators", any: ["club.roles.read"] },
  clubManagers: { href: "/clubs/[clubId]/managers", any: ["club.roles.manage"] },
  // The club and its tools.
  administration: { href: "/clubs/[clubId]/administration", any: ADMINISTRATION_PERMISSIONS },
  clubSetup: { href: "/clubs/[clubId]/setup", any: ["club.setup.manage"] },
  clubSettings: { href: "/clubs/[clubId]/settings", any: ["club.settings.update"] },
  clubLook: { href: "/clubs/[clubId]/look", any: ["club.look.manage"] },
  clubSponsors: {
    href: "/clubs/[clubId]/sponsors",
    any: ["club.sponsors.read"],
    feature: "sponsors",
  },
  clubSponsorInvoicing: {
    href: "/clubs/[clubId]/sponsors/invoicing",
    any: ["club.sponsors.read"],
    feature: "sponsors",
  },
  // Film for the team's own learning (P4.1). The permissions follow from these.
  clubFilm: {
    href: "/clubs/[clubId]/film",
    any: ["club.settings.update"],
    feature: "streaming",
  },
  clubFilmRequests: {
    href: "/clubs/[clubId]/film/requests",
    any: ["club.settings.update", "club.safeguarding.handle"],
    feature: "streaming",
  },
  // Sharing workouts with a team's leaders (P3.25 part D).
  clubWorkoutSharing: {
    href: "/clubs/[clubId]/workout-sharing",
    any: ["club.workout_sharing.configure", "club.settings.update"],
    mine: "myTraining",
  },
  clubWorkoutComments: {
    href: "/clubs/[clubId]/safeguarding/workout-comments",
    any: ["club.safeguarding.handle"],
    mine: "myTraining",
  },
  clubFriendComments: {
    href: "/clubs/[clubId]/safeguarding/friend-comments",
    any: ["club.safeguarding.handle"],
    mine: "trainingFriends",
  },
  groupSharedWorkouts: {
    href: "/groups/[groupId]/shared-workouts",
    any: ["group.shared_workouts.read"],
    mine: "myTraining",
  },
  // Programmes a leader gives a group or one person (P3.38 part B).
  groupGivenProgrammes: {
    href: "/groups/[groupId]/given-programmes",
    any: ["group.given_programmes.read", "group.person_programmes.write"],
    mine: "myTraining",
  },
  clubGivenProgrammeReports: {
    href: "/clubs/[clubId]/safeguarding/given-programmes",
    any: ["club.safeguarding.handle"],
    mine: "myTraining",
  },
  groupTrainingTips: {
    href: "/groups/[groupId]/training-tips",
    any: ["group.training_tips.send"],
    mine: "myTraining",
  },
  // Plans for one person's development (P3.41): the club's switch.
  clubDevelopmentPlans: {
    href: "/clubs/[clubId]/development-plans",
    any: ["club.settings.update"],
    mine: "developmentPlans",
  },
  clubFilmSign: {
    href: "/clubs/[clubId]/film/sign",
    any: ["club.settings.update"],
    feature: "streaming",
  },
  groupFilm: {
    href: "/groups/[groupId]/film",
    any: ["group.film.configure"],
    feature: "streaming",
  },
  myFilm: { href: "/me/film", feature: "streaming" },
  clubProfiles: {
    href: "/clubs/[clubId]/activity-profiles",
    any: ["club.activity_profiles.manage"],
  },
  clubProfileNew: {
    href: "/clubs/[clubId]/activity-profiles/edit",
    any: ["club.activity_profiles.manage"],
  },
  clubBadges: { href: "/clubs/[clubId]/badges", any: ["club.activity_profiles.manage"] },
  clubLocations: {
    href: "/clubs/[clubId]/locations",
    any: ["club.locations.manage", "club.locations.create"],
  },
  clubBookingRequests: {
    href: "/clubs/[clubId]/facilities/requests",
    any: ["club.bookings.decide"],
    feature: "facility_booking",
  },
  clubDuties: {
    href: "/clubs/[clubId]/duties",
    any: ["club.duties.read", "club.duty_types.manage"],
  },
  clubPlugins: { href: "/clubs/[clubId]/plugins", any: ["club.plugins.manage"] },
  clubAutomations: {
    href: "/clubs/[clubId]/automations",
    any: ["club.automations.manage"],
    feature: "automations",
  },
  clubAutomationCatalogue: {
    href: "/clubs/[clubId]/automations/catalogue",
    any: ["club.automations.manage"],
    feature: "automations",
  },
  clubApplets: {
    href: "/clubs/[clubId]/automations/applets",
    any: ["club.automations.manage"],
    feature: "automations",
  },
  clubAppletNew: {
    href: "/clubs/[clubId]/automations/applets/new",
    any: ["club.automations.manage"],
    feature: "automations",
  },
  clubWatches: { href: "/clubs/[clubId]/watches", any: ["club.watches.read"] },
  clubWatchSources: { href: "/clubs/[clubId]/watches/sources", any: ["club.watches.manage"] },
  clubBlog: { href: "/clubs/[clubId]/blog", any: ["club.read"] },
  clubPublicSite: {
    href: "/clubs/[clubId]/public-site",
    any: ["club.public_pages.manage"],
    feature: "public_pages",
  },
  clubPublicPosts: {
    href: "/clubs/[clubId]/public-posts",
    any: ["club.public_posts.publish"],
    feature: "public_pages",
  },
  clubPublicPostNew: {
    href: "/clubs/[clubId]/public-posts/new",
    any: ["club.public_posts.publish"],
    feature: "public_pages",
  },
  clubStorage: {
    href: "/clubs/[clubId]/storage",
    any: ["club.documents.manage"],
    feature: "documents",
  },
  // Money.
  clubAccounting: {
    href: "/clubs/[clubId]/accounting",
    any: ["club.accounting.read", "club.accounting.sign_reopening"],
    feature: "accounting",
  },
  clubVouchers: {
    href: "/clubs/[clubId]/accounting/vouchers",
    any: ["club.accounting.read"],
    feature: "accounting",
  },
  clubVoucherNew: {
    href: "/clubs/[clubId]/accounting/vouchers/new",
    any: ["club.accounting.manage"],
    feature: "accounting",
  },
  clubAccountingReports: {
    href: "/clubs/[clubId]/accounting/reports",
    any: ["club.accounting.read"],
    feature: "accounting",
  },
  clubAccounts: {
    href: "/clubs/[clubId]/accounting/accounts",
    any: ["club.accounting.read"],
    feature: "accounting",
  },
  clubAccountingObjects: {
    href: "/clubs/[clubId]/accounting/objects",
    any: ["club.accounting.read"],
    feature: "accounting",
  },
  clubBudget: {
    href: "/clubs/[clubId]/budget",
    any: ["club.budget.read", "club.budget.manage"],
    feature: "finance",
  },
  clubMoney: {
    href: "/clubs/[clubId]/money",
    any: ["club.money_flow.read"],
    feature: "finance",
  },
  clubMoneySettings: {
    href: "/clubs/[clubId]/money/settings",
    any: ["club.budget.read", "club.budget.manage"],
    feature: "finance",
  },
  clubBudgetCompare: {
    href: "/clubs/[clubId]/budget/compare",
    any: ["club.budget.read", "club.budget.manage"],
    feature: "finance",
  },
  clubBudgetCategories: {
    href: "/clubs/[clubId]/budget/categories",
    any: ["club.budget.manage"],
    feature: "finance",
  },
  clubFees: {
    href: "/clubs/[clubId]/fees",
    any: ["club.fees.read", "club.fees.manage"],
    feature: "member_fees",
  },
  clubFeePlans: {
    href: "/clubs/[clubId]/fees/plans",
    any: ["club.fees.manage"],
    feature: "member_fees",
  },
  clubFeeRuns: {
    href: "/clubs/[clubId]/fees/runs",
    any: ["club.fees.manage"],
    feature: "member_fees",
  },
  clubInvoices: {
    href: "/clubs/[clubId]/fees/invoices",
    any: ["club.fees.read", "club.fees.manage"],
    feature: "member_fees",
  },
  clubFeeReminders: {
    href: "/clubs/[clubId]/fees/reminders",
    any: ["club.fees.manage"],
    feature: "member_fees",
  },
  clubFeeCredits: {
    href: "/clubs/[clubId]/fees/credits",
    any: ["club.fees.read", "club.fees.manage"],
    feature: "member_fees",
  },
  clubFeeSettings: {
    href: "/clubs/[clubId]/fees/settings",
    any: ["club.fees.manage"],
    feature: "member_fees",
  },
  clubPayments: {
    href: "/clubs/[clubId]/payments",
    any: ["club.payments.read"],
    feature: "payments",
  },
  clubExpenses: { href: "/clubs/[clubId]/expenses", any: ["club.expenses.read"] },
  clubPayouts: { href: "/clubs/[clubId]/payouts", any: ["club.payout_batches.read"] },
  clubPayoutNew: { href: "/clubs/[clubId]/payouts/new", any: ["club.expenses.pay"] },
  clubCashDesks: {
    href: "/clubs/[clubId]/cash-desks",
    any: ["club.cash_desks.read", "club.cash_desks.manage"],
  },
  clubCashDeskCategories: {
    href: "/clubs/[clubId]/cash-desks/categories",
    any: ["club.cash_desks.manage"],
  },
  clubGrants: { href: "/clubs/[clubId]/grants", any: ["club.grants.read"] },
  clubBilling: {
    href: "/clubs/[clubId]/billing",
    any: ["billing.subscription.read"],
    feature: "billing",
  },
  // Privacy, logs and safety.
  clubDataProtection: {
    href: "/clubs/[clubId]/data-protection",
    any: ["club.privacy.cases.manage", "club.roles.manage", "club.managers.claim"],
  },
  clubDataProtectionAssessments: {
    href: "/clubs/[clubId]/data-protection/assessments",
    any: [
      "club.public_pages.manage",
      "club.privacy.assessments.advise",
      "club.privacy.assessments.decide",
    ],
  },
  clubDataProtectionBreaches: {
    href: "/clubs/[clubId]/data-protection/breaches",
    any: ["club.privacy.cases.manage"],
  },
  clubAudit: { href: "/clubs/[clubId]/audit", any: ["club.audit.read"] },
  clubHistory: { href: "/clubs/[clubId]/history", any: ["club.history.read"] },
  clubProtected: { href: "/clubs/[clubId]/protected", any: ["club.profile_views.read"] },
  clubProfileViews: { href: "/clubs/[clubId]/profile-views", any: ["club.profile_views.read"] },
  clubSafeguarding: { href: "/clubs/[clubId]/safeguarding", any: ["club.safeguarding.handle"] },
  clubBackgroundChecks: {
    href: "/clubs/[clubId]/safeguarding/background-checks",
    any: ["club.background_checks.manage", "club.background_checks.verify"],
  },
  // In a group.
  groupHome: { href: "/groups/[groupId]", any: ["group.read"] },
  groupActivityNew: {
    href: "/groups/[groupId]/activities/new",
    any: ["group.activities.manage"],
    kinds: "activities",
  },
  groupSeriesNew: {
    href: "/groups/[groupId]/series/new",
    any: ["group.activities.manage"],
    kinds: "activities",
  },
  groupAttendance: {
    href: "/groups/[groupId]/attendance",
    any: ["group.attendance.read"],
    kinds: "teams",
  },
  groupMembers: { href: "/groups/[groupId]/manage", any: ["group.members.manage"] },
  groupGuest: {
    href: "/groups/[groupId]/manage?guest=1#add-member",
    any: ["group.members.manage"],
    kinds: "teams",
    shows: "guests",
  },
  groupEdit: { href: "/groups/[groupId]/edit", any: ["group.update"] },
  groupAutomations: {
    href: "/groups/[groupId]/automations",
    any: ["group.automations.manage"],
    feature: "automations",
  },
  groupMove: { href: "/groups/[groupId]/move", any: ["group.move"], kinds: "tree" },
  groupArchive: { href: "/groups/[groupId]/archive", any: ["group.update"] },
  groupOccasion: {
    href: "/groups/[groupId]/occasion",
    any: ["group.occasion.manage"],
    kinds: "occasion",
  },
  groupOccasions: {
    href: "/groups/[groupId]/occasions",
    any: ["group.occasions.answer"],
    kinds: "teams",
  },
  groupProfile: {
    href: "/groups/[groupId]/profile",
    // The coaches choose the forms they play.
    any: ["group.update", "group.playing_time.manage"],
    kinds: "lasting",
  },
  groupParts: {
    href: "/groups/[groupId]/parts",
    any: ["group.members.manage"],
    kinds: "teams",
    shows: "parts",
  },
  groupMemberDetails: {
    href: "/groups/[groupId]/member-details",
    any: ["group.members.manage"],
    kinds: "teams",
  },
  groupWaitlist: {
    href: "/groups/[groupId]/waitlist",
    any: ["group.waitlist.manage"],
    kinds: "teams",
    shows: "waitlist",
  },
  groupAnnouncements: {
    href: "/groups/[groupId]/announcements",
    any: ["group.announcements.send"],
  },
  groupChannelNew: {
    href: "/clubs/[clubId]/chats/new?groupId=[groupId]",
    any: ["group.channels.create"],
    feature: "chat",
  },
  groupDocuments: {
    href: "/groups/[groupId]/documents",
    any: ["group.documents.read"],
    feature: "documents",
  },
  groupBookings: {
    href: "/groups/[groupId]/bookings",
    any: ["group.activities.manage"],
    kinds: "teams",
    feature: "facility_booking",
  },
  groupMatchCalendars: {
    href: "/groups/[groupId]/match-calendars",
    any: ["group.activities.manage"],
    kinds: "teams",
    shows: "matches",
    tool: MATCH_DOCUMENTATION_TOOLS,
  },
  groupMatchMoves: {
    href: "/groups/[groupId]/match-moves",
    any: ["group.activities.manage"],
    kinds: "teams",
    shows: "matches",
    tool: MATCH_DOCUMENTATION_TOOLS,
  },
  groupCarpools: {
    href: "/groups/[groupId]/carpools",
    any: ["group.activities.read"],
    kinds: "teams",
    shows: "carpools",
  },
  groupDuties: {
    href: "/groups/[groupId]/duties",
    any: ["group.duties.manage"],
    kinds: "teams",
    shows: "duties",
  },
  groupProgrammes: {
    href: "/groups/[groupId]/programmes",
    any: ["group.activities.read"],
    kinds: "teams",
    shows: "programmes",
  },
  groupSizes: {
    href: "/groups/[groupId]/sizes",
    any: ["group.sizes.read"],
    kinds: "teams",
    shows: ["sizes", "jersey_numbers"],
  },
  groupDietary: { href: "/groups/[groupId]/dietary", any: ["group.dietary.read"], kinds: "teams" },
  groupConsents: {
    href: "/groups/[groupId]/consents",
    any: ["group.consents.read"],
    kinds: "teams",
    shows: "consents",
  },
  groupFees: {
    href: "/groups/[groupId]/fees",
    any: ["group.fees.read"],
    kinds: "teams",
    feature: "member_fees",
  },
  groupCashDesk: {
    href: "/groups/[groupId]/cash-desk",
    any: ["group.money_summary.read"],
    kinds: "teams",
  },
  groupBudget: { href: "/groups/[groupId]/budget", any: ["group.budget.read"], feature: "finance" },
  groupMoney: {
    href: "/groups/[groupId]/money",
    any: ["group.money_summary.read"],
    kinds: "reach",
  },
  groupReached: {
    href: "/groups/[groupId]/reached",
    any: ["group.reached_members.read"],
    kinds: "reach",
  },
  groupCollection: {
    href: "/groups/[groupId]/collection",
    any: ["group.update"],
    kinds: "collection",
  },
  groupPlayingTime: {
    href: "/groups/[groupId]/playing-time",
    any: ["group.playing_time.manage"],
    tool: "playing_time",
  },
  groupRules: {
    href: "/groups/[groupId]/rules",
    any: ["group.read"],
    kinds: "lasting",
    tool: "rules",
  },
  groupWorks: {
    href: "/groups/[groupId]/works",
    any: ["group.activities.read"],
    kinds: "lasting",
    tool: "repertoire",
  },
  groupBadges: { href: "/groups/[groupId]/badges", any: ["group.badges.award"], tool: "badges" },
  groupBlog: { href: "/groups/[groupId]/blog", any: ["group.read"], kinds: "lasting" },
  groupPublicPage: {
    href: "/groups/[groupId]/public-page",
    any: ["group.public_page.manage"],
    feature: "public_pages",
  },
  groupPublicPosts: {
    href: "/groups/[groupId]/public-posts",
    any: ["group.public_posts.write"],
    feature: "public_pages",
  },
  groupPublicPostNew: {
    href: "/groups/[groupId]/public-posts/new",
    any: ["group.public_posts.write"],
    feature: "public_pages",
  },
  groupHistory: { href: "/groups/[groupId]/history", any: ["group.history.read"] },
  // Operators of the installation: those whose capability opens the page.
  opsOverview: { href: "/ops", operator: true },
  opsClubs: { href: "/ops/clubs", operator: true },
  opsRequests: { href: "/ops/creation-requests", operator: true },
  opsSessions: { href: "/ops/sessions", operator: true },
  opsJobs: { href: "/ops/jobs", operator: true },
  opsUpdates: { href: "/ops/updates", operator: true },
  opsBackups: { href: "/ops/backups", operator: true },
  opsDatabase: { href: "/ops/database", operator: true },
  opsAppletUse: { href: "/ops/applets", operator: true },
  opsOperators: { href: "/ops/operators", operator: true },
  opsLog: { href: "/ops/operators/log", operator: true },
  opsTestUsers: { href: "/ops/test-users", operator: true },
  opsClubTypes: { href: "/ops/club-types", operator: true },
  opsHosting: { href: "/ops/hosting", operator: true },
  opsCosts: { href: "/ops/costs", operator: true },
  opsStorage: { href: "/ops/storage", operator: true },
  opsPlugins: { href: "/ops/plugins", operator: true },
  opsApplets: { href: "/ops/applet-reviews", operator: true },
  opsSharedContent: { href: "/ops/shared-content-reports", operator: true },
  opsSources: { href: "/ops/watch-sources", operator: true },
  opsNetworks: { href: "/ops/suspicious-networks", operator: true },
  opsMessages: { href: "/ops/messages", operator: true },
  opsSupport: { href: "/ops/support", operator: true },
  opsSuspensions: { href: "/ops/suspensions", operator: true },
  opsMessageNew: { href: "/ops/messages/new", operator: true },
  opsForum: { href: "/ops/forum", operator: true },
  opsForumDecisions: { href: "/ops/forum/decisions", operator: true },
  opsForumAnswers: { href: "/ops/forum/answers", operator: true },
  opsForumWrite: { href: "/ops/forum/write", operator: true },
  opsForumSettings: { href: "/ops/forum/settings", operator: true },
  opsForumSubjects: { href: "/ops/forum/subjects", operator: true },
  opsFriendComments: { href: "/ops/training-friends", operator: true, mine: "trainingFriends" },
  opsBilling: { href: "/ops/billing", operator: true, feature: "billing" },
} as const satisfies Record<string, FunctionEntry>;

export type FunctionKey = keyof typeof FUNCTIONS;

/** Pages that are no function of their own, and why. */
export const NOT_FUNCTIONS: Readonly<Record<string, string>> = {
  "/groups/[groupId]/member-questions":
    "only while the club asks something: from the notice and the group's attendance",
  "/groups/[groupId]/match-moves/[askId]": "one request, from the notice and the list",
  "/clubs/[clubId]/setup/[step]": "one step, from the guide",
  "/clubs/[clubId]/accounting/vouchers/[voucherId]": "one voucher",
  "/clubs/[clubId]/accounting/years/[fiscalYearId]": "one financial year",
  "/clubs/[clubId]/announcements/[announcementId]": "one announcement",
  "/clubs/[clubId]/automations/[automationId]": "one automation",
  "/clubs/[clubId]/automations/applets/[appletId]": "one applet",
  "/clubs/[clubId]/automations/catalogue/[appletId]": "one applet",
  "/clubs/[clubId]/budget/versions/[versionId]": "one budget",
  "/clubs/[clubId]/budget/versions/[versionId]/follow-up": "one budget",
  "/clubs/[clubId]/chats/[chatId]": "one chat",
  "/clubs/[clubId]/documents/[documentId]": "one document",
  "/clubs/[clubId]/facilities/[locationId]/settings": "one place, from the places",
  "/clubs/[clubId]/fees/invoices/[invoiceId]": "one invoice",
  "/clubs/[clubId]/fees/runs/[runId]": "one sending of invoices",
  "/clubs/[clubId]/folders/[folderId]": "one folder",
  "/clubs/[clubId]/governing/[documentId]": "one document",
  "/clubs/[clubId]/match-formats/formation": "a formation of one format, from the formats",
  "/clubs/[clubId]/match-formats/rules": "the rules of one format, from the formats",
  "/clubs/[clubId]/payments/[paymentId]": "one payment",
  "/clubs/[clubId]/payouts/[batchId]": "one payout",
  "/clubs/[clubId]/payouts/[batchId]/payments": "one payout",
  "/clubs/[clubId]/programme-templates/[templateId]": "one template",
  "/clubs/[clubId]/programme-templates/[templateId]/apply": "one template",
  "/clubs/[clubId]/programmes/[programmeId]": "one programme",
  "/clubs/[clubId]/programmes/[programmeId]/copy": "one programme",
  "/clubs/[clubId]/roles/[roleId]": "one role",
  "/clubs/[clubId]/sponsors/[sponsorId]": "one sponsor",
  "/clubs/[clubId]/sponsors/[sponsorId]/agreement": "one agreement, from its sponsor",
  "/clubs/[clubId]/safeguarding/[reportId]": "one case",
  "/clubs/[clubId]/data-protection/[caseId]": "one question",
  "/clubs/[clubId]/data-protection/assessments/[function]": "the assessments of one function",
  "/clubs/[clubId]/data-protection/breaches/[breachId]": "one incident",
  "/me/privacy/questions/[clubId]/[caseId]": "one question of one's own",
  "/clubs/[clubId]/training/[itemId]": "one exercise",
  "/clubs/[clubId]/training/[itemId]/edit": "one exercise",
  "/clubs/[clubId]/training/[itemId]/share": "one exercise",
  "/clubs/[clubId]/training/shared/[sharedItemId]": "one exercise that another club shares",
  "/shared-training/[sharedItemId]": "one exercise that a club shares, from a credit",
  "/shared-training/[sharedItemId]/report": "from the exercise that is reported",
  "/clubs/find/[clubId]": "one club, from the search for clubs",
  "/groups/[groupId]/activities": "a group's tab: its pages are listed",
  "/groups/[groupId]/members": "a group's tab: its pages are listed",
  "/groups/[groupId]/match": "a group's tab: its pages are listed",
  "/groups/[groupId]/settings": "a group's tab: its pages are listed",
  "/groups/[groupId]/automations/[automationId]": "one automation",
  "/groups/[groupId]/automations/new/[appletId]": "one applet",
  "/groups/[groupId]/cash-desk/contributions/[contributionId]": "one contribution",
  "/groups/[groupId]/cash-desk/contributions/new": "from the cash desk, which must exist",
  "/groups/[groupId]/works/[workId]": "one work",
  "/me/family/[personId]": "one child, from the family",
  "/me/family/[personId]/chats": "one child, from the family",
  "/me/family/[personId]/erase": "one child, from the family",
  "/me/training/[workoutId]": "one workout",
  "/me/training/friends/workouts/[workoutId]": "one workout of a friend",
  "/me/training/[workoutId]/sharing/[groupId]": "one workout and one team",
  "/me/training/sharing/[groupId]": "one team, from what one shares",
  "/me/training/tips/[tipId]": "one tip",
  "/me/development": "only when there is something to show: from one's profile and the notices",
  "/me/development/new": "from one's development, for a team that uses plans",
  "/groups/[groupId]/development-plans":
    "only where the club uses plans, which the search does not know: from the group's page",
  "/groups/[groupId]/shared-workouts/[workoutId]": "one workout",
  "/groups/[groupId]/training-tips/new": "from the tips",
  "/me/training/given/[givenProgrammeId]": "one programme, from the notice and one's training",
  "/groups/[groupId]/given-programmes/new": "from the group's programmes",
  "/groups/[groupId]/given-programmes/[givenProgrammeId]": "one programme",
  "/groups/[groupId]/given-programmes/[givenProgrammeId]/edit": "one programme",
  "/clubs/[clubId]/safeguarding/given-programmes/[reportId]": "one report",
  "/me/training/exercises": "from one's training",
  "/me/training/exercises/[exerciseId]": "one exercise over time",
  "/me/training/new": "from one's training, once it is kept",
  "/me/training/programmes": "from one's training, once it is kept",
  "/me/training/programmes/new": "from one's programmes",
  "/me/training/programmes/[programmeId]": "one programme",
  "/me/training/programmes/[programmeId]/edit": "one programme",
  "/me/fees": "only leads on to /me/payments",
  "/me/fees/[clubId]/[invoiceId]": "one invoice",
  "/me/messages/[clubId]/[messageId]": "one message",
  "/me/payments/[clubId]/[requestId]": "one payment",
  "/me": "the earlier address of /me/profile",
  "/me/protection": "the earlier address of a part of the privacy page",
  "/me/privacy/leave": "one club, from the privacy page",
  "/ops/applet-reviews/[appletId]": "one applet",
  "/ops/billing/clubs/[clubId]": "one club",
  "/ops/clubs/[clubId]": "one club",
  "/ops/club-types/[clubTypeId]": "one club type",
  "/ops/shared-content-reports/[reportId]": "one report",
  "/ops/messages/[messageId]": "one message",
  "/ops/support/[caseId]": "one case",
  "/ops/support/[caseId]/[view]": "what a club lets the support read, from its case",
  "/clubs/[clubId]/support/[caseId]": "one case",
  "/forum/[threadId]": "one thread of the forum",
  "/forum/new": "a new question or wish, from the forum",
  "/forum/mine/[postId]": "one's own post in the forum, to change it",
  "/forums/[forumId]": "one forum, from the list of them",
  "/forums/[forumId]/chat": "the chat of one forum, from it",
  "/forums/[forumId]/new": "to write in one forum, from it",
  "/forums/[forumId]/moderate": "what waits in a forum one moderates, from it",
  "/forums/[forumId]/moderate/decisions": "a part of looking after one forum",
  "/forums/[forumId]/moderate/invitations": "a part of looking after one forum",
  "/forums/[forumId]/moderate/members": "a part of looking after one forum",
  "/forums/[forumId]/moderate/settings": "a part of looking after one forum",
  "/clubs/[clubId]/support/new": "a new case, from the support's page and the help",
  "/me/platform-messages/[messageId]": "one message",
};
