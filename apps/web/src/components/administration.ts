// SPDX-License-Identifier: AGPL-3.0-only
// The club's administration page (P2.7c, P3.33 part F): which links it has, and
// for whom. What is a tab of another link's page is named below that link.
import type { MessageKey } from "@laganda/i18n";
import type { EntitlementFeature, Permission } from "@laganda/shared";

/** Who sees assessments: "write" follows from these, so no role lists it (ADR 0091). */
export const ASSESSMENT_PERMISSIONS = [
  "club.public_pages.manage",
  "club.privacy.assessments.advise",
  "club.privacy.assessments.decide",
] as const;

/** They make the "Administration" tab show: any one of them gives at least one link on the page. */
export const ADMINISTRATION_PERMISSIONS: ReadonlySet<string> = new Set([
  "club.members.read",
  "club.join_requests.manage",
  "club.invitations.manage",
  "club.waitlists.read",
  "club.guardians.manage",
  "club.members.import",
  "club.roles.read",
  "club.roles.manage",
  "club.managers.claim",
  "club.settings.update",
  "club.setup.manage",
  "club.support.manage",
  "club.activity_profiles.manage",
  "club.match_formats.manage",
  "club.activities.read",
  "club.locations.manage",
  "club.locations.create",
  "club.facilities.manage",
  "club.bookings.decide",
  "club.duties.read",
  "club.duty_types.manage",
  "club.plugins.manage",
  "club.grants.read",
  "club.accounting.read",
  "club.accounting.sign_reopening",
  "club.payments.read",
  "club.fees.read",
  "club.fees.manage",
  "club.payout_batches.read",
  "club.cash_desks.read",
  "club.cash_desks.manage",
  "club.budget.read",
  "club.budget.manage",
  "club.sponsors.read",
  "club.automations.manage",
  "club.watches.read",
  "billing.subscription.read",
  "club.documents.manage",
  "club.audit.read",
  "club.history.read",
  "club.profile_views.read",
  "club.safeguarding.handle",
  "club.privacy.cases.manage",
  "club.privacy.assessments.advise",
  "club.privacy.assessments.decide",
  "club.background_checks.manage",
  "club.background_checks.verify",
  "club.look.manage",
  "club.public_pages.manage",
  "club.public_posts.publish",
]);

export interface AdministrationLink {
  key: string;
  /** Below /clubs/<id>. */
  path: string;
  label: MessageKey;
  /** Any one of them shows the link. */
  show: readonly Permission[];
  /** A tab of that link's page: named below it, and a row only for who may not open that page. */
  under?: string;
  /** What the installation or the club's plan must have; "billing": BILLING_ENABLED; "myTraining", "trainingFriends", "developmentPlans": switched on for the installation. */
  feature?: EntitlementFeature | "billing" | "myTraining" | "trainingFriends" | "developmentPlans";
}
export interface AdministrationSection {
  key: string;
  title: MessageKey;
  links: readonly AdministrationLink[];
}

export const ADMINISTRATION: readonly AdministrationSection[] = [
  {
    key: "members",
    title: "administration.members",
    links: [
      {
        key: "register",
        path: "/members",
        label: "administration.register",
        show: ["club.members.read"],
      },
      {
        key: "join-requests",
        under: "register",
        path: "/join-requests",
        label: "administration.joinRequests",
        show: ["club.join_requests.manage"],
      },
      {
        key: "invitations",
        under: "register",
        path: "/invitations",
        label: "administration.invitations",
        show: ["club.invitations.manage"],
      },
      // Lists the queues; each is handled on its group's page.
      {
        key: "waitlists",
        under: "register",
        path: "/waitlists",
        label: "administration.waitlists",
        show: ["club.waitlists.read"],
      },
      {
        key: "duplicates",
        under: "register",
        path: "/duplicates",
        label: "administration.duplicates",
        show: ["club.guardians.manage"],
      },
      {
        key: "import",
        path: "/members/import",
        label: "administration.import",
        show: ["club.members.import"],
      },
      {
        key: "matrix",
        under: "roles",
        path: "/roles/matrix",
        label: "administration.matrix",
        show: ["club.roles.read"],
      },
      {
        key: "roles",
        path: "/roles",
        label: "administration.roleList",
        show: ["club.roles.read"],
      },
      {
        key: "who-can",
        under: "roles",
        path: "/roles/holders",
        label: "administration.whoCan",
        show: ["club.roles.read"],
      },
      {
        key: "administrators",
        under: "roles",
        path: "/administrators",
        label: "administration.administrators",
        show: ["club.roles.read"],
      },
    ],
  },
  {
    key: "club",
    title: "administration.club",
    links: [
      {
        key: "activity",
        path: "/activity-profiles",
        label: "administration.activity",
        show: ["club.activity_profiles.manage"],
      },
      {
        key: "settings",
        path: "/settings",
        label: "administration.settings",
        show: ["club.settings.update"],
      },
      {
        key: "look",
        path: "/look",
        label: "clubLook.title",
        show: ["club.look.manage"],
      },
      {
        key: "setup",
        path: "/setup",
        label: "administration.setup",
        show: ["club.setup.manage"],
      },
      {
        key: "support",
        path: "/support",
        label: "administration.support",
        show: ["club.support.manage"],
      },
      {
        key: "public-site",
        path: "/public-site",
        label: "administration.publicSite",
        show: ["club.public_pages.manage"],
        feature: "public_pages",
      },
      {
        key: "public-posts",
        under: "public-site",
        path: "/public-posts",
        label: "administration.publicPosts",
        show: ["club.public_posts.publish"],
        feature: "public_pages",
      },
    ],
  },
  {
    key: "activities",
    title: "administration.activities",
    links: [
      {
        key: "locations",
        path: "/locations",
        label: "administration.locations",
        show: ["club.locations.manage", "club.locations.create"],
      },
      {
        key: "facilities",
        path: "/facilities",
        label: "administration.facilities",
        show: ["club.facilities.manage", "club.bookings.decide"],
        feature: "facility_booking",
      },
      {
        key: "duties",
        path: "/duties",
        label: "administration.duties",
        show: ["club.duties.read", "club.duty_types.manage"],
      },
      {
        key: "match-formats",
        path: "/match-formats",
        label: "administration.matchFormats",
        show: ["club.match_formats.manage"],
      },
    ],
  },
  {
    key: "money",
    title: "administration.money",
    links: [
      {
        key: "accounting",
        path: "/accounting",
        label: "administration.accounting",
        show: ["club.accounting.read", "club.accounting.sign_reopening"],
      },
      {
        key: "budget",
        path: "/budget",
        label: "administration.budget",
        show: ["club.budget.read", "club.budget.manage"],
        feature: "finance",
      },
      {
        key: "money",
        path: "/money",
        label: "moneyFlow.title",
        show: ["club.budget.read", "club.budget.manage"],
        feature: "finance",
      },
      {
        key: "fees",
        path: "/fees",
        label: "administration.fees",
        show: ["club.fees.read", "club.fees.manage"],
      },
      {
        key: "payments",
        path: "/payments",
        label: "administration.payments",
        show: ["club.payments.read"],
      },
      {
        key: "payouts",
        path: "/payouts",
        label: "payouts.title",
        show: ["club.payout_batches.read"],
      },
      {
        key: "cash-desks",
        path: "/cash-desks",
        label: "administration.cashDesks",
        show: ["club.cash_desks.read", "club.cash_desks.manage"],
      },
      {
        key: "grants",
        path: "/grants",
        label: "administration.grants",
        show: ["club.grants.read"],
      },
      {
        key: "sponsors",
        path: "/sponsors",
        label: "sponsors.title",
        show: ["club.sponsors.read"],
        feature: "sponsors",
      },
      {
        key: "billing",
        path: "/billing",
        label: "administration.billing",
        show: ["billing.subscription.read"],
        feature: "billing",
      },
    ],
  },
  {
    key: "tools",
    title: "administration.tools",
    links: [
      {
        key: "plugins",
        path: "/plugins",
        label: "administration.plugins",
        show: ["club.plugins.manage"],
      },
      {
        key: "automations",
        path: "/automations",
        label: "administration.automations",
        show: ["club.automations.manage"],
      },
      {
        key: "watches",
        path: "/watches",
        label: "administration.watches",
        show: ["club.watches.read"],
      },
      {
        key: "match-calendars",
        path: "/match-calendars",
        label: "administration.matchCalendars",
        show: ["club.activities.read"],
      },
      {
        key: "storage",
        path: "/storage",
        label: "administration.storage",
        show: ["club.documents.manage"],
      },
    ],
  },
  {
    key: "privacy",
    title: "administration.privacy",
    links: [
      {
        key: "privacy",
        path: "/privacy",
        label: "administration.privacyPage",
        show: ["club.read"],
      },
      {
        key: "audit",
        path: "/audit",
        label: "administration.audit",
        show: ["club.audit.read"],
      },
      {
        key: "history",
        path: "/history?scope=club",
        label: "administration.history",
        show: ["club.history.read"],
      },
      {
        key: "protected",
        path: "/protected",
        label: "administration.protected",
        show: ["club.profile_views.read"],
      },
      {
        key: "profile-views",
        path: "/profile-views",
        label: "administration.profileViews",
        show: ["club.profile_views.read"],
      },
      // Questions about personal data (P3.31): the managers choose who
      // answers them, and answer them when nobody is chosen.
      {
        key: "data-protection",
        path: "/data-protection",
        label: "dataProtection.title",
        show: ["club.privacy.cases.manage", "club.roles.manage", "club.managers.claim"],
      },
      {
        key: "data-protection-assessments",
        path: "/data-protection/assessments",
        label: "dataProtection.links.assessments",
        // Whoever runs the website comes from its page.
        show: ["club.privacy.assessments.advise", "club.privacy.assessments.decide"],
      },
      {
        key: "data-protection-breaches",
        path: "/data-protection/breaches",
        label: "dataProtection.links.breaches",
        show: ["club.privacy.cases.manage"],
      },
      {
        key: "safeguarding",
        path: "/safeguarding",
        label: "administration.safeguarding",
        show: ["club.safeguarding.handle"],
      },
      {
        key: "background-checks",
        under: "safeguarding",
        path: "/safeguarding/background-checks",
        label: "backgroundChecks.title",
        show: ["club.background_checks.manage", "club.background_checks.verify"],
      },
      // Comments on shared workouts (P3.25 part D).
      {
        key: "workout-comments",
        under: "safeguarding",
        path: "/safeguarding/workout-comments",
        label: "workoutSharing.cases.short",
        show: ["club.safeguarding.handle"],
        feature: "myTraining",
      },
      // Comments between friends under 18 (P3.25 part E).
      {
        key: "friend-comments",
        under: "safeguarding",
        path: "/safeguarding/friend-comments",
        label: "trainingFriends.cases.short",
        show: ["club.safeguarding.handle"],
        feature: "trainingFriends",
      },
      // Programmes between friends under 18 (P3.38 part C).
      {
        key: "friend-programmes",
        under: "safeguarding",
        path: "/safeguarding/friend-programmes",
        label: "friendProgrammes.cases.short",
        show: ["club.safeguarding.handle"],
        feature: "trainingFriends",
      },
      // Programmes a leader gave (P3.38 part B).
      {
        key: "given-programmes",
        under: "safeguarding",
        path: "/safeguarding/given-programmes",
        label: "givenProgrammes.cases.short",
        show: ["club.safeguarding.handle"],
        feature: "myTraining",
      },
      {
        key: "workout-sharing",
        path: "/workout-sharing",
        label: "workoutSharing.club.short",
        show: ["club.settings.update"],
        feature: "myTraining",
      },
      // Plans for one person's development (P3.41).
      {
        key: "development-plans",
        path: "/development-plans",
        label: "developmentPlans.club.short",
        show: ["club.settings.update"],
        feature: "developmentPlans",
      },
      // Film for the teams' own learning (P4.1).
      {
        key: "film",
        path: "/film",
        label: "film.club.short",
        show: ["club.settings.update"],
        feature: "streaming",
      },
      {
        key: "film-requests",
        path: "/film/requests",
        label: "film.requests.title",
        show: ["club.settings.update", "club.safeguarding.handle"],
        feature: "streaming",
      },
    ],
  },
];

/** The rows the viewer sees, each with its tabs' names; a section without rows is left out. */
export function administrationFor(
  permissions: readonly string[],
  has: (feature: NonNullable<AdministrationLink["feature"]>) => boolean,
) {
  return ADMINISTRATION.map((section) => {
    const open = section.links.filter(
      (l) => l.show.some((p) => permissions.includes(p)) && (!l.feature || has(l.feature)),
    );
    const isRow = (l: AdministrationLink) => !open.some((o) => o.key === l.under);
    return {
      ...section,
      links: open
        .filter(isRow)
        .map((l) => ({ ...l, tabs: open.filter((o) => o.under === l.key).map((o) => o.label) })),
    };
  }).filter((section) => section.links.length > 0);
}
