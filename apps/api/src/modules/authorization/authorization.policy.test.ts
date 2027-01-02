// SPDX-License-Identifier: AGPL-3.0-only
// Allow and deny cases for every policy (CLAUDE.md, "Tests"). The last test
// fails when a permission lacks either kind of case.

import {
  BUILT_IN_ROLE_TEMPLATE,
  OCCASION_PERMISSIONS,
  OPERATOR_CAPABILITIES,
  OPERATOR_PERMISSIONS,
  type OperatorPermission,
  type Permission,
  PERMISSIONS,
  uuidv7,
} from "@laganda/shared";
import { describe, expect, it } from "vitest";

import {
  actorOf,
  clubResource,
  groupResource,
  personResource,
  type RelationshipOverrides,
  relationships,
} from "../../testing/authorization.ts";
import {
  permits,
  policyFor,
  policyGaps,
  profileAccess,
  registerAccess,
} from "./authorization.policy.ts";
import type {
  DevelopmentPlanResource,
  FilmingResource,
  ForumResource,
  FriendProgrammeResource,
  FriendWorkoutResource,
  GivenProgrammeResource,
  PublicPostResource,
  Resource,
  SharedWorkoutResource,
} from "./policy.ts";
import { Actor } from "./relationship-set.ts";

const club = uuidv7();
const otherClub = uuidv7();
const section = uuidv7();
const team = uuidv7();
const otherTeam = uuidv7();
const player = uuidv7();
const ward = uuidv7();

const member = (clubId = club): RelationshipOverrides => ({
  memberships: [{ clubId, status: "active", membershipType: "active" }],
});
const as = (overrides: RelationshipOverrides, options: { mfa?: boolean } = {}) =>
  actorOf(relationships(overrides), options);

const manager = as({ ...member(), roles: [{ clubId: club, role: "club_manager" }] }, { mfa: true });
const managerWithoutMfa = as({ ...member(), roles: [{ clubId: club, role: "club_manager" }] });
const registrar = as({ ...member(), roles: [{ clubId: club, role: "registrar" }] });
const treasurer = as({ ...member(), roles: [{ clubId: club, role: "treasurer" }] });
const sectionOwner = as({ ...member(), ownedGroups: [{ clubId: club, groupId: section }] });
const coach = as({
  ...member(),
  groups: [{ clubId: club, groupId: team, function: "head_coach" }],
});
const teammate = as({ ...member(), groups: [{ clubId: club, groupId: team, function: "member" }] });
const plainMember = as(member());
const parentSet = relationships({
  wards: [{ personId: ward, kind: "parent", rights: ["act_on_behalf", "view_schedule"] }],
  wardMemberships: [{ personId: ward, clubId: club, status: "active", membershipType: "active" }],
  wardGroups: [{ personId: ward, clubId: club, groupId: team, function: "member" }],
});
const parent = actorOf(parentSet);
const relative = as({
  wards: [{ personId: ward, kind: "relative", rights: ["view_schedule"] }],
  wardMemberships: [{ personId: ward, clubId: club, status: "active", membershipType: "active" }],
  wardGroups: [{ personId: ward, clubId: club, groupId: team, function: "member" }],
});
const outsider = as({});
const relativeActing = as({
  wards: [{ personId: ward, kind: "relative", rights: ["act_on_behalf", "view_schedule"] }],
});
const onBehalf = Actor.onBehalfOf(parentSet, ward, {
  principalPersonId: parentSet.personId,
  mfa: false,
})!;
/** The child, logged in as themselves. */
const childSelf = as({ personId: ward });
const otherClubManager = as({
  ...member(otherClub),
  roles: [{ clubId: otherClub, role: "club_manager" }],
});
const operatorWithoutGrant = as({ operator: true }, { mfa: true });
const supportVolunteer = as({ operator: true, operatorCapabilities: ["support"] }, { mfa: true });

const clubR = clubResource(club);
const platformR: Resource = { kind: "platform", clubCreation: "approval" };
const operatorsOnlyR: Resource = { kind: "platform", clubCreation: "operators_only" };
const successorSet = relationships({ ...member() });
const successor = actorOf(successorSet);
const proposerSet = relationships({ ...member(), roles: [{ clubId: club, role: "club_manager" }] });
const proposer = actorOf(proposerSet);
const handoverR: Resource = {
  kind: "handover",
  handoverId: uuidv7(),
  clubId: club,
  fromPersonId: proposerSet.personId,
  toPersonId: successorSet.personId,
};
const chair = as({ ...member(), roles: [{ clubId: club, role: "chair" }] }, { mfa: true });
// Bookkeeping (P3.5): the club's auditor reads the books and signs reopenings.
const auditor = as({ ...member(), roles: [{ clubId: club, role: "auditor" }] }, { mfa: true });
// Child safety in chat (P2.1 part B): the club's safeguarding officer.
const safeguardingOfficer = as(
  { ...member(), roles: [{ clubId: club, role: "safeguarding_officer" }] },
  { mfa: true },
);
// A suspension request (P1.15 A3): `manager` started it against `targetAdmin`.
const targetAdmin = uuidv7();
const suspensionR = (administrators: number, requestedBy = uuidv7()): Resource => ({
  kind: "administrator_suspension",
  clubId: club,
  suspensionId: uuidv7(),
  targetPersonId: targetAdmin,
  requestedByPersonId: requestedBy,
  administrators,
});
const targetAdminActor = as(
  { ...member(), personId: targetAdmin, roles: [{ clubId: club, role: "club_manager" }] },
  { mfa: true },
);
const teamR = groupResource(club, team, { ancestorIds: [section] });
// Sections and collections (P3.20): the team below a section of kind
// `section` (its leaders lead the team), the section, and a collection.
const collection = uuidv7();
const teamInSectionR = groupResource(club, team, {
  ancestorIds: [section],
  leadingAncestorIds: [section],
});
const sectionR = groupResource(club, section, { groupKind: "section" });
const collectionR = groupResource(club, collection, { groupKind: "collection" });
const sectionLeader = as({
  ...member(),
  groups: [{ clubId: club, groupId: section, function: "head_coach" }],
});
const collectionLeader = as({
  ...member(),
  groups: [{ clubId: club, groupId: collection, function: "head_coach" }],
});
// A group for one occasion (P3.39 part C) that the team is in.
const occasion = uuidv7();
const occasionR = groupResource(club, occasion, {
  groupKind: "occasion",
  includes: [
    { clubId: club, groupId: team, ancestorIds: [section], leadingAncestorIds: [section] },
  ],
});
const archivedOccasionR = { ...occasionR, archived: true };
const occasionLeader = as({
  ...member(),
  occasions: [occasion],
  ownedGroups: [{ clubId: club, groupId: occasion }],
  groups: [{ clubId: club, groupId: occasion, function: "head_coach" }],
});
// Facility booking (P3.15): a request of the team, and a member's rental.
const renterSet = relationships({ ...member() });
const groupBookingR: Resource = {
  kind: "booking_request",
  clubId: club,
  requestId: uuidv7(),
  group: { clubId: club, groupId: team, ancestorIds: [section] },
  renterPersonId: null,
};
const rentalR: Resource = { ...groupBookingR, group: null, renterPersonId: renterSet.personId };
// Posts on the public page (P3.11 part B): the team's, by a member of it, by
// a young member, and the club's news.
const writerSet = relationships({
  ...member(),
  groups: [{ clubId: club, groupId: team, function: "member" }],
});
const formerWriterSet = relationships({ ...member() });
const teamPostR: PublicPostResource = {
  kind: "public_post",
  clubId: club,
  postId: uuidv7(),
  group: { clubId: club, groupId: team, ancestorIds: [section] },
  authorPersonId: writerSet.personId,
  reach: "public",
  section: null,
  readable: false,
  reported: false,
};
// Inside the club (P3.29): for the team, for its section, for the club.
const sectionLeaderSet = relationships({
  ...member(),
  groups: [{ clubId: club, groupId: section, function: "head_coach" }],
});
const teamOnlyR: Resource = { ...teamPostR, reach: "group" };
const readTeamOnlyR: Resource = { ...teamOnlyR, readable: true };
const reportedTeamOnlyR: Resource = { ...teamOnlyR, reported: true };
const sectionPostR: Resource = {
  ...teamPostR,
  reach: "section",
  section: { clubId: club, groupId: section, ancestorIds: [] },
};
const wardsPostR: Resource = { ...teamPostR, authorPersonId: ward };
const formerWritersPostR: Resource = { ...teamPostR, authorPersonId: formerWriterSet.personId };
const newsPostR: Resource = { ...teamPostR, group: null, authorPersonId: null };
const archivedTeamR = groupResource(club, team, { ancestorIds: [section], archived: true });
const coOwnersTeamR = groupResource(club, team, {
  ancestorIds: [section],
  ownersCanAppointCoOwners: true,
});
const physio = as({ ...member(), groups: [{ clubId: club, groupId: team, function: "physio" }] });
const relativeWithoutSchedule = as({
  wards: [{ personId: ward, kind: "relative", rights: ["receive_messages"] }],
  wardMemberships: [{ personId: ward, clubId: club, status: "active", membershipType: "active" }],
  wardGroups: [{ personId: ward, clubId: club, groupId: team, function: "member" }],
});
const otherTeamCoach = as({
  ...member(),
  groups: [{ clubId: club, groupId: otherTeam, function: "head_coach" }],
});
const relativeWithSignUp = as({
  wards: [{ personId: ward, kind: "relative", rights: ["view_schedule", "sign_up"] }],
  wardMemberships: [{ personId: ward, clubId: club, status: "active", membershipType: "active" }],
  wardGroups: [{ personId: ward, clubId: club, groupId: team, function: "member" }],
});
const assistantCoach = as({
  ...member(),
  groups: [{ clubId: club, groupId: team, function: "assistant_coach" }],
});
const otherLeader = as({
  ...member(),
  groups: [{ clubId: club, groupId: team, function: "other_leader" }],
});
/** In the team as a guest player (ADR 0101), and a parent of one. */
const guestId = uuidv7();
const guest = as({
  personId: guestId,
  ...member(),
  groups: [{ clubId: club, groupId: team, function: "member", guest: true }],
});
const parentOfGuest = as({
  wards: [{ personId: ward, kind: "parent", rights: ["view_schedule", "sign_up"] }],
  wardMemberships: [{ personId: ward, clubId: club, status: "active", membershipType: "active" }],
  wardGroups: [{ personId: ward, clubId: club, groupId: team, function: "member", guest: true }],
});
const activityR: Resource = {
  kind: "activity",
  clubId: club,
  groups: [{ clubId: club, groupId: team, ancestorIds: [section] }],
};
const jointActivityR: Resource = {
  kind: "activity",
  clubId: club,
  groups: [
    { clubId: club, groupId: team, ancestorIds: [section] },
    { clubId: club, groupId: otherTeam, ancestorIds: [] },
  ],
};
/** A section's activity for everybody it reaches (ADR 0101): it leads, `team` is reached. */
const sectionActivityR: Resource = {
  kind: "activity",
  clubId: club,
  groups: [{ clubId: club, groupId: section, ancestorIds: [] }],
  reached: [{ clubId: club, groupId: team, ancestorIds: [section], leadingAncestorIds: [section] }],
};
const programmeR: Resource = {
  kind: "programme",
  clubId: club,
  programmeId: uuidv7(),
  groups: [{ clubId: club, groupId: team, ancestorIds: [section] }],
};
const jointProgrammeR: Resource = {
  kind: "programme",
  clubId: club,
  programmeId: uuidv7(),
  groups: [
    { clubId: club, groupId: team, ancestorIds: [section] },
    { clubId: club, groupId: otherTeam, ancestorIds: [] },
  ],
};
const groupTemplateR: Resource = {
  kind: "programme_template",
  clubId: club,
  templateId: uuidv7(),
  group: { clubId: club, groupId: team, ancestorIds: [section] },
};
const clubTemplateR: Resource = {
  kind: "programme_template",
  clubId: club,
  templateId: uuidv7(),
  group: null,
};
const eventR = (status: "draft" | "published" = "published"): Resource => ({
  kind: "event",
  clubId: club,
  audience: "groups",
  status,
  groups: [{ clubId: club, groupId: team, ancestorIds: [section] }],
});
const clubEventR: Resource = {
  kind: "event",
  clubId: club,
  audience: "club",
  status: "published",
  groups: [],
};
const playerInTeam = (options: { protected?: boolean } = {}) =>
  personResource(player, club, {
    ...options,
    groups: [{ personId: player, groupId: team, function: "member", ancestorIds: [section] }],
  });

// Chats (P2.1): `coach` and `teammate` are in `team`; `parent` is a full guardian of `ward`.
const chatR = (overrides: Partial<Extract<Resource, { kind: "chat" }>> = {}): Resource => ({
  kind: "chat",
  clubId: club,
  chatId: uuidv7(),
  chatKind: "channel",
  visibility: "open",
  archived: false,
  createdByPersonId: null,
  defaultForGroupId: null,
  leadersOfGroupId: null,
  groups: [{ clubId: club, groupId: team, ancestorIds: [section] }],
  membership: null,
  wardMembers: [],
  hasChildren: false,
  ...overrides,
});
const closedChatR = (overrides: Partial<Extract<Resource, { kind: "chat" }>> = {}) =>
  chatR({ visibility: "closed", ...overrides });
const clubChannelR = chatR({ groups: [], visibility: "closed" });
const directR = (membership: "active" | null) =>
  chatR({ chatKind: "direct", visibility: null, groups: [], membership });
const memberChild = as({
  ...member(),
  groups: [{ clubId: club, groupId: team, function: "member" }],
});

// P3.6: a request for the ward, paid by the parent; one for a member paying themself.
const wardRequestR = (payer: string | null): Resource => ({
  kind: "payment_request",
  clubId: club,
  requestId: uuidv7(),
  personId: ward,
  payerPersonId: payer,
});
const ownPaymentR = (personId: string): Resource => ({
  kind: "payment",
  clubId: club,
  paymentId: uuidv7(),
  requestId: uuidv7(),
  personId,
  payerPersonId: null,
});
const wardPaymentR: Resource = {
  kind: "payment",
  clubId: club,
  paymentId: uuidv7(),
  requestId: uuidv7(),
  personId: ward,
  payerPersonId: null,
};

// P3.7: the ward's invoice, paid by the parent; a coach given the leaders' fee view.
const wardInvoiceR: Resource = {
  kind: "invoice",
  clubId: club,
  invoiceId: uuidv7(),
  payerPersonId: uuidv7(),
  personIds: [ward],
};
const parentInvoiceR = (payer: string): Resource => ({
  kind: "invoice",
  clubId: club,
  invoiceId: uuidv7(),
  payerPersonId: payer,
  personIds: [ward],
});
const feeCoach = as({
  ...member(),
  groups: [
    {
      clubId: club,
      groupId: team,
      function: "head_coach",
      permissions: ["group.lead", "group.fees.read"],
    },
  ],
});

interface Case {
  name: string;
  actor: Actor;
  resource: Resource;
  allowed: boolean;
}

const secretary = as({ ...member(), roles: [{ clubId: club, role: "secretary" }] });
const clubFolderR = (inAudience = true): Resource => ({
  kind: "folder",
  clubId: club,
  folderId: uuidv7(),
  group: null,
  inAudience,
});
const teamFolderR = (inAudience = true): Resource => ({
  kind: "folder",
  clubId: club,
  folderId: uuidv7(),
  group: { clubId: club, groupId: team, ancestorIds: [section] },
  inAudience,
});
const teamDocumentR = (inAudience = true): Resource => ({
  kind: "document",
  clubId: club,
  documentId: uuidv7(),
  folderId: uuidv7(),
  group: { clubId: club, groupId: team, ancestorIds: [section] },
  inAudience,
});

const teamAnnouncementR = (
  inAudience = true,
  createdByPersonId: string | null = null,
): Resource => ({
  kind: "announcement",
  clubId: club,
  announcementId: uuidv7(),
  group: { clubId: club, groupId: team, ancestorIds: [section] },
  inAudience,
  createdByPersonId,
});
const clubAnnouncementR = (inAudience = true): Resource => ({
  kind: "announcement",
  clubId: club,
  announcementId: uuidv7(),
  group: null,
  inAudience,
  createdByPersonId: null,
});
const communications = as({ ...member(), roles: [{ clubId: club, role: "communications" }] });

// Team cash desks (P3.8): the team's desk; the team manager keeps it.
const teamManager = as({
  ...member(),
  groups: [{ clubId: club, groupId: team, function: "team_manager" }],
});
const deskR = (sharesSummary = false): Resource => ({
  kind: "cash_desk",
  clubId: club,
  deskId: uuidv7(),
  group: teamR,
  sharesSummary,
  receiptFolderId: null,
  status: "active",
});

/** Questions about personal data (P3.31): the contact, and a case they get. */
const privacyContact = as(
  { ...member(), roles: [{ clubId: club, role: "data_protection_contact" }] },
  { mfa: true },
);
const otherPrivacyContact = as(
  { roles: [{ clubId: uuidv7(), role: "data_protection_contact" }] },
  { mfa: true },
);
const caseR = (overrides: Partial<Extract<Resource, { kind: "privacy_case" }>> = {}): Resource => ({
  kind: "privacy_case",
  clubId: club,
  caseId: uuidv7(),
  askedByPersonId: plainMember.personId,
  subjectPersonId: plainMember.personId,
  handlers: [privacyContact.personId],
  ...overrides,
});

/** A workout (P3.25): of the ward, whose parent is `parent`, or of somebody named. */
const workoutR = (
  age: number | null,
  overrides: Partial<Extract<Resource, { kind: "workout" }>> = {},
): Resource => ({
  kind: "workout",
  workoutId: uuidv7(),
  personId: ward,
  age,
  guardianIds: [parent.personId],
  ...overrides,
});
/** Nobody at a club or at the installation, whatever they hold. */
const NOBODY_ELSES_WORKOUT: Case[] = (
  [
    ["club manager", () => manager],
    ["head coach", () => coach],
    ["registrar", () => registrar],
    ["platform operator", () => operatorWithoutGrant],
    ["a relative who may act for the child", () => relativeActing],
    ["team mate", () => teammate],
    ["outsider", () => outsider],
  ] as const
).map(([name, actor]) => ({ name, actor: actor(), resource: workoutR(10), allowed: false }));

const trainingProgrammeR = (
  age: number | null,
  overrides: Partial<Extract<Resource, { kind: "training_programme" }>> = {},
): Resource => ({
  kind: "training_programme",
  id: uuidv7(),
  personId: ward,
  age,
  guardianIds: [parent.personId],
  given: false,
  hidden: false,
  ...overrides,
});
const NOBODY_ELSES_PROGRAMME: Case[] = NOBODY_ELSES_WORKOUT.map((c) => ({
  ...c,
  resource: trainingProgrammeR(10),
}));

// Sharing workouts with a team's leaders (P3.25 part D).
const sharedWorkoutR = (overrides: Partial<SharedWorkoutResource> = {}): SharedWorkoutResource => ({
  kind: "shared_workout",
  workoutId: uuidv7(),
  groupId: team,
  clubId: club,
  personId: ward,
  teamOpen: true,
  participates: true,
  facts: {
    share: { scope: "all", kinds: ["basic"], since: null, byGuardian: false },
    choice: null,
    guardianDecides: false,
    startedAt: new Date(),
    otherClub: false,
  },
  ...overrides,
});
/** Only a role in the team itself that plans its activities, for oneself. */
const teamLeaderCases = (teamR: Resource): Case[] => [
  { name: "head coach", actor: coach, resource: teamR, allowed: true },
  { name: "coach of another team", actor: otherTeamCoach, resource: teamR, allowed: false },
  { name: "physio", actor: physio, resource: teamR, allowed: false },
  { name: "owner of the section above", actor: sectionOwner, resource: teamR, allowed: false },
  { name: "club manager", actor: manager, resource: teamR, allowed: false },
  { name: "team mate", actor: teammate, resource: teamR, allowed: false },
  { name: "parent of a player", actor: parent, resource: teamR, allowed: false },
  { name: "platform operator", actor: operatorWithoutGrant, resource: teamR, allowed: false },
  { name: "outsider", actor: outsider, resource: teamR, allowed: false },
];
const SHARED_WORKOUT_CASES: Case[] = [
  ...teamLeaderCases(sharedWorkoutR()),
  ...(
    [
      ["the club has it off", { teamOpen: false }],
      ["the person has left the team", { participates: false }],
      ["nothing is shared", { facts: { ...sharedWorkoutR().facts, share: null } }],
      [
        "a guardian chose, and the child has turned 13",
        {
          facts: {
            ...sharedWorkoutR().facts,
            share: { scope: "all", kinds: ["basic"], since: null, byGuardian: true },
          },
        },
      ],
      [
        "the workout is left out",
        {
          facts: {
            ...sharedWorkoutR().facts,
            choice: { shared: false, kinds: null, byGuardian: false },
          },
        },
      ],
      ["a session with another club", { facts: { ...sharedWorkoutR().facts, otherClub: true } }],
      ["another team's", { groupId: section }],
    ] as [string, Partial<SharedWorkoutResource>][]
  ).map(([name, overrides]) => ({
    name: `head coach, ${name}`,
    actor: coach,
    resource: sharedWorkoutR(overrides),
    allowed: false,
  })),
];
// Friends (P3.25 part E): what `ward`'s friend shows them.
const friendWorkoutR = (overrides: Partial<FriendWorkoutResource> = {}): FriendWorkoutResource => ({
  kind: "friend_workout",
  workoutId: uuidv7(),
  readerId: ward,
  readerAge: 15,
  guardianIds: [parent.personId],
  young: true,
  friendship: {
    ages: [15, 14],
    protectedIdentity: false,
    byCode: false,
    teamInCommon: true,
    bothAgreed: true,
  },
  share: {
    scope: "all",
    since: new Date(0),
    choice: null,
    startedAt: new Date(),
    clubSession: false,
  },
  ...overrides,
});
const FRIEND_WORKOUT_DENIED: Case[] = [
  ...(
    [
      ["head coach", () => coach],
      ["club manager", () => manager],
      ["platform operator", () => operatorWithoutGrant],
      ["team mate", () => teammate],
      ["a relative who may act for the child", () => relativeActing],
      ["outsider", () => outsider],
    ] as const
  ).map(([name, actor]) => ({ name, actor: actor(), resource: friendWorkoutR(), allowed: false })),
  ...(
    [
      ["no longer a team in common", { teamInCommon: false }],
      ["the friend has turned 18", { ages: [15, 18] }],
      ["both have turned 18", { ages: [18, 18] }],
      ["no birth date", { ages: [15, null] }],
      ["one has a protected identity", { protectedIdentity: true }],
      ["a consent taken back", { bothAgreed: false }],
    ] as [string, Partial<FriendWorkoutResource["friendship"]>][]
  ).map(([name, facts]) => ({
    name: `the friend, ${name}`,
    actor: childSelf,
    resource: friendWorkoutR({ friendship: { ...friendWorkoutR().friendship, ...facts } }),
    allowed: false,
  })),
  ...(
    [
      ["nothing is shared", { scope: "none" }],
      ["only chosen ones", { scope: "chosen" }],
      ["left out", { choice: "left_out" }],
      ["from before the day it was chosen", { since: new Date(Date.now() + 1000) }],
      ["a session with a club", { clubSession: true, choice: "shared" }],
    ] as [string, Partial<FriendWorkoutResource["share"]>][]
  ).map(([name, facts]) => ({
    name: `the friend, ${name}`,
    actor: childSelf,
    resource: friendWorkoutR({ share: { ...friendWorkoutR().share, ...facts } }),
    allowed: false,
  })),
];
// Programmes between friends (P3.38 part C): `ward`'s friend gave them one.
const givingFriend = as({});
const givingParent = as({});
const friendProgrammeR = (
  overrides: Partial<FriendProgrammeResource> = {},
): FriendProgrammeResource => ({
  kind: "friend_programme",
  id: uuidv7(),
  giver: { personId: givingFriend.personId, age: 14, guardianIds: [givingParent.personId] },
  friend: { personId: ward, age: 15, guardianIds: [parent.personId] },
  young: true,
  friendship: friendWorkoutR().friendship,
  takenBack: false,
  offered: true,
  hidden: false,
  copied: false,
  ...overrides,
});
const friendProgrammeCase = (
  name: string,
  actor: Case["actor"],
  allowed: boolean,
  overrides: Partial<FriendProgrammeResource> = {},
) => ({ name, actor, resource: friendProgrammeR(overrides), allowed }) as Case;
const TAKEN_BACK = { takenBack: true, offered: false };
/** Both are 18 now, and the friendship was made as adults: no guardian reads. */
const GROWN_UP: Partial<FriendProgrammeResource> = {
  giver: { personId: givingFriend.personId, age: 19, guardianIds: [givingParent.personId] },
  friend: { personId: ward, age: 18, guardianIds: [parent.personId] },
  young: false,
  friendship: { ...friendWorkoutR().friendship, ages: [19, 18] },
};
const FRIEND_PROGRAMME_DENIED: Case[] = [
  ...(
    [
      ["head coach", coach],
      ["club manager", manager],
      ["platform operator", operatorWithoutGrant],
      ["team mate", teammate],
      ["a relative who may act for the child", relativeActing],
      ["outsider", outsider],
    ] as const
  ).map(([name, actor]) => friendProgrammeCase(name, actor, false)),
  ...(
    [
      ["no longer a team in common", { teamInCommon: false }],
      ["one has turned 18", { ages: [14, 18] }],
      ["both have turned 18", { ages: [18, 18] }],
      ["no birth date", { ages: [null, 15] }],
      ["one has a protected identity", { protectedIdentity: true }],
      ["a consent taken back", { bothAgreed: false }],
    ] as [string, Partial<FriendProgrammeResource["friendship"]>][]
  ).flatMap(([name, facts]) =>
    (
      [
        ["the friend", childSelf],
        ["the giver", givingFriend],
        ["the friend's guardian", parent],
      ] as const
    ).map(([who, actor]) =>
      friendProgrammeCase(`${who}, ${name}`, actor, false, {
        friendship: { ...friendWorkoutR().friendship, ...facts },
        copied: true,
      }),
    ),
  ),
  friendProgrammeCase("the friend's guardian, once grown up", parent, false, GROWN_UP),
  friendProgrammeCase("the giver's guardian, once grown up", givingParent, false, GROWN_UP),
];
// Programmes that a leader gives (P3.38 part B): by `writer`, who also leads the team.
const PERSON_PROGRAMMES = "group.person_programmes.write" as const;
const writerIn = (groupId: string) => {
  const { permissions } = BUILT_IN_ROLE_TEMPLATE.head_coach;
  return as({
    ...member(),
    groups: [
      {
        clubId: club,
        groupId,
        function: "head_coach",
        permissions: [...permissions, PERSON_PROGRAMMES],
      },
    ],
  });
};
const writer = writerIn(team);
type GivenFacts = GivenProgrammeResource["facts"];
/** For the ward, 15 years old, as the caller would load it: `people` are the caller's. */
const givenR = (
  facts: Partial<GivenFacts> = {},
  overrides: Partial<GivenProgrammeResource> = {},
): GivenProgrammeResource => ({
  kind: "given_programme",
  id: uuidv7(),
  clubId: club,
  groupId: team,
  authorId: writer.principalPersonId,
  facts: {
    toOne: false,
    hidden: false,
    groupOpen: true,
    switchOn: true,
    participates: true,
    authorWrites: true,
    expired: false,
    ...facts,
  },
  people: [],
  ...overrides,
});
const forWard = (age: number | null) => ({ people: [{ personId: ward, age }] });
/** Nobody opens one for one person but these: what others hold does not matter. */
const NOT_THEIRS: Case[] = (
  [
    ["club manager", manager],
    ["another leader of the team who may write", writerIn(team)],
    ["head coach", coach],
    ["safeguarding officer", safeguardingOfficer],
    ["team mate", teammate],
    ["platform operator", operatorWithoutGrant],
    ["outsider", outsider],
  ] as const
).map(([name, actor]) => ({
  name: `${name}, one person's`,
  actor,
  resource: givenR({ toOne: true }),
  allowed: false,
}));
const GIVEN_READERS: Case[] = [
  { name: "head coach, a team's", actor: coach, resource: givenR(), allowed: true },
  { name: "club manager, a team's", actor: manager, resource: givenR(), allowed: true },
  { name: "a player", actor: childSelf, resource: givenR({}, forWard(10)), allowed: true },
  { name: "a parent at 17", actor: parent, resource: givenR({}, forWard(17)), allowed: true },
  { name: "a parent at 18", actor: parent, resource: givenR({}, forWard(18)), allowed: false },
  {
    name: "acting for the child",
    actor: onBehalf,
    resource: givenR({}, forWard(10)),
    allowed: true,
  },
  { name: "somebody it is not for", actor: plainMember, resource: givenR(), allowed: false },
  { name: "coach of another team", actor: otherTeamCoach, resource: givenR(), allowed: false },
  { name: "section owner", actor: sectionOwner, resource: givenR(), allowed: false },
  { name: "another club's manager", actor: otherClubManager, resource: givenR(), allowed: false },
  { name: "operator", actor: operatorWithoutGrant, resource: givenR(), allowed: false },
  {
    name: "a player, reported",
    actor: childSelf,
    resource: givenR({ hidden: true }, forWard(15)),
    allowed: false,
  },
  {
    name: "head coach, reported",
    actor: coach,
    resource: givenR({ hidden: true }),
    allowed: false,
  },
  {
    name: "head coach, archived",
    actor: coach,
    resource: givenR({ groupOpen: false }),
    allowed: false,
  },
  { name: "the writer, one's", actor: writer, resource: givenR({ toOne: true }), allowed: true },
  {
    name: "the person it is for",
    actor: childSelf,
    resource: givenR({ toOne: true, expired: true }, forWard(15)),
    allowed: true,
  },
  {
    name: "a parent at 15, one's",
    actor: parent,
    resource: givenR({ toOne: true }, forWard(15)),
    allowed: true,
  },
  ...(
    [
      ["expired", { expired: true }],
      ["the club has it off", { switchOn: false }],
      ["the person left the group", { participates: false }],
      ["the writer may not write any more", { authorWrites: false }],
      ["reported", { hidden: true }],
    ] as [string, Partial<GivenFacts>][]
  ).map(([name, facts]) => ({
    name: `the writer, ${name}`,
    actor: writer,
    resource: givenR({ toOne: true, ...facts }),
    allowed: false as const,
  })),
  ...NOT_THEIRS,
];

/** Whoever decides: the person from 13, a guardian below. */
const WORKOUT_DECIDERS: Case[] = [
  { name: "a teenager", actor: childSelf, resource: workoutR(15), allowed: true },
  { name: "a parent of a child", actor: parent, resource: workoutR(12), allowed: true },
  { name: "a parent of a teenager", actor: parent, resource: workoutR(13), allowed: false },
  { name: "a parent of a grown child", actor: parent, resource: workoutR(18), allowed: false },
];

// A plan for one person's development (P3.41): the ward's, with the team.
const planTeam = (
  groupId: string,
  now: { on?: boolean; participates?: boolean } = {},
): DevelopmentPlanResource["teams"][number] => ({
  groupId,
  chosenAt: "2026-01-01T00:00:00Z",
  on: true,
  participates: true,
  ...now,
});
const forumR = (overrides: Partial<ForumResource> = {}): ForumResource => ({
  kind: "forum",
  forumId: uuidv7(),
  age: 40,
  subject: false,
  reached: true,
  seen: true,
  open: true,
  within: false,
  moderates: false,
  stop: null,
  mine: false,
  chat: null,
  ...overrides,
});
/** A forum on another subject (part C1), to somebody who is not in it. */
const byApproval = { subject: true, reached: false, open: false };
const byInvitation = { ...byApproval, seen: false };
const ownForum = { subject: true, moderates: true };
/** The chat of one (part C2), to its members. */
const chatOn = { subject: true, open: false, chat: "on" } as const;
const inChat = { ...chatOn, chat: "joined" } as const;
const planR = (
  age: number | null,
  overrides: Partial<DevelopmentPlanResource> = {},
): DevelopmentPlanResource => ({
  kind: "development_plan",
  planId: uuidv7(),
  clubId: club,
  personId: ward,
  age,
  guardianIds: [parent.personId],
  ended: false,
  closed: false,
  yes: { person: true, guardian: true },
  chatId: null,
  teams: [planTeam(team)],
  ...overrides,
});
const planCases = (
  resource: DevelopmentPlanResource,
  allowed: { child: boolean; parent: boolean; coach: boolean },
  what: string,
): Case[] => [
  { name: `the person, ${what}`, actor: childSelf, resource, allowed: allowed.child },
  { name: `a parent, ${what}`, actor: parent, resource, allowed: allowed.parent },
  { name: `a head coach, ${what}`, actor: coach, resource, allowed: allowed.coach },
];
/** Nobody else at the club, whatever they hold. */
const NOBODY_ELSES_PLAN: Case[] = (
  [
    ["coach of another team", otherTeamCoach],
    ["physio", physio],
    ["owner of the section above", sectionOwner],
    ["club manager", manager],
    ["safeguarding officer", safeguardingOfficer],
    ["team mate", teammate],
    ["a relative who may act for the child", relativeActing],
    ["platform operator", operatorWithoutGrant],
    ["outsider", outsider],
  ] as const
).map(([name, actor]) => ({ name, actor, resource: planR(10), allowed: false }));
const ALL = { child: true, parent: true, coach: true };
const NONE = { child: false, parent: false, coach: false };
const TURNED_OFF: Partial<DevelopmentPlanResource> = {
  closed: true,
  teams: [planTeam(team, { on: false })],
};
/** What stops the leaders: a yes that is missing, an end, a switch, a team left. */
const PLAN_READERS: Case[] = [
  ...planCases(planR(10), ALL, "at 10"),
  ...planCases(planR(15), ALL, "at 15"),
  ...planCases(planR(17), ALL, "at 17"),
  ...planCases(planR(18), { ...ALL, parent: false }, "at 18"),
  // Perhaps a child: the guardian reads, and the leaders wait.
  ...planCases(planR(null), { ...ALL, coach: false }, "without a birth date"),
  ...planCases(
    planR(13, { yes: { person: false, guardian: true } }),
    { ...ALL, coach: false },
    "turned 13 without a yes",
  ),
  ...planCases(
    planR(15, { yes: { person: true, guardian: false } }),
    { ...ALL, coach: false },
    "without a guardian's yes",
  ),
  ...planCases(planR(15, { ended: true, closed: true }), { ...ALL, coach: false }, "ended"),
  ...planCases(planR(15, TURNED_OFF), { ...ALL, coach: false }, "turned off"),
  ...planCases(
    planR(15, { teams: [planTeam(team, { participates: false })] }),
    { ...ALL, coach: false },
    "no longer in the team",
  ),
  ...planCases(
    planR(15, { teams: [planTeam(otherTeam)] }),
    { ...ALL, coach: false },
    "with another team",
  ),
  { name: "a parent acting for the child", actor: onBehalf, resource: planR(10), allowed: true },
  ...NOBODY_ELSES_PLAN,
];
/** The person from 13, and a guardian below. */
const planDeciders = (what: string, overrides: Partial<DevelopmentPlanResource> = {}): Case[] => [
  ...planCases(planR(12, overrides), { ...NONE, parent: true }, `at 12${what}`),
  ...planCases(planR(13, overrides), { ...NONE, child: true }, `at 13${what}`),
  ...planCases(planR(null, overrides), NONE, `without a birth date${what}`),
  ...NOBODY_ELSES_PLAN,
];
/** Who says yes, or takes it back: the person from 13, a guardian under 16. */
const PLAN_CONSENTERS: Case[] = [
  ...planCases(planR(12), { ...NONE, parent: true }, "at 12"),
  ...planCases(planR(15), { ...ALL, coach: false }, "at 15"),
  ...planCases(planR(16), { ...NONE, child: true }, "at 16"),
  // To end it; and to be told, when saying yes, that the date is missing.
  ...planCases(planR(null), { ...ALL, coach: false }, "without a birth date"),
  ...NOBODY_ELSES_PLAN,
];

/** The training library (P3.13): leaders read and write it, nobody else in the club. */
const TRAINING_LIBRARY_USERS: Case[] = [
  { name: "club manager", actor: manager, resource: clubR, allowed: true },
  { name: "head coach", actor: coach, resource: clubR, allowed: true },
  { name: "player", actor: teammate, resource: clubR, allowed: false },
  { name: "parent of a member", actor: parent, resource: clubR, allowed: false },
  { name: "member", actor: plainMember, resource: clubR, allowed: false },
  { name: "registrar", actor: registrar, resource: clubR, allowed: false },
  { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
];

// Film for the team's own learning (P4.1): a training of the team.
const filmingR = (overrides: Partial<FilmingResource> = {}): FilmingResource => ({
  kind: "filming",
  clubId: club,
  activityId: uuidv7(),
  groups: [{ clubId: club, groupId: team, ancestorIds: [section] }],
  calledUp: [],
  // The policies read none of the activity's facts.
  facts: {} as FilmingResource["facts"],
  standing: {} as FilmingResource["standing"],
  learningAge: 13,
  tookPart: false,
  maker: [{ groupId: team, whoMayFilm: "leaders", chosen: false, adult: true, member: true }],
  film: null,
  ...overrides,
});
const makersR = (whoMayFilm: "chosen" | "adults" | "everyone", me: object = {}) =>
  filmingR({
    maker: [{ groupId: team, whoMayFilm, chosen: false, adult: false, member: true, ...me }],
  });
const filmR = (mine: boolean, overrides: Partial<FilmingResource> = {}) =>
  filmingR({ film: { id: uuidv7(), mine, reported: false }, ...overrides });
const reportedFilmR = filmingR({ film: { id: uuidv7(), mine: false, reported: true } });

const CASES: Record<Permission, Case[]> = {
  "club.read": [
    { name: "member", actor: plainMember, resource: clubR, allowed: true },
    {
      name: "role without membership",
      actor: as({ roles: [{ clubId: club, role: "auditor" }] }),
      resource: clubR,
      allowed: true,
    },
    { name: "guardian of a member", actor: relative, resource: clubR, allowed: true },
    {
      name: "employee",
      actor: as({ employments: [{ clubId: club, startsOn: "2000-01-01", endsOn: null }] }),
      resource: clubR,
      allowed: true,
    },
    { name: "outsider", actor: outsider, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
    {
      name: "applicant",
      actor: as({ memberships: [{ clubId: club, status: "applied", membershipType: "active" }] }),
      resource: clubR,
      allowed: false,
    },
    {
      name: "operator (also with a club's support access, which is the support module's)",
      actor: operatorWithoutGrant,
      resource: clubR,
      allowed: false,
    },
    {
      name: "expired employment",
      actor: as({ employments: [{ clubId: club, startsOn: "2000-01-01", endsOn: "2001-01-01" }] }),
      resource: clubR,
      allowed: false,
    },
  ],
  "club.settings.update": [
    { name: "manager", actor: manager, resource: clubR, allowed: true },
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: false },
    { name: "member", actor: plainMember, resource: clubR, allowed: false },
  ],
  "club.setup.manage": [
    { name: "manager", actor: manager, resource: clubR, allowed: true },
    { name: "manager without MFA", actor: managerWithoutMfa, resource: clubR, allowed: true },
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.look.manage": [
    { name: "manager", actor: manager, resource: clubR, allowed: true },
    { name: "manager without MFA", actor: managerWithoutMfa, resource: clubR, allowed: true },
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: false },
    { name: "member", actor: plainMember, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.roles.manage": [
    { name: "manager", actor: manager, resource: clubR, allowed: true },
    { name: "registrar", actor: registrar, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.roles.read": [
    { name: "manager", actor: manager, resource: clubR, allowed: true },
    { name: "registrar", actor: registrar, resource: clubR, allowed: true },
    { name: "chair", actor: chair, resource: clubR, allowed: true },
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: false },
    { name: "coach", actor: coach, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.members.read": [
    { name: "manager", actor: manager, resource: clubR, allowed: true },
    { name: "registrar", actor: registrar, resource: clubR, allowed: true },
    { name: "treasurer (limited)", actor: treasurer, resource: clubR, allowed: true },
    { name: "chair (limited)", actor: chair, resource: clubR, allowed: true },
    {
      name: "auditor",
      actor: as({ ...member(), roles: [{ clubId: club, role: "auditor" }] }),
      resource: clubR,
      allowed: false,
    },
    { name: "coach", actor: coach, resource: clubR, allowed: false },
    { name: "member", actor: plainMember, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.members.manage": [
    {
      name: "manager (P1.15 A2: the registrar's work)",
      actor: manager,
      resource: clubR,
      allowed: false,
    },
    { name: "registrar", actor: registrar, resource: clubR, allowed: true },
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: false },
    { name: "member", actor: plainMember, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.members.export": [
    {
      name: "manager (P1.15 A2: the registrar's work)",
      actor: manager,
      resource: clubR,
      allowed: false,
    },
    { name: "registrar", actor: registrar, resource: clubR, allowed: true },
    { name: "chair", actor: chair, resource: clubR, allowed: false },
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.members.add": [
    {
      name: "manager (P1.15 A2: the registrar's work)",
      actor: manager,
      resource: clubR,
      allowed: false,
    },
    { name: "registrar", actor: registrar, resource: clubR, allowed: true },
    { name: "chair", actor: chair, resource: clubR, allowed: false },
    { name: "coach", actor: coach, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.members.import": [
    {
      name: "manager (P1.15 A2: the registrar's work)",
      actor: manager,
      resource: clubR,
      allowed: false,
    },
    { name: "registrar", actor: registrar, resource: clubR, allowed: true },
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: false },
    { name: "member", actor: plainMember, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "group.activities.read": [
    { name: "player in the team", actor: teammate, resource: teamR, allowed: true },
    { name: "parent of a player", actor: parent, resource: teamR, allowed: true },
    { name: "relative with view_schedule", actor: relative, resource: teamR, allowed: true },
    {
      name: "relative without view_schedule",
      actor: relativeWithoutSchedule,
      resource: teamR,
      allowed: false,
    },
    { name: "owner of the parent group", actor: sectionOwner, resource: teamR, allowed: true },
    { name: "registrar", actor: registrar, resource: teamR, allowed: true },
    { name: "other member of the club", actor: plainMember, resource: teamR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: teamR, allowed: false },
  ],
  "group.activities.manage": [
    { name: "head coach", actor: coach, resource: teamR, allowed: true },
    { name: "owner of the parent group", actor: sectionOwner, resource: teamR, allowed: true },
    { name: "club manager", actor: manager, resource: teamR, allowed: true },
    { name: "physio", actor: physio, resource: teamR, allowed: false },
    { name: "player", actor: teammate, resource: teamR, allowed: false },
    { name: "parent", actor: parent, resource: teamR, allowed: false },
    { name: "coach, archived group", actor: coach, resource: archivedTeamR, allowed: false },
  ],
  "activity.read": [
    { name: "guest who is not called up", actor: guest, resource: activityR, allowed: false },
    {
      name: "guest who is called up",
      actor: guest,
      resource: { ...activityR, calledUp: [guestId] },
      allowed: true,
    },
    {
      name: "parent of a guest who is not called up",
      actor: parentOfGuest,
      resource: activityR,
      allowed: false,
    },
    {
      name: "parent of a guest who is called up",
      actor: parentOfGuest,
      resource: { ...activityR, calledUp: [ward] },
      allowed: true,
    },
    { name: "player in its group", actor: teammate, resource: activityR, allowed: true },
    { name: "parent of a player", actor: parent, resource: activityR, allowed: true },
    {
      name: "coach of the other group of a joint activity",
      actor: otherTeamCoach,
      resource: jointActivityR,
      allowed: true,
    },
    {
      name: "relative without view_schedule",
      actor: relativeWithoutSchedule,
      resource: activityR,
      allowed: false,
    },
    { name: "other member of the club", actor: plainMember, resource: activityR, allowed: false },
    { name: "outsider", actor: outsider, resource: activityR, allowed: false },
  ],
  "activity.manage": [
    { name: "head coach", actor: coach, resource: activityR, allowed: true },
    {
      name: "club manager, joint activity",
      actor: manager,
      resource: jointActivityR,
      allowed: true,
    },
    {
      name: "coach of only one group of a joint activity",
      actor: coach,
      resource: jointActivityR,
      allowed: false,
    },
    { name: "player", actor: teammate, resource: activityR, allowed: false },
    {
      name: "owner of the section",
      actor: sectionOwner,
      resource: sectionActivityR,
      allowed: true,
    },
    {
      name: "coach of a team it reaches",
      actor: coach,
      resource: sectionActivityR,
      allowed: false,
    },
  ],
  "activity.respond": [
    { name: "player it reaches", actor: teammate, resource: sectionActivityR, allowed: true },
    { name: "guest who is not called up", actor: guest, resource: activityR, allowed: false },
    {
      name: "guest who is called up",
      actor: guest,
      resource: { ...activityR, calledUp: [guestId] },
      allowed: true,
    },
    { name: "player in its group", actor: teammate, resource: activityR, allowed: true },
    {
      name: "relative with sign_up",
      actor: relativeWithSignUp,
      resource: activityR,
      allowed: true,
    },
    { name: "parent acting on behalf", actor: onBehalf, resource: activityR, allowed: true },
    {
      name: "relative with view_schedule only",
      actor: relative,
      resource: activityR,
      allowed: false,
    },
    {
      name: "head coach answering for players (P1.6b)",
      actor: coach,
      resource: activityR,
      allowed: true,
    },
    { name: "other leader", actor: otherLeader, resource: activityR, allowed: true },
    { name: "physio", actor: physio, resource: activityR, allowed: false },
    { name: "outsider", actor: outsider, resource: activityR, allowed: false },
  ],
  "activity.responses.read": [
    { name: "head coach", actor: coach, resource: activityR, allowed: true },
    { name: "other leader", actor: otherLeader, resource: activityR, allowed: true },
    { name: "club manager", actor: manager, resource: activityR, allowed: true },
    {
      name: "coach of the other group of a joint activity",
      actor: otherTeamCoach,
      resource: jointActivityR,
      allowed: true,
    },
    { name: "physio", actor: physio, resource: activityR, allowed: false },
    { name: "player", actor: teammate, resource: activityR, allowed: false },
    { name: "parent", actor: parent, resource: activityR, allowed: false },
    { name: "coach of a team it reaches", actor: coach, resource: sectionActivityR, allowed: true },
    { name: "player it reaches", actor: teammate, resource: sectionActivityR, allowed: false },
  ],
  "activity.attendance.manage": [
    { name: "coach of a team it reaches", actor: coach, resource: sectionActivityR, allowed: true },
    { name: "player it reaches", actor: teammate, resource: sectionActivityR, allowed: false },
    {
      name: "coach of a team it does not reach",
      actor: otherTeamCoach,
      resource: sectionActivityR,
      allowed: false,
    },
    { name: "head coach", actor: coach, resource: activityR, allowed: true },
    { name: "registrar", actor: registrar, resource: activityR, allowed: true },
    { name: "owner of the parent group", actor: sectionOwner, resource: activityR, allowed: true },
    { name: "physio", actor: physio, resource: activityR, allowed: false },
    { name: "player", actor: teammate, resource: activityR, allowed: false },
    {
      name: "manager of another club",
      actor: otherClubManager,
      resource: activityR,
      allowed: false,
    },
  ],
  "club.groups.create": [
    { name: "manager", actor: manager, resource: clubR, allowed: true },
    { name: "owner of a section", actor: sectionOwner, resource: clubR, allowed: true },
    { name: "head coach", actor: coach, resource: clubR, allowed: false },
    { name: "member", actor: plainMember, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.locations.create": [
    { name: "manager", actor: manager, resource: clubR, allowed: true },
    { name: "head coach", actor: coach, resource: clubR, allowed: true },
    { name: "owner of a section", actor: sectionOwner, resource: clubR, allowed: true },
    { name: "member", actor: plainMember, resource: clubR, allowed: false },
    { name: "parent", actor: parent, resource: clubR, allowed: false },
    { name: "physio", actor: physio, resource: clubR, allowed: false },
  ],
  "club.events.read": [
    { name: "member", actor: plainMember, resource: clubR, allowed: true },
    { name: "parent of a member", actor: parent, resource: clubR, allowed: true },
    { name: "outsider", actor: outsider, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.events.create": [
    { name: "manager", actor: manager, resource: clubR, allowed: true },
    { name: "chair", actor: chair, resource: clubR, allowed: true },
    { name: "head coach", actor: coach, resource: clubR, allowed: true },
    { name: "player", actor: teammate, resource: clubR, allowed: false },
    { name: "physio", actor: physio, resource: clubR, allowed: false },
  ],
  "event.read": [
    { name: "player in an audience group", actor: teammate, resource: eventR(), allowed: true },
    { name: "parent of a player", actor: parent, resource: eventR(), allowed: true },
    { name: "member, club event", actor: plainMember, resource: clubEventR, allowed: true },
    { name: "head coach, draft", actor: coach, resource: eventR("draft"), allowed: true },
    { name: "player, draft", actor: teammate, resource: eventR("draft"), allowed: false },
    { name: "member of another group", actor: plainMember, resource: eventR(), allowed: false },
    { name: "outsider, club event", actor: outsider, resource: clubEventR, allowed: false },
  ],
  "event.manage": [
    { name: "head coach of the audience group", actor: coach, resource: eventR(), allowed: true },
    { name: "chair, club event", actor: chair, resource: clubEventR, allowed: true },
    { name: "manager", actor: manager, resource: eventR(), allowed: true },
    { name: "chair, group event", actor: chair, resource: eventR(), allowed: false },
    { name: "head coach, club event", actor: coach, resource: clubEventR, allowed: false },
    { name: "player", actor: teammate, resource: eventR(), allowed: false },
  ],
  "event.register": [
    { name: "player in an audience group", actor: teammate, resource: eventR(), allowed: true },
    { name: "relative with sign_up", actor: relativeWithSignUp, resource: eventR(), allowed: true },
    { name: "member, club event", actor: plainMember, resource: clubEventR, allowed: true },
    { name: "player, draft", actor: teammate, resource: eventR("draft"), allowed: false },
    { name: "relative without sign_up", actor: relative, resource: eventR(), allowed: false },
    { name: "member of another group", actor: plainMember, resource: eventR(), allowed: false },
    { name: "outsider, club event", actor: outsider, resource: clubEventR, allowed: false },
  ],
  "event.registrations.read": [
    { name: "head coach", actor: coach, resource: eventR(), allowed: true },
    { name: "other leader", actor: otherLeader, resource: eventR(), allowed: true },
    { name: "registrar", actor: registrar, resource: eventR(), allowed: true },
    { name: "player", actor: teammate, resource: eventR(), allowed: false },
    { name: "parent", actor: parent, resource: eventR(), allowed: false },
  ],
  "event.registrations.manage": [
    { name: "head coach", actor: coach, resource: eventR(), allowed: true },
    { name: "chair, club event", actor: chair, resource: clubEventR, allowed: true },
    { name: "other leader", actor: otherLeader, resource: eventR(), allowed: false },
    { name: "player", actor: teammate, resource: eventR(), allowed: false },
    {
      name: "manager of another club",
      actor: otherClubManager,
      resource: eventR(),
      allowed: false,
    },
  ],
  "group.attendance.read": [
    { name: "head coach", actor: coach, resource: teamR, allowed: true },
    { name: "registrar", actor: registrar, resource: teamR, allowed: true },
    { name: "owner of the parent group", actor: sectionOwner, resource: teamR, allowed: true },
    { name: "player", actor: teammate, resource: teamR, allowed: false },
    { name: "parent", actor: parent, resource: teamR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: teamR, allowed: false },
  ],
  "club.activities.read": [
    { name: "manager", actor: manager, resource: clubR, allowed: true },
    { name: "registrar", actor: registrar, resource: clubR, allowed: true },
    { name: "chair", actor: chair, resource: clubR, allowed: true },
    { name: "coach", actor: coach, resource: clubR, allowed: false },
    { name: "member", actor: plainMember, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.locations.manage": [
    { name: "manager", actor: manager, resource: clubR, allowed: true },
    { name: "registrar", actor: registrar, resource: clubR, allowed: false },
    { name: "coach", actor: coach, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "group.read": [
    { name: "member of the club", actor: plainMember, resource: teamR, allowed: true },
    { name: "guardian of a member", actor: parent, resource: teamR, allowed: true },
    { name: "manager, archived group", actor: manager, resource: archivedTeamR, allowed: true },
    {
      name: "owner of the parent, archived group",
      actor: sectionOwner,
      resource: archivedTeamR,
      allowed: true,
    },
    { name: "member, archived group", actor: teammate, resource: archivedTeamR, allowed: false },
    { name: "outsider", actor: outsider, resource: teamR, allowed: false },
  ],
  "group.update": [
    { name: "manager", actor: manager, resource: teamR, allowed: true },
    { name: "owner of the parent group", actor: sectionOwner, resource: teamR, allowed: true },
    { name: "head coach (not owner)", actor: coach, resource: teamR, allowed: false },
    { name: "registrar", actor: registrar, resource: teamR, allowed: false },
  ],
  "group.move": [
    { name: "manager", actor: manager, resource: teamR, allowed: true },
    { name: "owner of the parent group", actor: sectionOwner, resource: teamR, allowed: true },
    {
      name: "owner, to move the top-level group",
      actor: sectionOwner,
      resource: sectionR,
      allowed: false,
    },
    { name: "head coach (not owner)", actor: coach, resource: teamR, allowed: false },
    { name: "manager acting for nobody else", actor: onBehalf, resource: teamR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: teamR, allowed: false },
  ],
  "group.reached_members.read": [
    { name: "manager", actor: manager, resource: sectionR, allowed: true },
    { name: "section owner", actor: sectionOwner, resource: sectionR, allowed: true },
    { name: "section leader", actor: sectionLeader, resource: sectionR, allowed: true },
    { name: "collection leader", actor: collectionLeader, resource: collectionR, allowed: true },
    { name: "reached member (a team below)", actor: teammate, resource: sectionR, allowed: false },
    { name: "coach of a team below", actor: coach, resource: sectionR, allowed: false },
    { name: "parent of a reached member", actor: parent, resource: sectionR, allowed: false },
    {
      name: "manager of another club",
      actor: otherClubManager,
      resource: sectionR,
      allowed: false,
    },
  ],
  "club.occasions.create": [
    { name: "manager", actor: manager, resource: clubR, allowed: true },
    { name: "coach of a team", actor: coach, resource: clubR, allowed: true },
    { name: "owner of a group", actor: sectionOwner, resource: clubR, allowed: true },
    { name: "player", actor: teammate, resource: clubR, allowed: false },
    { name: "guardian", actor: parent, resource: clubR, allowed: false },
    { name: "acting for somebody", actor: onBehalf, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "group.occasion.read": [
    { name: "its leader", actor: occasionLeader, resource: occasionR, allowed: true },
    { name: "coach of a team in it", actor: coach, resource: occasionR, allowed: true },
    { name: "player of a team in it", actor: teammate, resource: occasionR, allowed: true },
    { name: "guardian of one", actor: parent, resource: occasionR, allowed: true },
    { name: "another member", actor: plainMember, resource: occasionR, allowed: false },
    { name: "another kind of group", actor: coach, resource: teamR, allowed: false },
    { name: "manager, archived", actor: manager, resource: archivedOccasionR, allowed: true },
    {
      name: "its leader, archived",
      actor: occasionLeader,
      resource: archivedOccasionR,
      allowed: false,
    },
    {
      name: "manager of another club",
      actor: otherClubManager,
      resource: occasionR,
      allowed: false,
    },
  ],
  "group.occasion.manage": [
    { name: "its leader", actor: occasionLeader, resource: occasionR, allowed: true },
    { name: "manager", actor: manager, resource: occasionR, allowed: true },
    { name: "coach of a team in it", actor: coach, resource: occasionR, allowed: false },
    { name: "owner above a team in it", actor: sectionOwner, resource: occasionR, allowed: false },
    { name: "player of a team in it", actor: teammate, resource: occasionR, allowed: false },
    {
      name: "its leader, archived",
      actor: occasionLeader,
      resource: archivedOccasionR,
      allowed: false,
    },
    { name: "coach, of a team", actor: coach, resource: teamR, allowed: false },
  ],
  "group.occasions.answer": [
    { name: "coach of the team", actor: coach, resource: teamR, allowed: true },
    { name: "owner above it", actor: sectionOwner, resource: teamR, allowed: true },
    { name: "manager", actor: manager, resource: teamR, allowed: true },
    { name: "leader of the occasion", actor: occasionLeader, resource: teamR, allowed: false },
    { name: "player", actor: teammate, resource: teamR, allowed: false },
    { name: "coach, archived team", actor: coach, resource: archivedTeamR, allowed: false },
    { name: "for the occasion itself", actor: occasionLeader, resource: occasionR, allowed: false },
    { name: "for a section", actor: manager, resource: sectionR, allowed: false },
    { name: "for a collection", actor: manager, resource: collectionR, allowed: false },
  ],
  "group.money_summary.read": [
    { name: "treasurer", actor: treasurer, resource: sectionR, allowed: true },
    { name: "treasurer, a collection", actor: treasurer, resource: collectionR, allowed: true },
    { name: "chair (the club's desk readers)", actor: chair, resource: sectionR, allowed: true },
    { name: "section leader", actor: sectionLeader, resource: sectionR, allowed: true },
    {
      name: "collection leader (no insight through a collection)",
      actor: collectionLeader,
      resource: collectionR,
      allowed: false,
    },
    { name: "coach of a team below", actor: coach, resource: sectionR, allowed: false },
    { name: "reached member", actor: teammate, resource: sectionR, allowed: false },
    {
      name: "manager of another club",
      actor: otherClubManager,
      resource: sectionR,
      allowed: false,
    },
  ],
  "group.owners.manage": [
    { name: "manager", actor: manager, resource: teamR, allowed: true },
    {
      name: "owner when the club allows co-owners",
      actor: sectionOwner,
      resource: coOwnersTeamR,
      allowed: true,
    },
    { name: "owner when the club does not", actor: sectionOwner, resource: teamR, allowed: false },
    { name: "coach", actor: coach, resource: coOwnersTeamR, allowed: false },
  ],
  "group.members.read": [
    { name: "manager", actor: manager, resource: teamR, allowed: true },
    {
      name: "leader of the section above (P3.20)",
      actor: sectionLeader,
      resource: teamInSectionR,
      allowed: true,
    },
    {
      name: "leader of a parent group that is not a section",
      actor: sectionLeader,
      resource: teamR,
      allowed: false,
    },
    { name: "registrar", actor: registrar, resource: teamR, allowed: true },
    { name: "owner of the parent group", actor: sectionOwner, resource: teamR, allowed: true },
    { name: "coach", actor: coach, resource: teamR, allowed: true },
    { name: "teammate", actor: teammate, resource: teamR, allowed: true },
    { name: "parent of a member", actor: parent, resource: teamR, allowed: true },
    { name: "operator with support", actor: supportVolunteer, resource: teamR, allowed: false },
    { name: "relative (view_schedule only)", actor: relative, resource: teamR, allowed: false },
    { name: "club member outside the group", actor: plainMember, resource: teamR, allowed: false },
    {
      name: "member of another group",
      actor: as({
        ...member(),
        groups: [{ clubId: club, groupId: otherTeam, function: "member" }],
      }),
      resource: teamR,
      allowed: false,
    },
    { name: "teammate, archived group", actor: teammate, resource: archivedTeamR, allowed: false },
    { name: "outsider", actor: outsider, resource: teamR, allowed: false },
  ],
  "group.members.manage": [
    { name: "manager", actor: manager, resource: teamR, allowed: true },
    { name: "owner of the parent group", actor: sectionOwner, resource: teamR, allowed: true },
    { name: "coach", actor: coach, resource: teamR, allowed: false },
    { name: "teammate", actor: teammate, resource: teamR, allowed: false },
  ],
  "group.waitlist.manage": [
    { name: "manager", actor: manager, resource: teamR, allowed: true },
    { name: "owner of the parent group", actor: sectionOwner, resource: teamR, allowed: true },
    { name: "manager, archived group", actor: manager, resource: archivedTeamR, allowed: true },
    {
      name: "owner of the parent group, archived group",
      actor: sectionOwner,
      resource: archivedTeamR,
      allowed: false,
    },
    { name: "coach who is not an owner", actor: coach, resource: teamR, allowed: false },
    { name: "registrar", actor: registrar, resource: teamR, allowed: false },
    { name: "teammate", actor: teammate, resource: teamR, allowed: false },
    { name: "parent of a teammate", actor: parent, resource: teamR, allowed: false },
  ],
  "person.profile.read": [
    {
      name: "self without club",
      actor: as({ personId: player }),
      resource: personResource(player, null),
      allowed: true,
    },
    {
      name: "parent of the person",
      actor: parent,
      resource: personResource(ward, club),
      allowed: true,
    },
    { name: "manager", actor: manager, resource: playerInTeam(), allowed: true },
    {
      name: "manager, protected person",
      actor: manager,
      resource: playerInTeam({ protected: true }),
      allowed: true,
    },
    {
      name: "coach of the person's group, protected",
      actor: coach,
      resource: playerInTeam({ protected: true }),
      allowed: true,
    },
    {
      name: "owner of the parent group, protected",
      actor: sectionOwner,
      resource: playerInTeam({ protected: true }),
      allowed: true,
    },
    { name: "teammate", actor: teammate, resource: playerInTeam(), allowed: true },
    { name: "parent of a teammate", actor: parent, resource: playerInTeam(), allowed: true },
    {
      name: "teammate, protected person",
      actor: teammate,
      resource: playerInTeam({ protected: true }),
      allowed: false,
    },
    {
      name: "club member outside the person's groups",
      actor: plainMember,
      resource: playerInTeam(),
      allowed: false,
    },
    {
      name: "relative of the person",
      actor: relative,
      resource: personResource(ward, club),
      allowed: false,
    },
    {
      name: "person not in the club",
      actor: manager,
      resource: personResource(player, club, { inClub: false }),
      allowed: false,
    },
    {
      name: "manager without club context",
      actor: manager,
      resource: personResource(player, null),
      allowed: false,
    },
    { name: "outsider", actor: outsider, resource: playerInTeam(), allowed: false },
  ],
  "person.profile.update": [
    {
      name: "self",
      actor: as({ personId: player }),
      resource: personResource(player, null),
      allowed: true,
    },
    { name: "parent", actor: parent, resource: personResource(ward, null), allowed: true },
    { name: "relative", actor: relative, resource: personResource(ward, null), allowed: false },
    { name: "manager", actor: manager, resource: playerInTeam(), allowed: false },
  ],
  "person.protection.set": [
    {
      name: "self, global flag",
      actor: as({ personId: player }),
      resource: personResource(player, null),
      allowed: true,
    },
    {
      name: "parent, global flag",
      actor: parent,
      resource: personResource(ward, null),
      allowed: true,
    },
    { name: "manager, club flag", actor: manager, resource: playerInTeam(), allowed: true },
    {
      name: "manager, global flag",
      actor: manager,
      resource: personResource(player, null),
      allowed: false,
    },
    { name: "coach, club flag", actor: coach, resource: playerInTeam(), allowed: false },
    {
      name: "relative, global flag",
      actor: relative,
      resource: personResource(ward, null),
      allowed: false,
    },
  ],
  "club.people.contact.edit": [
    { name: "the club's manager", actor: manager, resource: playerInTeam(), allowed: true },
    { name: "a registrar", actor: registrar, resource: playerInTeam(), allowed: true },
    { name: "a coach", actor: coach, resource: playerInTeam(), allowed: false },
    {
      name: "the person themselves (own endpoint instead)",
      actor: as({ personId: player }),
      resource: playerInTeam(),
      allowed: false,
    },
    {
      name: "a manager, no club",
      actor: manager,
      resource: personResource(player, null),
      allowed: false,
    },
    { name: "a stranger", actor: outsider, resource: playerInTeam(), allowed: false },
  ],
  "person.access_log.read": [
    {
      name: "self",
      actor: as({ personId: player }),
      resource: personResource(player, null),
      allowed: true,
    },
    { name: "a parent", actor: parent, resource: personResource(ward, null), allowed: true },
    { name: "a relative", actor: relative, resource: personResource(ward, null), allowed: false },
    { name: "the club's manager", actor: manager, resource: playerInTeam(), allowed: false },
    { name: "a registrar", actor: registrar, resource: playerInTeam(), allowed: false },
    { name: "a coach", actor: coach, resource: playerInTeam(), allowed: false },
    { name: "a stranger", actor: outsider, resource: personResource(ward, null), allowed: false },
  ],
  "person.guardians.read": [
    {
      name: "the ward",
      actor: as({ personId: ward }),
      resource: personResource(ward, null),
      allowed: true,
    },
    { name: "a parent", actor: parent, resource: personResource(ward, null), allowed: true },
    { name: "a relative", actor: relative, resource: personResource(ward, null), allowed: true },
    {
      name: "the club's manager",
      actor: manager,
      resource: personResource(ward, club),
      allowed: false,
    },
    { name: "a stranger", actor: outsider, resource: personResource(ward, null), allowed: false },
  ],
  "person.guardians.manage": [
    { name: "a parent", actor: parent, resource: personResource(ward, null), allowed: true },
    {
      name: "the ward themselves",
      actor: as({ personId: ward }),
      resource: personResource(ward, null),
      allowed: true,
    },
    { name: "a relative", actor: relative, resource: personResource(ward, null), allowed: false },
    {
      name: "a relative given act_on_behalf",
      actor: relativeActing,
      resource: personResource(ward, null),
      allowed: false,
    },
    {
      name: "a parent acting on behalf of the ward",
      actor: onBehalf,
      resource: personResource(ward, null),
      allowed: false,
    },
    {
      name: "the club's manager",
      actor: manager,
      resource: personResource(ward, club),
      allowed: false,
    },
  ],
  "person.merge": [
    { name: "a parent", actor: parent, resource: personResource(ward, null), allowed: true },
    {
      name: "the club's manager for a member",
      actor: manager,
      resource: playerInTeam(),
      allowed: true,
    },
    { name: "a registrar", actor: registrar, resource: playerInTeam(), allowed: false },
    { name: "a relative", actor: relative, resource: personResource(ward, null), allowed: false },
    {
      name: "another club's manager",
      actor: otherClubManager,
      resource: personResource(player, club, { inClub: false }),
      allowed: false,
    },
    {
      name: "a parent acting on behalf of the ward",
      actor: onBehalf,
      resource: personResource(ward, null),
      allowed: false,
    },
  ],
  "person.own_login.invite": [
    { name: "a parent", actor: parent, resource: personResource(ward, null), allowed: true },
    {
      name: "the club's registrar for a member",
      actor: registrar,
      resource: playerInTeam(),
      allowed: true,
    },
    {
      name: "the club's manager for a member (P1.15 A2: the registrar's work)",
      actor: manager,
      resource: playerInTeam(),
      allowed: false,
    },
    { name: "a coach", actor: coach, resource: playerInTeam(), allowed: false },
    { name: "a relative", actor: relative, resource: personResource(ward, null), allowed: false },
    {
      name: "a parent acting on behalf of the ward",
      actor: onBehalf,
      resource: personResource(ward, null),
      allowed: false,
    },
  ],
  "person.consents.read": [
    {
      name: "the person",
      actor: as({ ...member(), personId: player }),
      resource: playerInTeam(),
      allowed: true,
    },
    { name: "a parent", actor: parent, resource: personResource(ward, club), allowed: true },
    { name: "the club's registrar", actor: registrar, resource: playerInTeam(), allowed: true },
    { name: "the group's coach", actor: coach, resource: playerInTeam(), allowed: true },
    {
      name: "the parent group's owner",
      actor: sectionOwner,
      resource: playerInTeam(),
      allowed: true,
    },
    { name: "a teammate", actor: teammate, resource: playerInTeam(), allowed: false },
    { name: "a relative", actor: relative, resource: personResource(ward, club), allowed: false },
    { name: "the treasurer", actor: treasurer, resource: playerInTeam(), allowed: false },
    {
      name: "without a club",
      actor: registrar,
      resource: personResource(player, null),
      allowed: false,
    },
    {
      name: "another club's manager",
      actor: otherClubManager,
      resource: playerInTeam(),
      allowed: false,
    },
  ],
  "person.consents.manage": [
    {
      name: "the person",
      actor: as({ ...member(), personId: player }),
      resource: playerInTeam(),
      allowed: true,
    },
    { name: "a parent", actor: parent, resource: personResource(ward, club), allowed: true },
    {
      name: "a parent acting on behalf of the ward",
      actor: onBehalf,
      resource: personResource(ward, club),
      allowed: true,
    },
    { name: "the club's registrar", actor: registrar, resource: playerInTeam(), allowed: true },
    {
      name: "the club's manager (P1.15 A2: the registrar's work)",
      actor: manager,
      resource: playerInTeam(),
      allowed: false,
    },
    {
      name: "a relative with act_on_behalf",
      actor: relativeActing,
      resource: personResource(ward, club),
      allowed: false,
    },
    { name: "the group's coach", actor: coach, resource: playerInTeam(), allowed: false },
    { name: "a teammate", actor: teammate, resource: playerInTeam(), allowed: false },
    {
      name: "a registrar for a non-member",
      actor: registrar,
      resource: personResource(player, club, { inClub: false }),
      allowed: false,
    },
  ],
  "group.consents.read": [
    {
      name: "manager (P1.15 A2: the registrar's work)",
      actor: manager,
      resource: teamR,
      allowed: false,
    },
    { name: "registrar", actor: registrar, resource: teamR, allowed: true },
    { name: "owner of the parent group", actor: sectionOwner, resource: teamR, allowed: true },
    { name: "coach", actor: coach, resource: teamR, allowed: true },
    { name: "teammate", actor: teammate, resource: teamR, allowed: false },
    { name: "parent of a member", actor: parent, resource: teamR, allowed: false },
    { name: "club member outside the group", actor: plainMember, resource: teamR, allowed: false },
  ],
  "club.guardians.manage": [
    {
      name: "club manager (P1.15 A2: the registrar's work)",
      actor: manager,
      resource: clubR,
      allowed: false,
    },
    { name: "registrar", actor: registrar, resource: clubR, allowed: true },
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: false },
    { name: "a parent of a member", actor: parent, resource: clubR, allowed: false },
  ],
  "club.access_state.update": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: clubR, allowed: true },
    { name: "club manager", actor: manager, resource: clubR, allowed: false },
  ],
  // Questions about personal data (P3.31, ADR 0091).
  "club.privacy.cases.manage": [
    { name: "data protection contact", actor: privacyContact, resource: clubR, allowed: true },
    { name: "club manager (nobody appointed)", actor: manager, resource: clubR, allowed: true },
    { name: "chair", actor: chair, resource: clubR, allowed: true },
    { name: "registrar", actor: registrar, resource: clubR, allowed: false },
    { name: "plain member", actor: plainMember, resource: clubR, allowed: false },
    {
      name: "contact of another club",
      actor: otherPrivacyContact,
      resource: clubR,
      allowed: false,
    },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.privacy.assessments.write": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "data protection contact", actor: privacyContact, resource: clubR, allowed: true },
    { name: "chair", actor: chair, resource: clubR, allowed: true },
    { name: "registrar", actor: registrar, resource: clubR, allowed: false },
    { name: "plain member", actor: plainMember, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.privacy.assessments.advise": [
    { name: "data protection contact", actor: privacyContact, resource: clubR, allowed: true },
    { name: "club manager (decides)", actor: manager, resource: clubR, allowed: false },
    {
      name: "contact of another club",
      actor: otherPrivacyContact,
      resource: clubR,
      allowed: false,
    },
  ],
  "club.privacy.assessments.decide": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "chair", actor: chair, resource: clubR, allowed: true },
    { name: "treasurer (the board)", actor: treasurer, resource: clubR, allowed: true },
    {
      name: "data protection contact (advises)",
      actor: privacyContact,
      resource: clubR,
      allowed: false,
    },
    { name: "registrar", actor: registrar, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.privacy.cases.ask": [
    { name: "member", actor: plainMember, resource: clubR, allowed: true },
    { name: "guardian of a member", actor: parent, resource: clubR, allowed: true },
    {
      name: "outsider (the public form is theirs)",
      actor: outsider,
      resource: clubR,
      allowed: false,
    },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "privacy_case.handle": [
    { name: "whoever gets the case", actor: privacyContact, resource: caseR(), allowed: true },
    {
      name: "a contact who does not get it (it is about them)",
      actor: privacyContact,
      resource: caseR({ handlers: [uuidv7()] }),
      allowed: false,
    },
    {
      name: "a contact who asked it",
      actor: privacyContact,
      resource: caseR({ askedByPersonId: privacyContact.personId }),
      allowed: false,
    },
    {
      name: "a contact whom it is about",
      actor: privacyContact,
      resource: caseR({ subjectPersonId: privacyContact.personId }),
      allowed: false,
    },
    {
      name: "club manager while a contact has it",
      actor: manager,
      resource: caseR(),
      allowed: false,
    },
    { name: "plain member", actor: plainMember, resource: caseR(), allowed: false },
    { name: "outsider", actor: outsider, resource: caseR(), allowed: false },
  ],
  "privacy_case.follow": [
    {
      name: "the asker, about themselves",
      actor: plainMember,
      resource: caseR({
        askedByPersonId: plainMember.personId,
        subjectPersonId: plainMember.personId,
      }),
      allowed: true,
    },
    {
      name: "a guardian about the child they act for",
      actor: parent,
      resource: caseR({ askedByPersonId: parent.personId, subjectPersonId: ward }),
      allowed: true,
    },
    {
      name: "a guardian who is one no longer",
      actor: plainMember,
      resource: caseR({ askedByPersonId: plainMember.personId, subjectPersonId: ward }),
      allowed: false,
    },
    {
      name: "the guardian of a child who asked alone",
      actor: parent,
      resource: caseR({ askedByPersonId: ward, subjectPersonId: ward }),
      allowed: false,
    },
    { name: "whoever answers", actor: privacyContact, resource: caseR(), allowed: false },
    {
      name: "nobody follows an outsider's",
      actor: plainMember,
      resource: caseR({ askedByPersonId: null, subjectPersonId: null }),
      allowed: false,
    },
  ],
  "billing.plans.read": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
  ],
  "billing.subscription.read": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    {
      name: "treasurer",
      actor: as({ roles: [{ clubId: club, role: "treasurer" }] }),
      resource: clubR,
      allowed: true,
    },
    { name: "platform operator", actor: operatorWithoutGrant, resource: clubR, allowed: true },
    { name: "plain member", actor: plainMember, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "billing.subscription.manage": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: clubR, allowed: true },
    { name: "club manager", actor: manager, resource: clubR, allowed: false },
  ],
  "billing.subscription.change": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    {
      name: "treasurer",
      actor: as({ roles: [{ clubId: club, role: "treasurer" }] }),
      resource: clubR,
      allowed: false,
    },
    { name: "registrar", actor: registrar, resource: clubR, allowed: false },
    { name: "chair", actor: chair, resource: clubR, allowed: false },
    { name: "plain member", actor: plainMember, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "billing.account.manage": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    {
      name: "treasurer",
      actor: as({ roles: [{ clubId: club, role: "treasurer" }] }),
      resource: clubR,
      allowed: true,
    },
    { name: "registrar", actor: registrar, resource: clubR, allowed: false },
    { name: "plain member", actor: plainMember, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "billing.invoices.read": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    {
      name: "treasurer",
      actor: as({ roles: [{ clubId: club, role: "treasurer" }] }),
      resource: clubR,
      allowed: true,
    },
    { name: "platform operator", actor: operatorWithoutGrant, resource: clubR, allowed: true },
    { name: "registrar", actor: registrar, resource: clubR, allowed: false },
    { name: "chair", actor: chair, resource: clubR, allowed: false },
    { name: "plain member", actor: plainMember, resource: clubR, allowed: false },
  ],
  "club_types.read": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
  ],
  "club_types.manage": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
  ],
  "billing.plans.manage": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
  ],
  "billing.subscriptions.list": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
  ],
  "billing.invoices.list": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    {
      name: "treasurer",
      actor: as({ roles: [{ clubId: club, role: "treasurer" }] }),
      resource: platformR,
      allowed: false,
    },
  ],
  "billing.invoices.manage": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
  ],
  "club.create": [
    { name: "anyone (open or approval)", actor: outsider, resource: platformR, allowed: true },
    {
      name: "operator (operators_only)",
      actor: operatorWithoutGrant,
      resource: operatorsOnlyR,
      allowed: true,
    },
    {
      name: "club manager (operators_only)",
      actor: manager,
      resource: operatorsOnlyR,
      allowed: false,
    },
    {
      name: "outsider (operators_only)",
      actor: outsider,
      resource: operatorsOnlyR,
      allowed: false,
    },
  ],
  "club.creation.decide": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
  ],
  "person.history.read": [
    {
      name: "club manager (P1.15 A2: the registrar's work)",
      actor: manager,
      resource: playerInTeam(),
      allowed: false,
    },
    { name: "registrar", actor: registrar, resource: playerInTeam(), allowed: true },
    {
      name: "the person themselves",
      actor: as({ ...member(), personId: player }),
      resource: playerInTeam(),
      allowed: false,
    },
    { name: "a parent", actor: parent, resource: personResource(ward, club), allowed: false },
    { name: "the group's coach", actor: coach, resource: playerInTeam(), allowed: false },
    {
      name: "the parent group's owner",
      actor: sectionOwner,
      resource: playerInTeam(),
      allowed: false,
    },
    { name: "a relative", actor: relative, resource: personResource(ward, club), allowed: false },
    {
      name: "manager without clubId",
      actor: manager,
      resource: personResource(player, null),
      allowed: false,
    },
    {
      name: "manager, person never in the club",
      actor: manager,
      resource: personResource(player, club, { inClub: false }),
      allowed: false,
    },
    {
      name: "manager of another club",
      actor: otherClubManager,
      resource: playerInTeam(),
      allowed: false,
    },
  ],
  "group.history.read": [
    { name: "club manager", actor: manager, resource: teamR, allowed: true },
    { name: "registrar", actor: registrar, resource: teamR, allowed: true },
    { name: "owner of the parent group", actor: sectionOwner, resource: teamR, allowed: false },
    { name: "coach", actor: coach, resource: teamR, allowed: false },
    { name: "teammate", actor: teammate, resource: teamR, allowed: false },
  ],
  "activity.history.read": [
    { name: "club manager", actor: manager, resource: activityR, allowed: true },
    { name: "registrar", actor: registrar, resource: activityR, allowed: true },
    { name: "head coach", actor: coach, resource: activityR, allowed: false },
    { name: "owner of the parent group", actor: sectionOwner, resource: activityR, allowed: false },
    { name: "player", actor: teammate, resource: activityR, allowed: false },
  ],
  "event.history.read": [
    { name: "club manager", actor: manager, resource: eventR(), allowed: true },
    { name: "registrar", actor: registrar, resource: eventR(), allowed: true },
    { name: "organiser (head coach)", actor: coach, resource: eventR(), allowed: false },
    { name: "chair (club event organiser)", actor: chair, resource: clubEventR, allowed: false },
    { name: "parent", actor: parent, resource: eventR(), allowed: false },
  ],
  "club.history.read": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "registrar", actor: registrar, resource: clubR, allowed: false },
    { name: "chair", actor: chair, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.audit.read": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "registrar", actor: registrar, resource: clubR, allowed: false },
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: false },
    { name: "platform operator", actor: operatorWithoutGrant, resource: clubR, allowed: false },
  ],
  "club.profile_views.read": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "registrar", actor: registrar, resource: clubR, allowed: false },
    { name: "chair", actor: chair, resource: clubR, allowed: false },
    { name: "coach", actor: coach, resource: clubR, allowed: false },
    { name: "member", actor: plainMember, resource: clubR, allowed: false },
    { name: "platform operator", actor: operatorWithoutGrant, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.profile_views.configure": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "registrar", actor: registrar, resource: clubR, allowed: false },
    { name: "chair", actor: chair, resource: clubR, allowed: false },
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.waitlists.read": [
    { name: "manager", actor: manager, resource: clubR, allowed: true },
    { name: "registrar", actor: registrar, resource: clubR, allowed: true },
    { name: "group owner", actor: sectionOwner, resource: clubR, allowed: false },
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: false },
    { name: "member", actor: plainMember, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.join_requests.manage": [
    { name: "manager", actor: manager, resource: clubR, allowed: true },
    { name: "registrar", actor: registrar, resource: clubR, allowed: true },
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: false },
    { name: "coach", actor: coach, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.invitations.manage": [
    { name: "manager", actor: manager, resource: clubR, allowed: true },
    { name: "registrar", actor: registrar, resource: clubR, allowed: true },
    {
      name: "group owner (own groups, P1.15 A4)",
      actor: sectionOwner,
      resource: clubR,
      allowed: true,
    },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
    { name: "member", actor: plainMember, resource: clubR, allowed: false },
  ],
  "club.handover.respond": [
    { name: "successor", actor: successor, resource: handoverR, allowed: true },
    { name: "proposer", actor: proposer, resource: handoverR, allowed: true },
    { name: "another manager", actor: manager, resource: handoverR, allowed: false },
    { name: "outsider", actor: outsider, resource: handoverR, allowed: false },
  ],
  "club.managers.claim": [
    { name: "chair", actor: chair, resource: clubR, allowed: true },
    {
      name: "board member",
      actor: as({ ...member(), roles: [{ clubId: club, role: "board_member" }] }),
      resource: clubR,
      allowed: false,
    },
    { name: "member", actor: plainMember, resource: clubR, allowed: false },
  ],
  "club.managers.reassign": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: clubR, allowed: true },
    { name: "club manager", actor: manager, resource: clubR, allowed: false },
    { name: "chair", actor: chair, resource: clubR, allowed: false },
  ],
  "club.administrators.confirm_suspension": [
    { name: "another administrator", actor: manager, resource: suspensionR(3), allowed: true },
    {
      name: "the chair with two administrators",
      actor: chair,
      resource: suspensionR(2),
      allowed: true,
    },
    {
      name: "the chair with three administrators",
      actor: chair,
      resource: suspensionR(3),
      allowed: false,
    },
    {
      name: "an operator (they have ops.suspensions.confirm)",
      actor: operatorWithoutGrant,
      resource: suspensionR(2),
      allowed: false,
    },
    { name: "the target", actor: targetAdminActor, resource: suspensionR(3), allowed: false },
    {
      name: "the initiator",
      actor: manager,
      resource: suspensionR(3, manager.personId),
      allowed: false,
    },
    { name: "a registrar", actor: registrar, resource: suspensionR(3), allowed: false },
    { name: "outsider", actor: outsider, resource: suspensionR(2), allowed: false },
  ],
  "club.administrators.extend_grace": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: clubR, allowed: true },
    { name: "club manager", actor: manager, resource: clubR, allowed: false },
    { name: "chair", actor: chair, resource: clubR, allowed: false },
  ],
  "group.channels.create": [
    { name: "a player (children too)", actor: teammate, resource: teamR, allowed: true },
    { name: "the coach", actor: coach, resource: teamR, allowed: true },
    { name: "owner of the parent group", actor: sectionOwner, resource: teamR, allowed: true },
    { name: "archived group", actor: coach, resource: archivedTeamR, allowed: false },
    {
      name: "member of the club, not the group",
      actor: plainMember,
      resource: teamR,
      allowed: false,
    },
    { name: "guardian of a player", actor: parent, resource: teamR, allowed: false },
    { name: "acting on behalf of a ward", actor: onBehalf, resource: teamR, allowed: false },
    { name: "coach of another team", actor: otherTeamCoach, resource: teamR, allowed: false },
  ],
  "club.channels.create": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "chair", actor: chair, resource: clubR, allowed: true },
    { name: "registrar", actor: registrar, resource: clubR, allowed: false },
    { name: "coach", actor: coach, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.safeguarding.handle": [
    { name: "safeguarding officer", actor: safeguardingOfficer, resource: clubR, allowed: true },
    { name: "club manager", actor: manager, resource: clubR, allowed: false },
    { name: "chair", actor: chair, resource: clubR, allowed: false },
    { name: "coach", actor: coach, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.chats.direct": [
    { name: "member", actor: plainMember, resource: clubR, allowed: true },
    { name: "guardian of a member", actor: parent, resource: clubR, allowed: true },
    { name: "acting on behalf of a ward", actor: onBehalf, resource: clubR, allowed: false },
    { name: "outsider", actor: outsider, resource: clubR, allowed: false },
    {
      name: "operator without grant",
      actor: operatorWithoutGrant,
      resource: clubR,
      allowed: false,
    },
  ],
  "group.leaders.write": [
    { name: "someone in the group", actor: teammate, resource: teamR, allowed: true },
    { name: "a guardian of someone in it", actor: parent, resource: teamR, allowed: true },
    { name: "one of its leaders", actor: coach, resource: teamR, allowed: false },
    { name: "archived group", actor: teammate, resource: archivedTeamR, allowed: false },
    {
      name: "member of the club, not the group",
      actor: plainMember,
      resource: teamR,
      allowed: false,
    },
    { name: "club manager, not in the group", actor: manager, resource: teamR, allowed: false },
    { name: "acting on behalf of a ward", actor: onBehalf, resource: teamR, allowed: false },
    { name: "outsider", actor: outsider, resource: teamR, allowed: false },
  ],
  "chat.read": [
    {
      name: "someone's chat with the leaders: another in the group who manages its chats",
      actor: coach,
      resource: closedChatR({ leadersOfGroupId: team }),
      allowed: false,
    },
    {
      name: "member",
      actor: plainMember,
      resource: closedChatR({ membership: "active" }),
      allowed: true,
    },
    {
      name: "offered (protected)",
      actor: plainMember,
      resource: closedChatR({ membership: "offered" }),
      allowed: true,
    },
    {
      name: "open channel, someone of the group",
      actor: teammate,
      resource: chatR(),
      allowed: true,
    },
    {
      name: "guardian of a member (rule 6)",
      actor: parent,
      resource: closedChatR({ wardMembers: [ward] }),
      allowed: true,
    },
    {
      name: "the group's leader, children in it",
      actor: coach,
      resource: closedChatR({ hasChildren: true }),
      allowed: true,
    },
    {
      name: "manager of the group's channels",
      actor: coach,
      resource: closedChatR(),
      allowed: true,
    },
    { name: "club channel: club manager", actor: manager, resource: clubChannelR, allowed: true },
    {
      name: "closed channel, someone of the group",
      actor: teammate,
      resource: closedChatR(),
      allowed: false,
    },
    {
      name: "open channel, not of the group",
      actor: plainMember,
      resource: chatR(),
      allowed: false,
    },
    { name: "direct message of others", actor: coach, resource: directR(null), allowed: false },
    {
      name: "coach of another team",
      actor: otherTeamCoach,
      resource: closedChatR({ hasChildren: true }),
      allowed: false,
    },
    {
      name: "acting on behalf of a member",
      actor: onBehalf,
      resource: closedChatR({ membership: "active" }),
      allowed: false,
    },
  ],
  "chat.join": [
    {
      name: "open channel, someone of the group",
      actor: teammate,
      resource: chatR(),
      allowed: true,
    },
    {
      name: "accepting an offer",
      actor: plainMember,
      resource: closedChatR({ membership: "offered" }),
      allowed: true,
    },
    {
      name: "guardian of a member, closed channel",
      actor: parent,
      resource: closedChatR({ wardMembers: [ward] }),
      allowed: true,
    },
    {
      name: "the group's leader, children in it",
      actor: coach,
      resource: closedChatR({ hasChildren: true }),
      allowed: true,
    },
    {
      name: "already a member",
      actor: teammate,
      resource: chatR({ membership: "active" }),
      allowed: false,
    },
    {
      name: "closed channel, someone of the group",
      actor: teammate,
      resource: closedChatR(),
      allowed: false,
    },
    { name: "archived", actor: teammate, resource: chatR({ archived: true }), allowed: false },
    { name: "direct message", actor: coach, resource: directR(null), allowed: false },
    {
      name: "leader, no children in it",
      actor: memberChild,
      resource: closedChatR(),
      allowed: false,
    },
    { name: "acting on behalf of a ward", actor: onBehalf, resource: chatR(), allowed: false },
  ],
  "chat.post": [
    { name: "member", actor: teammate, resource: chatR({ membership: "active" }), allowed: true },
    {
      name: "direct message member",
      actor: plainMember,
      resource: directR("active"),
      allowed: true,
    },
    {
      name: "offered, not accepted",
      actor: plainMember,
      resource: chatR({ membership: "offered" }),
      allowed: false,
    },
    {
      name: "archived",
      actor: teammate,
      resource: chatR({ membership: "active", archived: true }),
      allowed: false,
    },
    { name: "not a member (open channel)", actor: teammate, resource: chatR(), allowed: false },
    {
      name: "guardian, not joined",
      actor: parent,
      resource: chatR({ wardMembers: [ward] }),
      allowed: false,
    },
    {
      name: "acting on behalf of a member",
      actor: onBehalf,
      resource: chatR({ membership: "active" }),
      allowed: false,
    },
  ],
  "chat.manage": [
    {
      name: "who writes to the leaders",
      actor: teammate,
      resource: closedChatR({
        membership: "active",
        createdByPersonId: teammate.personId,
        leadersOfGroupId: team,
      }),
      allowed: false,
    },
    {
      name: "a leader who is written to",
      actor: coach,
      resource: closedChatR({ membership: "active", leadersOfGroupId: team }),
      allowed: false,
    },
    {
      name: "creator in the chat",
      actor: teammate,
      resource: chatR({ membership: "active", createdByPersonId: teammate.personId }),
      allowed: true,
    },
    {
      name: "head coach (group.channels.manage)",
      actor: coach,
      resource: closedChatR(),
      allowed: true,
    },
    {
      name: "owner of the parent group",
      actor: sectionOwner,
      resource: closedChatR(),
      allowed: true,
    },
    { name: "club channel: club manager", actor: manager, resource: clubChannelR, allowed: true },
    {
      name: "creator who left",
      actor: teammate,
      resource: chatR({ createdByPersonId: teammate.personId }),
      allowed: false,
    },
    {
      name: "member, not creator",
      actor: teammate,
      resource: chatR({ membership: "active" }),
      allowed: false,
    },
    { name: "direct message", actor: coach, resource: directR("active"), allowed: false },
    { name: "club channel: coach", actor: coach, resource: clubChannelR, allowed: false },
    {
      name: "coach of another team",
      actor: otherTeamCoach,
      resource: closedChatR(),
      allowed: false,
    },
  ],
  "club.documents.read": [
    { name: "member", actor: plainMember, resource: clubR, allowed: true },
    { name: "guardian of a member", actor: parent, resource: clubR, allowed: true },
    { name: "outsider", actor: outsider, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.documents.manage": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "secretary", actor: secretary, resource: clubR, allowed: true },
    { name: "registrar", actor: registrar, resource: clubR, allowed: false },
    { name: "coach", actor: coach, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "group.documents.read": [
    { name: "member", actor: plainMember, resource: teamR, allowed: true },
    { name: "outsider", actor: outsider, resource: teamR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: teamR, allowed: false },
  ],
  "group.documents.manage": [
    { name: "head coach", actor: coach, resource: teamR, allowed: true },
    { name: "owner of the parent group", actor: sectionOwner, resource: teamR, allowed: true },
    { name: "club manager", actor: manager, resource: teamR, allowed: true },
    { name: "archived group", actor: coach, resource: archivedTeamR, allowed: false },
    { name: "physio", actor: physio, resource: teamR, allowed: false },
    { name: "teammate", actor: teammate, resource: teamR, allowed: false },
    { name: "coach of another team", actor: otherTeamCoach, resource: teamR, allowed: false },
  ],
  "folder.read": [
    { name: "in the audience", actor: teammate, resource: teamFolderR(), allowed: true },
    { name: "head coach outside it", actor: coach, resource: teamFolderR(false), allowed: true },
    { name: "secretary outside it", actor: secretary, resource: clubFolderR(false), allowed: true },
    {
      name: "member outside it",
      actor: plainMember,
      resource: clubFolderR(false),
      allowed: false,
    },
    { name: "teammate outside it", actor: teammate, resource: teamFolderR(false), allowed: false },
  ],
  "folder.manage": [
    { name: "head coach", actor: coach, resource: teamFolderR(), allowed: true },
    {
      name: "owner of the parent group",
      actor: sectionOwner,
      resource: teamFolderR(),
      allowed: true,
    },
    { name: "secretary: the club's", actor: secretary, resource: clubFolderR(), allowed: true },
    { name: "head coach: the club's", actor: coach, resource: clubFolderR(), allowed: false },
    { name: "teammate in the audience", actor: teammate, resource: teamFolderR(), allowed: false },
    {
      name: "acting on behalf of a ward",
      actor: onBehalf,
      resource: teamFolderR(),
      allowed: false,
    },
  ],
  "document.read": [
    { name: "in the audience", actor: parent, resource: teamDocumentR(), allowed: true },
    { name: "head coach outside it", actor: coach, resource: teamDocumentR(false), allowed: true },
    {
      name: "teammate outside it",
      actor: teammate,
      resource: teamDocumentR(false),
      allowed: false,
    },
    {
      name: "manager of another club",
      actor: otherClubManager,
      resource: teamDocumentR(false),
      allowed: false,
    },
  ],
  "document.manage": [
    { name: "head coach", actor: coach, resource: teamDocumentR(), allowed: true },
    { name: "club manager", actor: manager, resource: teamDocumentR(), allowed: true },
    {
      name: "teammate in the audience",
      actor: teammate,
      resource: teamDocumentR(),
      allowed: false,
    },
    {
      name: "coach of another team",
      actor: otherTeamCoach,
      resource: teamDocumentR(),
      allowed: false,
    },
  ],
  "club.governing_documents.manage": [
    { name: "secretary", actor: secretary, resource: clubR, allowed: true },
    { name: "club manager", actor: manager, resource: clubR, allowed: false },
    { name: "coach", actor: coach, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.governing_documents.adopt": [
    { name: "secretary", actor: secretary, resource: clubR, allowed: true },
    { name: "registrar", actor: registrar, resource: clubR, allowed: false },
    { name: "member", actor: plainMember, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.carpools.manage": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: true },
    { name: "coach", actor: coach, resource: clubR, allowed: false },
    { name: "member", actor: plainMember, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "group.expenses.attest": [
    { name: "head coach", actor: coach, resource: teamR, allowed: true },
    { name: "treasurer", actor: treasurer, resource: teamR, allowed: true },
    { name: "owner of the parent group", actor: sectionOwner, resource: teamR, allowed: true },
    { name: "physio", actor: physio, resource: teamR, allowed: false },
    { name: "teammate", actor: teammate, resource: teamR, allowed: false },
    { name: "coach of another team", actor: otherTeamCoach, resource: teamR, allowed: false },
  ],
  "club.expenses.attest": [
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: true },
    { name: "club manager", actor: manager, resource: clubR, allowed: false },
    { name: "head coach", actor: coach, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.expenses.read": [
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: true },
    { name: "head coach (a group's attester)", actor: coach, resource: clubR, allowed: true },
    { name: "member", actor: plainMember, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  // P3.9: the payers (the treasurer); the batches also by who reads the books.
  "club.expenses.pay": [
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: true },
    { name: "club manager", actor: manager, resource: clubR, allowed: false },
    { name: "auditor", actor: auditor, resource: clubR, allowed: false },
    { name: "head coach (a group's attester)", actor: coach, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.payout_batches.read": [
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: true },
    { name: "auditor", actor: auditor, resource: clubR, allowed: true },
    { name: "club manager (reads the books)", actor: manager, resource: clubR, allowed: true },
    { name: "head coach (a group's attester)", actor: coach, resource: clubR, allowed: false },
    { name: "member", actor: plainMember, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "group.duties.manage": [
    { name: "head coach", actor: coach, resource: teamR, allowed: true },
    { name: "club manager", actor: manager, resource: teamR, allowed: true },
    { name: "owner of the parent group", actor: sectionOwner, resource: teamR, allowed: true },
    { name: "physio", actor: physio, resource: teamR, allowed: false },
    { name: "teammate", actor: teammate, resource: teamR, allowed: false },
    { name: "coach of another team", actor: otherTeamCoach, resource: teamR, allowed: false },
  ],
  "group.sizes.read": [
    { name: "head coach", actor: coach, resource: teamR, allowed: true },
    { name: "club manager", actor: manager, resource: teamR, allowed: true },
    { name: "owner of the parent group", actor: sectionOwner, resource: teamR, allowed: true },
    { name: "physio", actor: physio, resource: teamR, allowed: false },
    { name: "teammate", actor: teammate, resource: teamR, allowed: false },
    { name: "coach of another team", actor: otherTeamCoach, resource: teamR, allowed: false },
  ],
  // P3.4: the team's leaders and owners; no club-wide list (not the club manager).
  "group.dietary.read": [
    { name: "head coach", actor: coach, resource: teamR, allowed: true },
    { name: "owner of the parent group", actor: sectionOwner, resource: teamR, allowed: true },
    { name: "club manager", actor: manager, resource: teamR, allowed: false },
    { name: "physio", actor: physio, resource: teamR, allowed: false },
    { name: "teammate", actor: teammate, resource: teamR, allowed: false },
    { name: "coach of another team", actor: otherTeamCoach, resource: teamR, allowed: false },
  ],
  "group.jersey_numbers.manage": [
    { name: "head coach", actor: coach, resource: teamR, allowed: true },
    { name: "owner of the parent group", actor: sectionOwner, resource: teamR, allowed: true },
    { name: "physio", actor: physio, resource: teamR, allowed: false },
    { name: "teammate", actor: teammate, resource: teamR, allowed: false },
    { name: "coach of another team", actor: otherTeamCoach, resource: teamR, allowed: false },
  ],
  "club.accounting.read": [
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: true },
    { name: "auditor", actor: auditor, resource: clubR, allowed: true },
    { name: "chair", actor: chair, resource: clubR, allowed: true },
    { name: "registrar", actor: registrar, resource: clubR, allowed: false },
    { name: "head coach", actor: coach, resource: clubR, allowed: false },
    { name: "plain member", actor: plainMember, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.accounting.manage": [
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: true },
    { name: "auditor", actor: auditor, resource: clubR, allowed: false },
    { name: "club manager", actor: manager, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.accounting.close": [
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: true },
    { name: "auditor", actor: auditor, resource: clubR, allowed: false },
    { name: "chair", actor: chair, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.accounting.sign_reopening": [
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: true },
    { name: "auditor", actor: auditor, resource: clubR, allowed: true },
    { name: "chair", actor: chair, resource: clubR, allowed: true },
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "registrar", actor: registrar, resource: clubR, allowed: false },
    { name: "plain member", actor: plainMember, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.accounting.audit": [
    { name: "auditor", actor: auditor, resource: clubR, allowed: true },
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: false },
    { name: "chair", actor: chair, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.payments.read": [
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: true },
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "head coach", actor: coach, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.payments.manage": [
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: true },
    { name: "club manager", actor: manager, resource: clubR, allowed: false },
    { name: "plain member", actor: plainMember, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "payment.pay": [
    { name: "parent (act_on_behalf)", actor: parent, resource: wardRequestR(null), allowed: true },
    { name: "acting for the ward", actor: onBehalf, resource: wardRequestR(null), allowed: true },
    {
      name: "the named payer",
      actor: plainMember,
      resource: wardRequestR(plainMember.personId),
      allowed: true,
    },
    {
      name: "relative without the right",
      actor: relative,
      resource: wardRequestR(null),
      allowed: false,
    },
    { name: "treasurer", actor: treasurer, resource: wardRequestR(null), allowed: false },
    { name: "outsider", actor: outsider, resource: wardRequestR(null), allowed: false },
  ],
  "payment.read": [
    { name: "parent (act_on_behalf)", actor: parent, resource: wardPaymentR, allowed: true },
    {
      name: "the person themself",
      actor: plainMember,
      resource: ownPaymentR(plainMember.personId),
      allowed: true,
    },
    { name: "treasurer", actor: treasurer, resource: wardPaymentR, allowed: true },
    { name: "club manager", actor: manager, resource: wardPaymentR, allowed: true },
    { name: "teammate", actor: teammate, resource: wardPaymentR, allowed: false },
    { name: "relative without the right", actor: relative, resource: wardPaymentR, allowed: false },
    {
      name: "manager of another club",
      actor: otherClubManager,
      resource: wardPaymentR,
      allowed: false,
    },
  ],
  "club.fees.read": [
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: true },
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "registrar", actor: registrar, resource: clubR, allowed: true },
    { name: "head coach", actor: coach, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.fees.manage": [
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: true },
    { name: "club manager", actor: manager, resource: clubR, allowed: false },
    { name: "registrar", actor: registrar, resource: clubR, allowed: false },
    { name: "parent", actor: parent, resource: clubR, allowed: false },
  ],
  "club.sponsors.read": [
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: true },
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "head coach", actor: coach, resource: clubR, allowed: false },
    { name: "parent", actor: parent, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.sponsors.manage": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: false },
    { name: "head coach", actor: coach, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "group.fees.read": [
    { name: "coach given the fee view", actor: feeCoach, resource: teamR, allowed: true },
    { name: "head coach (in the template)", actor: coach, resource: teamR, allowed: true },
    { name: "owner of the parent group", actor: sectionOwner, resource: teamR, allowed: false },
    { name: "teammate", actor: teammate, resource: teamR, allowed: false },
  ],
  "group.member_questions.answer": [
    { name: "head coach", actor: coach, resource: teamR, allowed: true },
    {
      name: "leader of its section",
      actor: sectionLeader,
      resource: teamInSectionR,
      allowed: true,
    },
    {
      name: "leader who does not read the attendance",
      actor: feeCoach,
      resource: teamR,
      allowed: false,
    },
    { name: "registrar, who leads nobody", actor: registrar, resource: teamR, allowed: false },
    { name: "treasurer", actor: treasurer, resource: teamR, allowed: false },
    { name: "club manager", actor: manager, resource: teamR, allowed: false },
    { name: "leader of another team", actor: otherTeamCoach, resource: teamR, allowed: false },
    { name: "player", actor: teammate, resource: teamR, allowed: false },
    { name: "parent on behalf of a child", actor: onBehalf, resource: teamR, allowed: false },
  ],
  "person.fee_payer.manage": [
    { name: "parent", actor: parent, resource: personResource(ward, club), allowed: true },
    { name: "treasurer", actor: treasurer, resource: personResource(player, club), allowed: true },
    {
      name: "treasurer, person not in the club",
      actor: treasurer,
      resource: personResource(player, club, { inClub: false }),
      allowed: false,
    },
    {
      name: "parent without a club",
      actor: parent,
      resource: personResource(ward, null),
      allowed: false,
    },
    {
      name: "relative without the right",
      actor: relative,
      resource: personResource(ward, club),
      allowed: false,
    },
    {
      name: "club manager",
      actor: manager,
      resource: personResource(player, club),
      allowed: false,
    },
  ],
  "invoice.read": [
    { name: "parent of the person on it", actor: parent, resource: wardInvoiceR, allowed: true },
    {
      name: "the payer",
      actor: plainMember,
      resource: parentInvoiceR(plainMember.personId),
      allowed: true,
    },
    { name: "treasurer", actor: treasurer, resource: wardInvoiceR, allowed: true },
    { name: "registrar", actor: registrar, resource: wardInvoiceR, allowed: true },
    { name: "teammate", actor: teammate, resource: wardInvoiceR, allowed: false },
    { name: "relative without the right", actor: relative, resource: wardInvoiceR, allowed: false },
    { name: "head coach", actor: coach, resource: wardInvoiceR, allowed: false },
    {
      name: "manager of another club",
      actor: otherClubManager,
      resource: wardInvoiceR,
      allowed: false,
    },
  ],
  "club.sizes.read": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "head coach", actor: coach, resource: clubR, allowed: false },
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.people.pictures.remove": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "registrar", actor: registrar, resource: clubR, allowed: true },
    { name: "head coach", actor: coach, resource: clubR, allowed: false },
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "group.people.pictures.remove": [
    { name: "head coach", actor: coach, resource: teamR, allowed: true },
    { name: "registrar", actor: registrar, resource: teamR, allowed: true },
    { name: "owner of the parent group", actor: sectionOwner, resource: teamR, allowed: true },
    { name: "physio", actor: physio, resource: teamR, allowed: false },
    { name: "teammate", actor: teammate, resource: teamR, allowed: false },
    { name: "coach of another team", actor: otherTeamCoach, resource: teamR, allowed: false },
  ],
  "club.duties.manage": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "head coach", actor: coach, resource: clubR, allowed: false },
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.duty_types.manage": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "head coach", actor: coach, resource: clubR, allowed: false },
    { name: "member", actor: plainMember, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.duties.read": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "head coach (plans the group's shifts)", actor: coach, resource: clubR, allowed: true },
    { name: "member", actor: plainMember, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.announcements.send": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "secretary", actor: secretary, resource: clubR, allowed: true },
    { name: "communications", actor: communications, resource: clubR, allowed: true },
    { name: "registrar", actor: registrar, resource: clubR, allowed: false },
    { name: "coach", actor: coach, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "group.announcements.send": [
    { name: "head coach", actor: coach, resource: teamR, allowed: true },
    { name: "owner of the parent group", actor: sectionOwner, resource: teamR, allowed: true },
    { name: "club manager", actor: manager, resource: teamR, allowed: true },
    { name: "archived group", actor: coach, resource: archivedTeamR, allowed: false },
    { name: "physio", actor: physio, resource: teamR, allowed: false },
    { name: "teammate", actor: teammate, resource: teamR, allowed: false },
    { name: "coach of another team", actor: otherTeamCoach, resource: teamR, allowed: false },
  ],
  "group.announcements.read": [
    { name: "member", actor: plainMember, resource: teamR, allowed: true },
    { name: "outsider", actor: outsider, resource: teamR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: teamR, allowed: false },
  ],
  "announcement.read": [
    { name: "in the audience", actor: parent, resource: teamAnnouncementR(), allowed: true },
    {
      name: "head coach outside it",
      actor: coach,
      resource: teamAnnouncementR(false),
      allowed: true,
    },
    {
      name: "teammate outside it",
      actor: teammate,
      resource: teamAnnouncementR(false),
      allowed: false,
    },
    {
      name: "member outside a club one",
      actor: plainMember,
      resource: clubAnnouncementR(false),
      allowed: false,
    },
    {
      name: "manager of another club",
      actor: otherClubManager,
      resource: teamAnnouncementR(false),
      allowed: false,
    },
  ],
  "announcement.manage": [
    { name: "head coach", actor: coach, resource: teamAnnouncementR(), allowed: true },
    { name: "club manager", actor: manager, resource: clubAnnouncementR(), allowed: true },
    {
      name: "its writer",
      actor: teammate,
      resource: teamAnnouncementR(true, teammate.personId),
      allowed: true,
    },
    {
      name: "teammate in the audience",
      actor: teammate,
      resource: teamAnnouncementR(),
      allowed: false,
    },
    { name: "head coach: the club's", actor: coach, resource: clubAnnouncementR(), allowed: false },
    {
      name: "acting on behalf of a ward",
      actor: onBehalf,
      resource: teamAnnouncementR(),
      allowed: false,
    },
  ],
  "ops.backup.read": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
    { name: "outsider", actor: outsider, resource: platformR, allowed: false },
  ],
  "ops.shared_content.review": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
    { name: "outsider", actor: outsider, resource: platformR, allowed: false },
  ],
  "ops.applets.review": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
    { name: "outsider", actor: outsider, resource: platformR, allowed: false },
  ],
  "group.automations.manage": [
    { name: "head coach", actor: coach, resource: teamR, allowed: true },
    { name: "team manager", actor: teamManager, resource: teamR, allowed: true },
    { name: "club manager", actor: manager, resource: teamR, allowed: true },
    { name: "teammate", actor: teammate, resource: teamR, allowed: false },
    { name: "coach of another team", actor: otherTeamCoach, resource: teamR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: teamR, allowed: false },
  ],
  "club.automations.manage": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "registrar", actor: registrar, resource: clubR, allowed: false },
    // Installs the cash desk reminders (issue #39), within their own area.
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: true },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.watches.read": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: true },
    { name: "registrar", actor: registrar, resource: clubR, allowed: false },
    { name: "head coach", actor: coach, resource: clubR, allowed: false },
    { name: "member", actor: plainMember, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.watches.manage": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "treasurer (reads only)", actor: treasurer, resource: clubR, allowed: false },
    { name: "registrar", actor: registrar, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "ops.anti_abuse.manage": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
    { name: "outsider", actor: outsider, resource: platformR, allowed: false },
  ],
  "ops.hosting.manage": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
    { name: "outsider", actor: outsider, resource: platformR, allowed: false },
  ],
  "ops.costs.manage": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "treasurer", actor: treasurer, resource: platformR, allowed: false },
    { name: "outsider", actor: outsider, resource: platformR, allowed: false },
  ],
  "ops.storage.manage": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
    { name: "outsider", actor: outsider, resource: platformR, allowed: false },
  ],
  "ops.club_creation.manage": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
    { name: "outsider", actor: outsider, resource: platformR, allowed: false },
  ],
  "ops.features.manage": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
    { name: "outsider", actor: outsider, resource: platformR, allowed: false },
  ],
  "ops.secrets.manage": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
    { name: "outsider", actor: outsider, resource: platformR, allowed: false },
  ],
  "ops.sources.manage": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
    { name: "outsider", actor: outsider, resource: platformR, allowed: false },
  ],
  "ops.plugins.manage": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
    { name: "outsider", actor: outsider, resource: platformR, allowed: false },
  ],
  "club.plugins.manage": [
    { name: "club manager (MFA)", actor: manager, resource: clubR, allowed: true },
    { name: "registrar", actor: registrar, resource: clubR, allowed: false },
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.grants.read": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "registrar", actor: registrar, resource: clubR, allowed: true },
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: true },
    { name: "head coach", actor: coach, resource: clubR, allowed: false },
    { name: "member", actor: plainMember, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.grants.report": [
    { name: "registrar", actor: registrar, resource: clubR, allowed: true },
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: true },
    { name: "club manager (reads only)", actor: manager, resource: clubR, allowed: false },
    { name: "head coach", actor: coach, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.background_checks.manage": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "registrar", actor: registrar, resource: clubR, allowed: true },
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: false },
    { name: "head coach", actor: coach, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.background_checks.read": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "registrar", actor: registrar, resource: clubR, allowed: true },
    { name: "safeguarding officer", actor: safeguardingOfficer, resource: clubR, allowed: true },
    { name: "head coach", actor: coach, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.background_checks.verify": [
    { name: "registrar", actor: registrar, resource: clubR, allowed: true },
    { name: "safeguarding officer", actor: safeguardingOfficer, resource: clubR, allowed: true },
    { name: "club manager (follows up only)", actor: manager, resource: clubR, allowed: false },
    { name: "head coach", actor: coach, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  // P2.9 (ADR 0054): programmes and templates.
  "club.programmes.manage": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "head coach", actor: coach, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.programmes.use": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "head coach (plans a group)", actor: coach, resource: clubR, allowed: true },
    { name: "player", actor: teammate, resource: clubR, allowed: false },
    { name: "registrar", actor: registrar, resource: clubR, allowed: false },
  ],
  "programme.read": [
    { name: "player of its group", actor: teammate, resource: programmeR, allowed: true },
    {
      name: "relative who sees the schedule",
      actor: relative,
      resource: programmeR,
      allowed: true,
    },
    { name: "manager", actor: manager, resource: programmeR, allowed: true },
    { name: "member of another group", actor: plainMember, resource: programmeR, allowed: false },
    { name: "outsider", actor: outsider, resource: programmeR, allowed: false },
  ],
  "programme.manage": [
    { name: "head coach of its group", actor: coach, resource: programmeR, allowed: true },
    { name: "manager", actor: manager, resource: jointProgrammeR, allowed: true },
    {
      name: "head coach of one of two groups",
      actor: coach,
      resource: jointProgrammeR,
      allowed: false,
    },
    { name: "player", actor: teammate, resource: programmeR, allowed: false },
    { name: "acting for a ward", actor: onBehalf, resource: programmeR, allowed: false },
  ],
  "programme_template.manage": [
    { name: "head coach, the group's", actor: coach, resource: groupTemplateR, allowed: true },
    { name: "manager, the club's", actor: manager, resource: clubTemplateR, allowed: true },
    { name: "head coach, the club's", actor: coach, resource: clubTemplateR, allowed: false },
    {
      name: "coach of another team",
      actor: otherTeamCoach,
      resource: groupTemplateR,
      allowed: false,
    },
    { name: "player", actor: teammate, resource: groupTemplateR, allowed: false },
  ],
  "group.cash_desk.read": [
    { name: "head coach", actor: coach, resource: deskR(), allowed: true },
    { name: "team manager", actor: teamManager, resource: deskR(), allowed: true },
    { name: "chair (the club's readers)", actor: chair, resource: deskR(), allowed: true },
    { name: "treasurer", actor: treasurer, resource: deskR(), allowed: true },
    { name: "teammate", actor: teammate, resource: deskR(), allowed: false },
    { name: "parent", actor: parent, resource: deskR(true), allowed: false },
    { name: "coach of another team", actor: otherTeamCoach, resource: deskR(), allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: deskR(), allowed: false },
  ],
  "group.cash_desk.manage": [
    { name: "team manager", actor: teamManager, resource: deskR(), allowed: true },
    { name: "treasurer", actor: treasurer, resource: deskR(), allowed: true },
    { name: "head coach", actor: coach, resource: deskR(), allowed: false },
    { name: "chair", actor: chair, resource: deskR(), allowed: false },
    { name: "owner of the parent group", actor: sectionOwner, resource: deskR(), allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: deskR(), allowed: false },
  ],
  "club.cash_desks.read": [
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: true },
    { name: "auditor", actor: auditor, resource: clubR, allowed: true },
    { name: "chair", actor: chair, resource: clubR, allowed: true },
    { name: "team manager", actor: teamManager, resource: clubR, allowed: false },
    { name: "member", actor: plainMember, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "group.playing_time.manage": [
    { name: "head coach", actor: coach, resource: teamR, allowed: true },
    { name: "assistant coach", actor: assistantCoach, resource: teamR, allowed: true },
    { name: "club manager", actor: manager, resource: teamR, allowed: false },
    { name: "owner of the parent group", actor: sectionOwner, resource: teamR, allowed: false },
    { name: "team manager", actor: teamManager, resource: teamR, allowed: false },
    { name: "other leader", actor: otherLeader, resource: teamR, allowed: false },
    { name: "parent", actor: parent, resource: teamR, allowed: false },
    { name: "player", actor: teammate, resource: teamR, allowed: false },
    { name: "coach on a ward's behalf", actor: onBehalf, resource: teamR, allowed: false },
    { name: "coach of another team", actor: otherTeamCoach, resource: teamR, allowed: false },
  ],
  "group.match_formats.choose": [
    { name: "head coach", actor: coach, resource: teamR, allowed: true },
    { name: "assistant coach", actor: assistantCoach, resource: teamR, allowed: true },
    { name: "club manager", actor: manager, resource: teamR, allowed: true },
    { name: "owner of the parent group", actor: sectionOwner, resource: teamR, allowed: true },
    { name: "team manager", actor: teamManager, resource: teamR, allowed: false },
    { name: "other leader", actor: otherLeader, resource: teamR, allowed: false },
    { name: "parent", actor: parent, resource: teamR, allowed: false },
    { name: "player", actor: teammate, resource: teamR, allowed: false },
    { name: "coach on a ward's behalf", actor: onBehalf, resource: teamR, allowed: false },
    { name: "coach of another team", actor: otherTeamCoach, resource: teamR, allowed: false },
  ],
  "group.match_score.record": [
    { name: "head coach", actor: coach, resource: teamR, allowed: true },
    { name: "assistant coach", actor: assistantCoach, resource: teamR, allowed: true },
    { name: "club manager", actor: manager, resource: teamR, allowed: false },
    { name: "owner of the parent group", actor: sectionOwner, resource: teamR, allowed: false },
    { name: "team manager", actor: teamManager, resource: teamR, allowed: true },
    { name: "other leader", actor: otherLeader, resource: teamR, allowed: false },
    { name: "parent", actor: parent, resource: teamR, allowed: false },
    { name: "player", actor: teammate, resource: teamR, allowed: false },
    { name: "coach on a ward's behalf", actor: onBehalf, resource: teamR, allowed: false },
    { name: "coach of another team", actor: otherTeamCoach, resource: teamR, allowed: false },
  ],
  "activity.match.use": [
    { name: "head coach", actor: coach, resource: activityR, allowed: true },
    { name: "assistant coach", actor: assistantCoach, resource: activityR, allowed: true },
    {
      name: "coach of the other group",
      actor: otherTeamCoach,
      resource: jointActivityR,
      allowed: true,
    },
    { name: "club manager", actor: manager, resource: activityR, allowed: false },
    { name: "owner of the parent group", actor: sectionOwner, resource: activityR, allowed: false },
    { name: "team manager", actor: teamManager, resource: activityR, allowed: true },
    { name: "other leader", actor: otherLeader, resource: activityR, allowed: false },
    { name: "parent", actor: parent, resource: activityR, allowed: false },
    { name: "player", actor: teammate, resource: activityR, allowed: false },
    { name: "coach on a ward's behalf", actor: onBehalf, resource: activityR, allowed: false },
  ],
  "club.match_formats.read": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "head coach", actor: coach, resource: clubR, allowed: true },
    { name: "team manager", actor: teamManager, resource: clubR, allowed: true },
    { name: "player", actor: teammate, resource: clubR, allowed: false },
    { name: "parent", actor: parent, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.match_formats.manage": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "head coach", actor: coach, resource: clubR, allowed: false },
    { name: "registrar", actor: registrar, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.activity_profiles.read": [
    { name: "member", actor: plainMember, resource: clubR, allowed: true },
    { name: "guardian of a member", actor: relative, resource: clubR, allowed: true },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.activity_profiles.manage": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "head coach", actor: coach, resource: clubR, allowed: false },
    { name: "registrar", actor: registrar, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.budget.read": [
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: true },
    { name: "auditor", actor: auditor, resource: clubR, allowed: true },
    { name: "chair", actor: chair, resource: clubR, allowed: true },
    { name: "club manager", actor: manager, resource: clubR, allowed: false },
    { name: "team manager", actor: teamManager, resource: clubR, allowed: false },
    { name: "member", actor: plainMember, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.budget.manage": [
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: true },
    { name: "auditor", actor: auditor, resource: clubR, allowed: false },
    { name: "chair", actor: chair, resource: clubR, allowed: false },
    { name: "team manager", actor: teamManager, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.money_flow.read": [
    { name: "member", actor: plainMember, resource: clubR, allowed: true },
    { name: "a child's own account", actor: memberChild, resource: clubR, allowed: true },
    { name: "parent", actor: parent, resource: clubR, allowed: true },
    { name: "parent for the child", actor: onBehalf, resource: clubR, allowed: true },
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: true },
    { name: "outsider", actor: outsider, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "group.budget.read": [
    { name: "head coach (reads the desk)", actor: coach, resource: teamR, allowed: true },
    { name: "team manager", actor: teamManager, resource: teamR, allowed: true },
    { name: "chair (the club's readers)", actor: chair, resource: teamR, allowed: true },
    { name: "treasurer, a collection", actor: treasurer, resource: collectionR, allowed: true },
    {
      name: "collection leader (no insight through a collection)",
      actor: collectionLeader,
      resource: collectionR,
      allowed: false,
    },
    { name: "teammate", actor: teammate, resource: teamR, allowed: false },
    { name: "coach of another team", actor: otherTeamCoach, resource: teamR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: teamR, allowed: false },
  ],
  "group.budget.manage": [
    { name: "team manager (keeps the desk)", actor: teamManager, resource: teamR, allowed: true },
    { name: "treasurer", actor: treasurer, resource: teamR, allowed: true },
    { name: "treasurer, a collection", actor: treasurer, resource: collectionR, allowed: false },
    { name: "head coach", actor: coach, resource: teamR, allowed: false },
    { name: "chair", actor: chair, resource: teamR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: teamR, allowed: false },
  ],
  // Facility booking (P3.15, ADR 0079).
  "club.facilities.manage": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: false },
    { name: "head coach", actor: coach, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.bookings.decide": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "head coach", actor: coach, resource: clubR, allowed: false },
    { name: "member", actor: plainMember, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.bookings.read": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "head coach", actor: coach, resource: clubR, allowed: false },
    { name: "member", actor: plainMember, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.bookings.rent": [
    { name: "member", actor: plainMember, resource: clubR, allowed: true },
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "parent who is no member", actor: parent, resource: clubR, allowed: false },
    { name: "guardian acting for a ward", actor: onBehalf, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.public_posts.publish": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "coach", actor: coach, resource: clubR, allowed: false },
    { name: "plain member", actor: plainMember, resource: clubR, allowed: false },
    { name: "acting for a ward", actor: onBehalf, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "group.public_posts.publish": [
    { name: "head coach", actor: coach, resource: teamR, allowed: true },
    { name: "assistant coach", actor: assistantCoach, resource: teamR, allowed: true },
    { name: "owner of the parent group", actor: sectionOwner, resource: teamR, allowed: true },
    { name: "club manager", actor: manager, resource: teamR, allowed: true },
    { name: "teammate", actor: teammate, resource: teamR, allowed: false },
    { name: "parent of a member", actor: parent, resource: teamR, allowed: false },
    { name: "coach of another team", actor: otherTeamCoach, resource: teamR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: teamR, allowed: false },
  ],
  "group.public_posts.write": [
    { name: "head coach", actor: coach, resource: teamR, allowed: true },
    { name: "a member of the team", actor: actorOf(writerSet), resource: teamR, allowed: true },
    { name: "club manager", actor: manager, resource: teamR, allowed: true },
    { name: "parent of a member", actor: parent, resource: teamR, allowed: false },
    { name: "a member outside the team", actor: plainMember, resource: teamR, allowed: false },
    { name: "coach of another team", actor: otherTeamCoach, resource: teamR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: teamR, allowed: false },
  ],
  "public_post.read": [
    { name: "the writer", actor: actorOf(writerSet), resource: teamPostR, allowed: true },
    { name: "the team's coach", actor: coach, resource: teamPostR, allowed: true },
    { name: "a young writer's parent", actor: parent, resource: wardsPostR, allowed: true },
    { name: "a young writer's relative", actor: relative, resource: wardsPostR, allowed: false },
    { name: "another member of the team", actor: teammate, resource: teamPostR, allowed: false },
    { name: "coach, the club's news", actor: coach, resource: newsPostR, allowed: false },
    { name: "coach of another team", actor: otherTeamCoach, resource: teamPostR, allowed: false },
    {
      name: "manager of another club",
      actor: otherClubManager,
      resource: newsPostR,
      allowed: false,
    },
  ],
  "post.read": [
    { name: "a reader", actor: teammate, resource: readTeamOnlyR, allowed: true },
    {
      name: "somebody in the club, for everyone",
      actor: teammate,
      resource: { ...teamPostR, readable: true } satisfies Resource,
      allowed: true,
    },
    // Anybody reads it on the public page; the blog inside the club is for those in it.
    { name: "of another club, for everyone", actor: teammate, resource: newsPostR, allowed: false },
    { name: "the writer", actor: actorOf(writerSet), resource: teamOnlyR, allowed: true },
    { name: "the team's coach", actor: coach, resource: teamOnlyR, allowed: true },
    { name: "club manager, reported", actor: manager, resource: reportedTeamOnlyR, allowed: true },
    { name: "club manager, the team's own", actor: manager, resource: teamOnlyR, allowed: false },
    { name: "club manager, the section's", actor: manager, resource: sectionPostR, allowed: true },
    {
      name: "the section's leader, the section's",
      actor: actorOf(sectionLeaderSet),
      resource: sectionPostR,
      allowed: true,
    },
    {
      name: "the section's leader, the team's own",
      actor: actorOf(sectionLeaderSet),
      resource: teamOnlyR,
      allowed: false,
    },
    { name: "somebody it is not for", actor: teammate, resource: teamOnlyR, allowed: false },
    { name: "coach of another team", actor: otherTeamCoach, resource: teamOnlyR, allowed: false },
    {
      name: "manager of another club",
      actor: otherClubManager,
      resource: reportedTeamOnlyR,
      allowed: false,
    },
  ],
  "public_post.write": [
    { name: "club manager, the team's own", actor: manager, resource: teamOnlyR, allowed: false },
    { name: "the writer", actor: actorOf(writerSet), resource: teamPostR, allowed: true },
    { name: "the team's coach", actor: coach, resource: teamPostR, allowed: true },
    {
      name: "a writer who has left the team",
      actor: actorOf(formerWriterSet),
      resource: formerWritersPostR,
      allowed: false,
    },
    { name: "a young writer's parent", actor: parent, resource: wardsPostR, allowed: false },
    { name: "another member of the team", actor: teammate, resource: teamPostR, allowed: false },
    { name: "coach of another team", actor: otherTeamCoach, resource: teamPostR, allowed: false },
  ],
  "public_post.approve": [
    { name: "club manager, the team's own", actor: manager, resource: teamOnlyR, allowed: false },
    { name: "club manager, reported", actor: manager, resource: reportedTeamOnlyR, allowed: true },
    { name: "the team's coach", actor: coach, resource: teamPostR, allowed: true },
    { name: "club manager, the club's news", actor: manager, resource: newsPostR, allowed: true },
    { name: "the writer", actor: actorOf(writerSet), resource: teamPostR, allowed: false },
    { name: "coach, the club's news", actor: coach, resource: newsPostR, allowed: false },
    {
      name: "assistant coach of the team",
      actor: assistantCoach,
      resource: teamPostR,
      allowed: true,
    },
    { name: "coach of another team", actor: otherTeamCoach, resource: teamPostR, allowed: false },
    {
      name: "manager of another club",
      actor: otherClubManager,
      resource: teamPostR,
      allowed: false,
    },
  ],
  "public_post.withdraw": [
    { name: "a reader", actor: teammate, resource: readTeamOnlyR, allowed: false },
    { name: "the writer", actor: actorOf(writerSet), resource: teamPostR, allowed: true },
    {
      name: "a writer who has left the team",
      actor: actorOf(formerWriterSet),
      resource: formerWritersPostR,
      allowed: true,
    },
    { name: "a young writer's parent", actor: parent, resource: wardsPostR, allowed: true },
    { name: "a young writer's relative", actor: relative, resource: wardsPostR, allowed: false },
    { name: "the team's coach", actor: coach, resource: teamPostR, allowed: true },
    { name: "another member of the team", actor: teammate, resource: teamPostR, allowed: false },
    {
      name: "manager of another club",
      actor: otherClubManager,
      resource: teamPostR,
      allowed: false,
    },
  ],
  "booking_request.read": [
    { name: "club manager", actor: manager, resource: groupBookingR, allowed: true },
    { name: "the group's coach", actor: coach, resource: groupBookingR, allowed: true },
    {
      name: "the parent group's owner",
      actor: sectionOwner,
      resource: groupBookingR,
      allowed: true,
    },
    { name: "the renter", actor: actorOf(renterSet), resource: rentalR, allowed: true },
    { name: "a teammate", actor: teammate, resource: groupBookingR, allowed: false },
    {
      name: "coach of another team",
      actor: otherTeamCoach,
      resource: groupBookingR,
      allowed: false,
    },
    { name: "a coach, someone's rental", actor: coach, resource: rentalR, allowed: false },
    { name: "another member's rental", actor: plainMember, resource: rentalR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: rentalR, allowed: false },
  ],
  "booking_request.decide": [
    { name: "club manager", actor: manager, resource: groupBookingR, allowed: true },
    { name: "the group's own coach", actor: coach, resource: groupBookingR, allowed: false },
    { name: "the renter", actor: actorOf(renterSet), resource: rentalR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: rentalR, allowed: false },
  ],
  "booking_request.cancel": [
    { name: "club manager", actor: manager, resource: rentalR, allowed: true },
    { name: "the group's coach", actor: coach, resource: groupBookingR, allowed: true },
    { name: "the renter", actor: actorOf(renterSet), resource: rentalR, allowed: true },
    { name: "a teammate", actor: teammate, resource: groupBookingR, allowed: false },
    { name: "a coach, someone's rental", actor: coach, resource: rentalR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: rentalR, allowed: false },
  ],
  "club.training_library.read": TRAINING_LIBRARY_USERS,
  "club.training_library.contribute": TRAINING_LIBRARY_USERS,
  "activity.training_plans.manage": [
    { name: "head coach", actor: coach, resource: activityR, allowed: true },
    { name: "club manager", actor: manager, resource: activityR, allowed: true },
    {
      name: "coach of only one group of a joint activity",
      actor: coach,
      resource: jointActivityR,
      allowed: true,
    },
    { name: "player", actor: teammate, resource: activityR, allowed: false },
    { name: "parent of a player", actor: parent, resource: activityR, allowed: false },
    { name: "parent acting on behalf", actor: onBehalf, resource: activityR, allowed: false },
    { name: "member", actor: plainMember, resource: activityR, allowed: false },
    {
      name: "manager of another club",
      actor: otherClubManager,
      resource: activityR,
      allowed: false,
    },
  ],
  "club.training_library.share": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "head coach", actor: coach, resource: clubR, allowed: true },
    { name: "assistant coach", actor: assistantCoach, resource: clubR, allowed: false },
    { name: "player", actor: teammate, resource: clubR, allowed: false },
    { name: "parent acting on behalf", actor: onBehalf, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.forums.start": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "head coach", actor: coach, resource: clubR, allowed: true },
    { name: "assistant coach", actor: assistantCoach, resource: clubR, allowed: true },
    { name: "physio", actor: physio, resource: clubR, allowed: true },
    { name: "player", actor: teammate, resource: clubR, allowed: false },
    { name: "parent acting on behalf", actor: onBehalf, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.training_library.manage": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "head coach", actor: coach, resource: clubR, allowed: false },
    { name: "player", actor: teammate, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "group.badges.award": [
    { name: "head coach", actor: coach, resource: teamR, allowed: true },
    { name: "owner of the parent group", actor: sectionOwner, resource: teamR, allowed: true },
    { name: "physio", actor: physio, resource: teamR, allowed: false },
    { name: "club manager", actor: manager, resource: teamR, allowed: false },
    { name: "teammate", actor: teammate, resource: teamR, allowed: false },
    { name: "parent of a member", actor: parent, resource: teamR, allowed: false },
    { name: "coach of another team", actor: otherTeamCoach, resource: teamR, allowed: false },
  ],
  "person.badges.read": [
    {
      name: "the person",
      actor: as({ ...member(), personId: player }),
      resource: playerInTeam(),
      allowed: true,
    },
    { name: "a parent", actor: parent, resource: personResource(ward, club), allowed: true },
    { name: "the group's coach", actor: coach, resource: playerInTeam(), allowed: true },
    {
      name: "the parent group's owner",
      actor: sectionOwner,
      resource: playerInTeam(),
      allowed: true,
    },
    { name: "a teammate", actor: teammate, resource: playerInTeam(), allowed: false },
    { name: "a relative", actor: relative, resource: personResource(ward, club), allowed: false },
    { name: "another child's parent", actor: parent, resource: playerInTeam(), allowed: false },
    {
      name: "coach of another team",
      actor: otherTeamCoach,
      resource: playerInTeam(),
      allowed: false,
    },
    {
      name: "without a club",
      actor: coach,
      resource: personResource(player, null),
      allowed: false,
    },
  ],
  "club.public_pages.manage": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "registrar", actor: registrar, resource: clubR, allowed: false },
    { name: "head coach", actor: coach, resource: clubR, allowed: false },
    { name: "member", actor: plainMember, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "group.public_page.manage": [
    { name: "head coach", actor: coach, resource: teamR, allowed: true },
    { name: "owner of the parent group", actor: sectionOwner, resource: teamR, allowed: true },
    { name: "club manager", actor: manager, resource: teamR, allowed: false },
    { name: "teammate", actor: teammate, resource: teamR, allowed: false },
    { name: "parent of a member", actor: parent, resource: teamR, allowed: false },
    { name: "acting for the ward", actor: onBehalf, resource: teamR, allowed: false },
    { name: "coach of another team", actor: otherTeamCoach, resource: teamR, allowed: false },
  ],
  "club.public_marks.set": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "head coach", actor: coach, resource: clubR, allowed: true },
    { name: "a group's owner", actor: sectionOwner, resource: clubR, allowed: true },
    { name: "teammate", actor: teammate, resource: clubR, allowed: false },
    { name: "registrar", actor: registrar, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.cash_desks.manage": [
    { name: "treasurer", actor: treasurer, resource: clubR, allowed: true },
    { name: "auditor", actor: auditor, resource: clubR, allowed: false },
    { name: "chair", actor: chair, resource: clubR, allowed: false },
    { name: "club manager", actor: manager, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "cash_desk.summary.read": [
    { name: "teammate, shared", actor: teammate, resource: deskR(true), allowed: true },
    { name: "parent, shared", actor: parent, resource: deskR(true), allowed: true },
    { name: "head coach, not shared", actor: coach, resource: deskR(), allowed: true },
    { name: "teammate, not shared", actor: teammate, resource: deskR(), allowed: false },
    { name: "parent, not shared", actor: parent, resource: deskR(), allowed: false },
    { name: "relative, shared", actor: relative, resource: deskR(true), allowed: false },
    { name: "member, shared", actor: plainMember, resource: deskR(true), allowed: false },
    {
      name: "manager of another club",
      actor: otherClubManager,
      resource: deskR(true),
      allowed: false,
    },
  ],
  "programme_template.use": [
    { name: "head coach, the club's", actor: coach, resource: clubTemplateR, allowed: true },
    { name: "head coach, the group's", actor: coach, resource: groupTemplateR, allowed: true },
    {
      name: "coach of another team, the group's",
      actor: otherTeamCoach,
      resource: groupTemplateR,
      allowed: false,
    },
    { name: "player, the club's", actor: teammate, resource: clubTemplateR, allowed: false },
  ],
  // Film for the team's own learning (P4.1).
  "club.film.configure": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "coach", actor: coach, resource: clubR, allowed: false },
    { name: "member", actor: plainMember, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.film_requests.handle": [
    { name: "club manager", actor: manager, resource: clubR, allowed: true },
    { name: "safeguarding officer", actor: safeguardingOfficer, resource: clubR, allowed: true },
    { name: "coach", actor: coach, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "group.film.configure": [
    { name: "coach", actor: coach, resource: teamR, allowed: true },
    {
      name: "leader of its section",
      actor: sectionLeader,
      resource: teamInSectionR,
      allowed: true,
    },
    { name: "owner of its section", actor: sectionOwner, resource: teamR, allowed: false },
    { name: "club manager", actor: manager, resource: teamR, allowed: false },
    { name: "leader of another team", actor: otherTeamCoach, resource: teamR, allowed: false },
    { name: "player", actor: teammate, resource: teamR, allowed: false },
    { name: "parent on behalf of a child", actor: onBehalf, resource: teamR, allowed: false },
  ],
  "group.film.make": [
    { name: "coach", actor: coach, resource: filmingR(), allowed: true },
    {
      name: "player where the leaders film",
      actor: teammate,
      resource: filmingR(),
      allowed: false,
    },
    {
      name: "player the leaders chose",
      actor: teammate,
      resource: makersR("chosen", { chosen: true }),
      allowed: true,
    },
    {
      name: "player whom nobody chose",
      actor: teammate,
      resource: makersR("chosen"),
      allowed: false,
    },
    {
      name: "adult player where adults may",
      actor: teammate,
      resource: makersR("adults", { adult: true }),
      allowed: true,
    },
    {
      name: "child where only adults may",
      actor: teammate,
      resource: makersR("adults"),
      allowed: false,
    },
    { name: "child where all may", actor: teammate, resource: makersR("everyone"), allowed: true },
    {
      name: "no member where all may",
      actor: plainMember,
      resource: makersR("everyone", { member: false }),
      allowed: false,
    },
    { name: "club manager", actor: manager, resource: filmingR({ maker: [] }), allowed: false },
    { name: "parent on behalf", actor: onBehalf, resource: makersR("everyone"), allowed: false },
  ],
  "activity.films.read": [
    {
      name: "who took part",
      actor: teammate,
      resource: filmingR({ tookPart: true }),
      allowed: true,
    },
    { name: "coach", actor: coach, resource: filmingR(), allowed: true },
    { name: "member who may film", actor: teammate, resource: makersR("everyone"), allowed: true },
    { name: "member who was not there", actor: teammate, resource: filmingR(), allowed: false },
    { name: "guardian", actor: parent, resource: filmingR(), allowed: false },
    { name: "club manager", actor: manager, resource: filmingR(), allowed: false },
    {
      name: "parent on behalf of one who took part",
      actor: onBehalf,
      resource: filmingR({ tookPart: true }),
      allowed: false,
    },
  ],
  "activity.film_agreement.ask": [
    { name: "coach", actor: coach, resource: filmingR(), allowed: true },
    { name: "player", actor: teammate, resource: filmingR({ tookPart: true }), allowed: false },
    { name: "club manager", actor: manager, resource: filmingR(), allowed: false },
  ],
  "film.send": [
    { name: "who made it", actor: teammate, resource: filmR(true), allowed: true },
    { name: "coach, another's film", actor: coach, resource: filmR(false), allowed: false },
  ],
  "film.watch": [
    {
      name: "who took part",
      actor: teammate,
      resource: filmR(false, { tookPart: true }),
      allowed: true,
    },
    { name: "coach", actor: coach, resource: filmR(false), allowed: true },
    {
      name: "safeguarding officer, a reported film",
      actor: safeguardingOfficer,
      resource: reportedFilmR,
      allowed: true,
    },
    {
      name: "safeguarding officer, another film",
      actor: safeguardingOfficer,
      resource: filmR(false),
      allowed: false,
    },
    { name: "club manager", actor: manager, resource: reportedFilmR, allowed: false },
    { name: "guardian", actor: parent, resource: filmR(false), allowed: false },
    { name: "member who was not there", actor: teammate, resource: filmR(false), allowed: false },
    { name: "who made it, not there", actor: teammate, resource: filmR(true), allowed: false },
    { name: "another team's coach", actor: otherTeamCoach, resource: filmR(false), allowed: false },
    {
      name: "parent on behalf of one who took part",
      actor: onBehalf,
      resource: filmR(false, { tookPart: true }),
      allowed: false,
    },
  ],
  "film.take_down": [
    { name: "who made it", actor: teammate, resource: filmR(true), allowed: true },
    { name: "coach", actor: coach, resource: filmR(false), allowed: true },
    { name: "club manager", actor: manager, resource: filmR(false), allowed: true },
    {
      name: "safeguarding officer, a reported film",
      actor: safeguardingOfficer,
      resource: reportedFilmR,
      allowed: true,
    },
    {
      name: "who took part, another's film",
      actor: teammate,
      resource: filmR(false, { tookPart: true }),
      allowed: false,
    },
    { name: "guardian", actor: parent, resource: filmR(false), allowed: false },
  ],
  "film.keep": [
    { name: "coach", actor: coach, resource: filmR(false), allowed: true },
    { name: "who made it", actor: teammate, resource: filmR(true), allowed: false },
    { name: "club manager", actor: manager, resource: filmR(false), allowed: false },
  ],
  // The operator console (P3.26): the first page for every operator; the rest by capability.
  "ops.overview.read": [
    { name: "a support volunteer", actor: supportVolunteer, resource: platformR, allowed: true },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
  ],
  "ops.clubs.read": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "a support volunteer", actor: supportVolunteer, resource: platformR, allowed: false },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
  ],
  "ops.clubs.manage": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: clubR, allowed: true },
    { name: "a support volunteer", actor: supportVolunteer, resource: clubR, allowed: false },
    { name: "club manager", actor: manager, resource: clubR, allowed: false },
  ],
  "ops.sessions.end": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "a support volunteer", actor: supportVolunteer, resource: platformR, allowed: false },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
  ],
  "ops.jobs.read": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "a support volunteer", actor: supportVolunteer, resource: platformR, allowed: false },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
  ],
  "ops.jobs.manage": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "a support volunteer", actor: supportVolunteer, resource: platformR, allowed: false },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
  ],
  "ops.database.read": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "a support volunteer", actor: supportVolunteer, resource: platformR, allowed: false },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
  ],
  "ops.messages.read": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "a support volunteer", actor: supportVolunteer, resource: platformR, allowed: false },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
  ],
  "ops.messages.send": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "a support volunteer", actor: supportVolunteer, resource: platformR, allowed: false },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
  ],
  // Support (P3.26 part D).
  "club.support.manage": [
    { name: "manager", actor: manager, resource: clubR, allowed: true },
    {
      name: "manager without a second factor (who may have lost it)",
      actor: managerWithoutMfa,
      resource: clubR,
      allowed: true,
    },
    { name: "registrar", actor: registrar, resource: clubR, allowed: false },
    { name: "chair", actor: chair, resource: clubR, allowed: false },
    { name: "member", actor: plainMember, resource: clubR, allowed: false },
    { name: "operator with support", actor: supportVolunteer, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  "club.support.access": [
    { name: "manager", actor: manager, resource: clubR, allowed: true },
    { name: "registrar", actor: registrar, resource: clubR, allowed: false },
    { name: "operator with support", actor: supportVolunteer, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  // The forum (P3.42 part B): a missing birth date is not 18, and a child is told nothing.
  "forum.read": [
    { name: "an adult", actor: plainMember, resource: forumR(), allowed: true },
    { name: "at 18", actor: plainMember, resource: forumR({ age: 18 }), allowed: true },
    { name: "shut out", actor: plainMember, resource: forumR({ stop: "shut_out" }), allowed: true },
    { name: "at 17", actor: plainMember, resource: forumR({ age: 17 }), allowed: false },
    {
      name: "without a birth date",
      actor: plainMember,
      resource: forumR({ age: null }),
      allowed: false,
    },
    {
      name: "in a club without it",
      actor: manager,
      resource: forumR({ reached: false }),
      allowed: false,
    },
    { name: "acting for a ward", actor: onBehalf, resource: forumR(), allowed: false },
    {
      name: "a moderator",
      actor: operatorWithoutGrant,
      resource: forumR({ reached: false }),
      allowed: true,
    },
    {
      name: "a support volunteer",
      actor: supportVolunteer,
      resource: forumR({ reached: false }),
      allowed: false,
    },
    // On another subject: members, and operators only where it is open.
    { name: "by approval", actor: plainMember, resource: forumR(byApproval), allowed: false },
    { name: "by invitation", actor: plainMember, resource: forumR(byInvitation), allowed: false },
    {
      name: "an operator, not open",
      actor: operatorWithoutGrant,
      resource: forumR(byApproval),
      allowed: false,
    },
  ],
  "forum.see": [
    { name: "an adult", actor: plainMember, resource: forumR(), allowed: true },
    { name: "by approval", actor: plainMember, resource: forumR(byApproval), allowed: true },
    { name: "by invitation", actor: plainMember, resource: forumR(byInvitation), allowed: false },
    { name: "at 17", actor: plainMember, resource: forumR({ age: 17 }), allowed: false },
    {
      name: "without a birth date",
      actor: plainMember,
      resource: forumR({ ...byApproval, age: null }),
      allowed: false,
    },
    { name: "acting for a ward", actor: onBehalf, resource: forumR(), allowed: false },
    {
      name: "an operator, not open",
      actor: operatorWithoutGrant,
      resource: forumR(byInvitation),
      allowed: false,
    },
  ],
  "forum.join": [
    { name: "open", actor: plainMember, resource: forumR({ subject: true }), allowed: true },
    { name: "by approval", actor: plainMember, resource: forumR(byApproval), allowed: true },
    { name: "by invitation", actor: plainMember, resource: forumR(byInvitation), allowed: false },
    { name: "the forum about the service", actor: plainMember, resource: forumR(), allowed: false },
    {
      name: "at 17",
      actor: plainMember,
      resource: forumR({ ...byApproval, age: 17 }),
      allowed: false,
    },
    {
      name: "acting for a ward",
      actor: onBehalf,
      resource: forumR({ subject: true }),
      allowed: false,
    },
  ],
  "forum.moderate": [
    { name: "its own moderator", actor: plainMember, resource: forumR(ownForum), allowed: true },
    { name: "a member", actor: plainMember, resource: forumR({ subject: true }), allowed: false },
    { name: "a club manager", actor: manager, resource: forumR(byApproval), allowed: false },
    {
      name: "an operator",
      actor: operatorWithoutGrant,
      resource: forumR({ subject: true }),
      allowed: false,
    },
    {
      name: "the forum about the service",
      actor: operatorWithoutGrant,
      resource: forumR(),
      allowed: false,
    },
    {
      name: "without a birth date",
      actor: plainMember,
      resource: forumR({ ...ownForum, age: null }),
      allowed: false,
    },
    {
      name: "acting for a ward",
      actor: onBehalf,
      resource: forumR(ownForum),
      allowed: false,
    },
  ],
  // Its chat (part C2): a member joins for themselves, and reads once they have.
  "forum.chat.join": [
    { name: "a member", actor: plainMember, resource: forumR(chatOn), allowed: true },
    {
      name: "a member, turned off",
      actor: plainMember,
      resource: forumR({ ...chatOn, chat: "off" }),
      allowed: true,
    },
    { name: "no member", actor: plainMember, resource: forumR(byApproval), allowed: false },
    { name: "an operator", actor: operatorWithoutGrant, resource: forumR(), allowed: false },
    {
      name: "without a birth date",
      actor: plainMember,
      resource: forumR({ ...chatOn, age: null }),
      allowed: false,
    },
    { name: "at 17", actor: plainMember, resource: forumR({ ...chatOn, age: 17 }), allowed: false },
    { name: "acting for a ward", actor: onBehalf, resource: forumR(chatOn), allowed: false },
  ],
  "forum.chat.read": [
    { name: "joined", actor: plainMember, resource: forumR(inChat), allowed: true },
    {
      name: "joined, shut out",
      actor: plainMember,
      resource: forumR({ ...inChat, stop: "shut_out" }),
      allowed: true,
    },
    { name: "not joined", actor: plainMember, resource: forumR(chatOn), allowed: false },
    {
      name: "a moderator who has not joined",
      actor: plainMember,
      resource: forumR({ ...chatOn, moderates: true }),
      allowed: false,
    },
    {
      name: "turned off",
      actor: plainMember,
      resource: forumR({ ...inChat, chat: "off" }),
      allowed: false,
    },
    { name: "an operator", actor: operatorWithoutGrant, resource: forumR(), allowed: false },
    { name: "at 17", actor: plainMember, resource: forumR({ ...inChat, age: 17 }), allowed: false },
    { name: "acting for a ward", actor: onBehalf, resource: forumR(inChat), allowed: false },
  ],
  "forum.chat.write": [
    { name: "joined", actor: plainMember, resource: forumR(inChat), allowed: true },
    { name: "not joined", actor: plainMember, resource: forumR(chatOn), allowed: false },
    ...(["protected", "shut_out", "closed"] as const).map((stop) => ({
      name: stop,
      actor: plainMember,
      resource: forumR({ ...inChat, stop }),
      allowed: false,
    })),
    { name: "acting for a ward", actor: onBehalf, resource: forumR(inChat), allowed: false },
  ],
  "forum.write": [
    { name: "an adult", actor: plainMember, resource: forumR(), allowed: true },
    { name: "at 17", actor: plainMember, resource: forumR({ age: 17 }), allowed: false },
    {
      name: "without a birth date",
      actor: plainMember,
      resource: forumR({ age: null }),
      allowed: false,
    },
    ...(["protected", "shut_out", "no_club", "closed", "not_member"] as const).map((stop) => ({
      name: stop,
      actor: plainMember,
      resource: forumR({ stop, mine: true }),
      allowed: false,
    })),
    { name: "acting for a ward", actor: onBehalf, resource: forumR(), allowed: false },
    {
      name: "a moderator who does not read it",
      actor: operatorWithoutGrant,
      resource: forumR({ reached: false }),
      allowed: false,
    },
  ],
  "forum.own_posts": [
    { name: "the author", actor: plainMember, resource: forumR({ mine: true }), allowed: true },
    {
      name: "the author, shut out",
      actor: plainMember,
      resource: forumR({ mine: true, stop: "shut_out" }),
      allowed: true,
    },
    { name: "somebody else", actor: plainMember, resource: forumR(), allowed: false },
    { name: "a moderator", actor: operatorWithoutGrant, resource: forumR(), allowed: false },
  ],
  "ops.forum.read": [
    { name: "a moderator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "a support volunteer", actor: supportVolunteer, resource: platformR, allowed: false },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
  ],
  "ops.forum.manage": [
    { name: "a moderator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "a support volunteer", actor: supportVolunteer, resource: platformR, allowed: false },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
  ],
  "ops.support.read": [
    { name: "volunteer", actor: supportVolunteer, resource: platformR, allowed: true },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
  ],
  "ops.support.handle": [
    { name: "volunteer", actor: supportVolunteer, resource: platformR, allowed: true },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
  ],
  "workout.read": [
    { name: "the child", actor: childSelf, resource: workoutR(10), allowed: true },
    { name: "a parent of a child", actor: parent, resource: workoutR(10), allowed: true },
    {
      name: "a parent, acting for the child",
      actor: onBehalf,
      resource: workoutR(10),
      allowed: true,
    },
    { name: "a parent of a teenager", actor: parent, resource: workoutR(17), allowed: true },
    { name: "a parent of a grown child", actor: parent, resource: workoutR(18), allowed: false },
    { name: "a parent, no age known", actor: parent, resource: workoutR(null), allowed: false },
    {
      name: "a parent acting for the child, their own workout",
      actor: onBehalf,
      resource: workoutR(40, { personId: parent.personId, guardianIds: [] }),
      allowed: false,
    },
    ...NOBODY_ELSES_WORKOUT,
  ],
  "workout.manage": [
    { name: "the person", actor: childSelf, resource: workoutR(15), allowed: true },
    {
      name: "a parent below the consent age",
      actor: parent,
      resource: workoutR(12),
      allowed: true,
    },
    {
      name: "a parent from the consent age",
      actor: parent,
      resource: workoutR(13),
      allowed: false,
    },
    ...NOBODY_ELSES_WORKOUT,
  ],
  // Sharing them with a team's leaders (P3.25 part D).
  "workout.share": [
    ...WORKOUT_DECIDERS,
    { name: "a child under 13", actor: childSelf, resource: workoutR(12), allowed: false },
    ...NOBODY_ELSES_WORKOUT,
  ],
  "workout.comment": [...WORKOUT_DECIDERS, ...NOBODY_ELSES_WORKOUT],
  "group.shared_workouts.read": teamLeaderCases(teamR),
  "group.training_tips.send": teamLeaderCases(teamR),
  "shared_workout.read": SHARED_WORKOUT_CASES,
  "shared_workout.comment": SHARED_WORKOUT_CASES,
  // Friends (P3.25 part E).
  "friend_workout.read": [
    { name: "the friend", actor: childSelf, resource: friendWorkoutR(), allowed: true },
    { name: "a guardian of 13–17", actor: parent, resource: friendWorkoutR(), allowed: true },
    { name: "acting for the child", actor: onBehalf, resource: friendWorkoutR(), allowed: true },
    {
      name: "a guardian, once the child is 18",
      actor: parent,
      resource: friendWorkoutR({
        readerAge: 18,
        young: false,
        friendship: { ...friendWorkoutR().friendship, ages: [18, 30] },
      }),
      allowed: false,
    },
    ...FRIEND_WORKOUT_DENIED,
  ],
  "friend_workout.write": [
    { name: "the friend", actor: childSelf, resource: friendWorkoutR(), allowed: true },
    { name: "a guardian of 13–17", actor: parent, resource: friendWorkoutR(), allowed: false },
    { name: "acting for the child", actor: onBehalf, resource: friendWorkoutR(), allowed: false },
    ...FRIEND_WORKOUT_DENIED,
  ],
  // Programmes between friends (P3.38 part C).
  "friend_programme.read": [
    friendProgrammeCase("the friend", childSelf, true),
    friendProgrammeCase("the friend's guardian", parent, true),
    friendProgrammeCase("acting for the child", onBehalf, true),
    friendProgrammeCase("the friend, reported", childSelf, false, { hidden: true }),
    friendProgrammeCase("the friend's guardian, reported", parent, false, { hidden: true }),
    friendProgrammeCase("the friend, taken back", childSelf, false, TAKEN_BACK),
    friendProgrammeCase("the friend, 30 days old", childSelf, false, { offered: false }),
    friendProgrammeCase("the giver", givingFriend, true),
    friendProgrammeCase("the giver's guardian", givingParent, true),
    // The giver is not to notice: neither that it is reported nor that it is added.
    friendProgrammeCase("the giver, reported and added", givingFriend, true, {
      hidden: true,
      copied: true,
    }),
    friendProgrammeCase("the giver, 30 days old", givingFriend, true, { offered: false }),
    friendProgrammeCase("the giver, taken back", givingFriend, false, TAKEN_BACK),
    ...FRIEND_PROGRAMME_DENIED,
  ],
  "friend_programme.answer": [
    friendProgrammeCase("the friend", childSelf, true),
    friendProgrammeCase("the friend, added before", childSelf, true, { copied: true }),
    friendProgrammeCase("the friend's guardian", parent, false),
    friendProgrammeCase("acting for the child", onBehalf, false),
    friendProgrammeCase("the giver", givingFriend, false),
    friendProgrammeCase("the friend, reported", childSelf, false, { hidden: true }),
    friendProgrammeCase("the friend, taken back", childSelf, false, TAKEN_BACK),
    ...FRIEND_PROGRAMME_DENIED,
  ],
  "friend_programme.report": [
    friendProgrammeCase("the friend", childSelf, true),
    friendProgrammeCase("the friend's guardian", parent, true),
    friendProgrammeCase("the friend, a copy of what was taken back", childSelf, true, {
      ...TAKEN_BACK,
      copied: true,
    }),
    friendProgrammeCase("the friend, taken back and never added", childSelf, false, TAKEN_BACK),
    friendProgrammeCase("the giver", givingFriend, false),
    friendProgrammeCase("the giver's guardian", givingParent, false),
    ...FRIEND_PROGRAMME_DENIED,
  ],
  "friend_programme.change": [
    friendProgrammeCase("the giver", givingFriend, true),
    friendProgrammeCase("the giver, reported and added", givingFriend, true, {
      hidden: true,
      copied: true,
    }),
    friendProgrammeCase("the giver's guardian", givingParent, false),
    friendProgrammeCase("the friend", childSelf, false),
    friendProgrammeCase("the giver, taken back", givingFriend, false, TAKEN_BACK),
    ...FRIEND_PROGRAMME_DENIED,
  ],
  "group.training_friends.ask": [
    { name: "team mate", actor: teammate, resource: teamR, allowed: true },
    { name: "parent of a member", actor: parent, resource: teamR, allowed: false },
    { name: "acting for the child", actor: onBehalf, resource: teamR, allowed: false },
    { name: "club member outside it", actor: plainMember, resource: teamR, allowed: false },
    { name: "club manager", actor: manager, resource: teamR, allowed: false },
    { name: "platform operator", actor: operatorWithoutGrant, resource: teamR, allowed: false },
    { name: "outsider", actor: outsider, resource: teamR, allowed: false },
  ],
  // Programmes that a leader gives (P3.38 part B).
  "group.given_programmes.read": [
    ...teamLeaderCases(teamR).map((c) =>
      c.name === "club manager" ? { ...c, allowed: true as const } : c,
    ),
  ],
  "group.given_programmes.give": teamLeaderCases(teamR),
  // Only a role in the very group with the permission, which no role has from the start.
  "group.person_programmes.write": [
    { name: "a leader the club has chosen", actor: writer, resource: teamR, allowed: true },
    {
      name: "chosen in the section above",
      actor: writerIn(section),
      resource: teamR,
      allowed: false,
    },
    { name: "head coach", actor: coach, resource: teamR, allowed: false },
    { name: "club manager", actor: manager, resource: teamR, allowed: false },
    { name: "section owner", actor: sectionOwner, resource: teamR, allowed: false },
    { name: "parent of a player", actor: parent, resource: teamR, allowed: false },
    { name: "operator", actor: operatorWithoutGrant, resource: teamR, allowed: false },
  ],
  "given_programme.read": GIVEN_READERS,
  "given_programme.change": [
    { name: "its writer, a team's", actor: writer, resource: givenR(), allowed: true },
    { name: "its writer, one's", actor: writer, resource: givenR({ toOne: true }), allowed: true },
    { name: "another leader", actor: coach, resource: givenR(), allowed: false },
    { name: "club manager", actor: manager, resource: givenR(), allowed: false },
    { name: "a player", actor: childSelf, resource: givenR({}, forWard(15)), allowed: false },
    {
      name: "its writer, who leads the team no more",
      actor: plainMember,
      resource: givenR({}, { authorId: plainMember.principalPersonId, ...forWard(20) }),
      allowed: false,
    },
    ...NOT_THEIRS,
  ],
  "given_programme.take_back": [
    { name: "its writer, one's", actor: writer, resource: givenR({ toOne: true }), allowed: true },
    { name: "another leader, a team's", actor: coach, resource: givenR(), allowed: true },
    { name: "club manager", actor: manager, resource: givenR(), allowed: false },
    { name: "a player", actor: childSelf, resource: givenR({}, forWard(15)), allowed: false },
    {
      name: "a leader, reported",
      actor: coach,
      resource: givenR({ hidden: true }),
      allowed: false,
    },
    ...NOT_THEIRS,
  ],
  "club.workout_sharing.configure": [
    { name: "manager", actor: manager, resource: clubR, allowed: true },
    { name: "head coach", actor: coach, resource: clubR, allowed: false },
    { name: "member", actor: plainMember, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  // A plan for one person's development (P3.41).
  "group.development_plans.lead": teamLeaderCases(teamR),
  "development_plan.read": PLAN_READERS,
  "development_plan.consent": [
    ...PLAN_CONSENTERS,
    ...planCases(planR(15, { ended: true, closed: true }), NONE, "ended"),
    ...planCases(planR(15, TURNED_OFF), NONE, "turned off"),
  ],
  "development_plan.end": [
    ...PLAN_CONSENTERS,
    ...planCases(planR(15, { ended: true, closed: true }), NONE, "ended"),
    ...planCases(planR(15, TURNED_OFF), { ...ALL, coach: false }, "turned off"),
  ],
  "development_plan.decide": [
    ...planDeciders(""),
    ...planCases(planR(15, TURNED_OFF), NONE, "turned off"),
    ...planCases(planR(15, { yes: { person: true, guardian: false } }), NONE, "waiting"),
  ],
  "development_plan.teams": [
    ...planDeciders(""),
    ...planDeciders(", turned off", TURNED_OFF),
    ...planCases(planR(15, { ended: true, closed: true }), NONE, "ended"),
  ],
  "development_plan.propose": [
    ...planCases(planR(10), ALL, "at 10"),
    ...planCases(planR(17), ALL, "at 17"),
    ...planCases(planR(null), NONE, "without a birth date"),
    ...planCases(planR(15, TURNED_OFF), NONE, "turned off"),
    ...planCases(planR(13, { yes: { person: false, guardian: true } }), NONE, "waiting"),
    ...NOBODY_ELSES_PLAN,
  ],
  // A guardian writes for a child under 13 only.
  "development_plan.write": [
    ...planCases(planR(12), ALL, "at 12"),
    ...planCases(planR(13), { ...ALL, parent: false }, "at 13"),
    ...planCases(planR(null), NONE, "without a birth date"),
    ...planCases(planR(15, TURNED_OFF), NONE, "turned off"),
    ...planCases(planR(13, { yes: { person: false, guardian: true } }), NONE, "waiting"),
    ...NOBODY_ELSES_PLAN,
  ],
  // The conversation (part B): the guardians of somebody under 18 write in it
  // too, and nobody does without one of them.
  "development_plan.converse": [
    ...planCases(planR(12), ALL, "at 12"),
    ...planCases(planR(17), ALL, "at 17"),
    ...planCases(planR(18), { ...ALL, parent: false }, "at 18"),
    ...planCases(planR(17, { guardianIds: [] }), NONE, "at 17 without a guardian"),
    ...planCases(planR(18, { guardianIds: [] }), { ...ALL, parent: false }, "at 18 without one"),
    ...planCases(planR(null), NONE, "without a birth date"),
    ...planCases(planR(15, TURNED_OFF), NONE, "turned off"),
    ...planCases(planR(15, { ended: true, closed: true }), NONE, "ended"),
    ...planCases(planR(13, { yes: { person: false, guardian: true } }), NONE, "waiting"),
    ...planCases(planR(15, { teams: [planTeam(team, { participates: false })] }), NONE, "no team"),
    ...NOBODY_ELSES_PLAN,
  ],
  "development_plan.draft": [
    ...planCases(planR(12), { ...NONE, coach: true }, "at 12"),
    ...planCases(planR(null), NONE, "without a birth date"),
    ...planCases(planR(15, TURNED_OFF), NONE, "turned off"),
    ...NOBODY_ELSES_PLAN,
  ],
  "development_plan.download": [
    ...planCases(planR(10), { ...ALL, coach: false }, "at 10"),
    ...planCases(planR(18), { ...NONE, child: true }, "at 18"),
    ...planCases(planR(null), { ...ALL, coach: false }, "without a birth date"),
    ...planCases(planR(15, { ended: true, closed: true }), { ...ALL, coach: false }, "ended"),
    ...NOBODY_ELSES_PLAN,
  ],
  "club.development_plans.configure": [
    { name: "manager", actor: manager, resource: clubR, allowed: true },
    { name: "head coach", actor: coach, resource: clubR, allowed: false },
    { name: "member", actor: plainMember, resource: clubR, allowed: false },
    { name: "manager of another club", actor: otherClubManager, resource: clubR, allowed: false },
  ],
  // Opened by whoever decides: from the consent age only the person.
  "training_programme.read": [
    {
      name: "a parent of a teenager, what a leader gave",
      actor: parent,
      resource: trainingProgrammeR(15, { given: true }),
      allowed: true,
    },
    {
      name: "a parent of a grown child, what a leader gave",
      actor: parent,
      resource: trainingProgrammeR(18, { given: true }),
      allowed: false,
    },
    {
      name: "the person, reported",
      actor: childSelf,
      resource: trainingProgrammeR(15, { given: true, hidden: true }),
      allowed: false,
    },
    { name: "the child", actor: childSelf, resource: trainingProgrammeR(10), allowed: true },
    { name: "a teenager", actor: childSelf, resource: trainingProgrammeR(15), allowed: true },
    { name: "a parent of a child", actor: parent, resource: trainingProgrammeR(12), allowed: true },
    {
      name: "a parent of a teenager",
      actor: parent,
      resource: trainingProgrammeR(13),
      allowed: false,
    },
    ...NOBODY_ELSES_PROGRAMME,
  ],
  "training_programme.manage": [
    {
      name: "a parent of a teenager, what a leader gave",
      actor: parent,
      resource: trainingProgrammeR(15, { given: true }),
      allowed: false,
    },
    { name: "the child", actor: childSelf, resource: trainingProgrammeR(10), allowed: true },
    { name: "a parent of a child", actor: parent, resource: trainingProgrammeR(12), allowed: true },
    {
      name: "a parent of a teenager",
      actor: parent,
      resource: trainingProgrammeR(13),
      allowed: false,
    },
    ...NOBODY_ELSES_PROGRAMME,
  ],
  "training_media.manage": [
    { name: "a teenager", actor: childSelf, resource: trainingProgrammeR(13), allowed: true },
    { name: "a parent of a child", actor: parent, resource: trainingProgrammeR(12), allowed: true },
    {
      name: "a child below the age",
      actor: childSelf,
      resource: trainingProgrammeR(12),
      allowed: false,
    },
    {
      name: "a parent of a teenager",
      actor: parent,
      resource: trainingProgrammeR(13),
      allowed: false,
    },
    ...NOBODY_ELSES_PROGRAMME,
  ],
  "ops.suspensions.confirm": [
    { name: "operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "volunteer", actor: supportVolunteer, resource: platformR, allowed: false },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
  ],
  "ops.test_users.manage": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "a support volunteer", actor: supportVolunteer, resource: platformR, allowed: false },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
  ],
  // Updates of the server (P3.26 part E).
  "ops.maintenance.read": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "a support volunteer", actor: supportVolunteer, resource: platformR, allowed: false },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
  ],
  "ops.maintenance.run": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "a support volunteer", actor: supportVolunteer, resource: platformR, allowed: false },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
  ],
  "ops.operators.read": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "a support volunteer", actor: supportVolunteer, resource: platformR, allowed: false },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
  ],
  "ops.operators.manage": [
    { name: "platform operator", actor: operatorWithoutGrant, resource: platformR, allowed: true },
    { name: "a support volunteer", actor: supportVolunteer, resource: platformR, allowed: false },
    { name: "club manager", actor: manager, resource: platformR, allowed: false },
  ],
};

describe("policies", () => {
  for (const permission of PERMISSIONS) {
    describe(permission, () => {
      for (const c of CASES[permission]) {
        it(`${c.allowed ? "allows" : "denies"}: ${c.name}`, () => {
          const policy = policyFor(permission)!;
          expect(policy.resource).toBe(c.resource.kind);
          expect(policy.allows({ actor: c.actor, resource: c.resource })).toBe(c.allowed);
        });
      }
    });
  }

  it("has one policy per permission, each with allow and deny cases", () => {
    expect(policyGaps()).toEqual([]);
    for (const permission of PERMISSIONS) {
      const cases = CASES[permission];
      expect(
        cases.some((c) => c.allowed),
        `${permission} allow case`,
      ).toBe(true);
      expect(
        cases.some((c) => !c.allowed),
        `${permission} deny case`,
      ).toBe(true);
    }
  });

  it("requires a second factor to create clubs only where operators create them", () => {
    const create = policyFor("club.create")!;
    expect(create.requiresMfa({ actor: outsider, resource: platformR })).toBe(false);
    expect(create.requiresMfa({ actor: operatorWithoutGrant, resource: operatorsOnlyR })).toBe(
      true,
    );
    expect(policyFor("club.managers.claim")!.requiresMfa({ actor: chair, resource: clubR })).toBe(
      true,
    );
  });

  it("requires a second factor of a moderator who does not read the forum themselves", () => {
    const read = policyFor("forum.read")!;
    const mfaFor = (resource: Resource) =>
      read.requiresMfa({ actor: operatorWithoutGrant, resource });
    expect(mfaFor(forumR())).toBe(false);
    expect(mfaFor(forumR({ reached: false }))).toBe(true);
    expect(mfaFor(forumR({ age: 17 }))).toBe(true);
  });

  it("requires a second factor for club administration", () => {
    const settings = policyFor("club.settings.update")!;
    expect(settings.requiresMfa({ actor: managerWithoutMfa, resource: clubR })).toBe(true);
    const merge = policyFor("person.merge")!;
    expect(merge.requiresMfa({ actor: manager, resource: playerInTeam() })).toBe(true);
    expect(merge.requiresMfa({ actor: parent, resource: personResource(ward, null) })).toBe(false);
    const protection = policyFor("person.protection.set")!;
    expect(protection.requiresMfa({ actor: manager, resource: playerInTeam() })).toBe(true);
    expect(protection.requiresMfa({ actor: parent, resource: personResource(ward, null) })).toBe(
      false,
    );
    expect(policyFor("club.read")!.requiresMfa({ actor: plainMember, resource: clubR })).toBe(
      false,
    );
    for (const permission of [
      "club.history.read",
      "club.audit.read",
      "club.profile_views.read",
      "club.profile_views.configure",
      "club.safeguarding.handle",
    ] as const) {
      expect(
        policyFor(permission)!.requiresMfa({ actor: managerWithoutMfa, resource: clubR }),
      ).toBe(true);
    }
    expect(
      policyFor("person.history.read")!.requiresMfa({ actor: registrar, resource: playerInTeam() }),
    ).toBe(false);
    expect(
      policyFor("ops.backup.read")!.requiresMfa({
        actor: operatorWithoutGrant,
        resource: platformR,
      }),
    ).toBe(true);
  });
});

describe("operator capabilities (P3.26, ADR 0084)", () => {
  const resourceFor = (permission: OperatorPermission): Resource =>
    policyFor(permission)!.resource === "club" ? clubR : platformR;

  it.each(OPERATOR_CAPABILITIES)("%s opens its own permissions and no others", (capability) => {
    const operator = as({ operator: true, operatorCapabilities: [capability] }, { mfa: true });
    for (const [permission, needed] of Object.entries(OPERATOR_PERMISSIONS)) {
      const name = permission as OperatorPermission;
      const context = { actor: operator, resource: resourceFor(name) };
      expect(policyFor(name)!.allows(context), name).toBe(needed === capability);
      if (needed === capability) expect(policyFor(name)!.requiresMfa(context), name).toBe(true);
    }
  });

  it("covers every ops permission but the first page", () => {
    const missing = PERMISSIONS.filter((p) => p.startsWith("ops.") && !(p in OPERATOR_PERMISSIONS));
    expect(missing).toEqual(["ops.overview.read"]);
  });

  it("gives nothing to someone who is no longer an operator, or in a set cached before", () => {
    const former = as({ operator: false, operatorCapabilities: ["clubs"] }, { mfa: true });
    expect(former.hasCapability("clubs")).toBe(false);
    const { operatorCapabilities: _none, ...old } = relationships({ operator: true });
    expect(actorOf(old, { mfa: true }).hasCapability("clubs")).toBe(false);
  });
});

describe("registerAccess", () => {
  it("gives registrars the full register, club managers and the board the limited one", () => {
    // P1.15 A2: the register's details are the registrar's work.
    expect(registerAccess(manager, club)).toBe("limited");
    expect(registerAccess(registrar, club)).toBe("full");
    expect(registerAccess(treasurer, club)).toBe("limited");
    expect(registerAccess(chair, club)).toBe("limited");
    expect(registerAccess(coach, club)).toBeNull();
    expect(registerAccess(otherClubManager, club)).toBeNull();
  });

  it("requires a second factor for exports, and for managers changing memberships", () => {
    const exports = policyFor("club.members.export")!;
    expect(exports.requiresMfa({ actor: registrar, resource: clubR })).toBe(true);
    const manage = policyFor("club.members.manage")!;
    expect(manage.requiresMfa({ actor: managerWithoutMfa, resource: clubR })).toBe(true);
    expect(manage.requiresMfa({ actor: registrar, resource: clubR })).toBe(false);
  });

  it("requires a second factor for imports, and for managers adding members", () => {
    expect(
      policyFor("club.members.import")!.requiresMfa({ actor: registrar, resource: clubR }),
    ).toBe(true);
    const add = policyFor("club.members.add")!;
    expect(add.requiresMfa({ actor: managerWithoutMfa, resource: clubR })).toBe(true);
    expect(add.requiresMfa({ actor: registrar, resource: clubR })).toBe(false);
  });
});

describe("a group for one occasion (ADR 0101)", () => {
  it("has only the permissions that are said, whoever asks", () => {
    for (const actor of [manager, treasurer, occasionLeader]) {
      const has = PERMISSIONS.filter((p) => permits(actor, p, occasionR));
      expect(has.filter((p) => !OCCASION_PERMISSIONS.has(p))).toEqual([]);
    }
    expect(permits(occasionLeader, "group.members.read", occasionR)).toBe(true);
    for (const p of ["group.dietary.read", "group.sizes.read", "group.fees.read"] as const) {
      expect(permits(occasionLeader, p, occasionR), p).toBe(false);
    }
  });
  it("counts nowhere else in the club, but for making its events", () => {
    const more = PERMISSIONS.filter(
      (p) => permits(occasionLeader, p, clubR) && !permits(plainMember, p, clubR),
    );
    expect(more).toEqual(["club.events.create"]);
  });
  it("gives its leaders nothing in the groups that are in it", () => {
    expect(PERMISSIONS.filter((p) => permits(occasionLeader, p, teamR))).toEqual(
      PERMISSIONS.filter((p) => permits(plainMember, p, teamR)),
    );
  });
});

describe("profileAccess", () => {
  it("grades the relationship", () => {
    expect(profileAccess(parent, personResource(ward, club))).toBe("self");
    expect(profileAccess(registrar, playerInTeam())).toBe("admin");
    expect(profileAccess(coach, playerInTeam({ protected: true }))).toBe("leader");
    expect(profileAccess(teammate, playerInTeam())).toBe("member");
    expect(profileAccess(teammate, playerInTeam({ protected: true }))).toBeNull();
  });
});
