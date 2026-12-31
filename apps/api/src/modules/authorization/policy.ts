// SPDX-License-Identifier: AGPL-3.0-only
// Policies in code (ADR 0006): one per permission, a pure function of the
// actor's relationships and the resource scope its loader read. Every policy
// has allow and deny tests (authorization.policy.test.ts).

import type {
  DevelopmentYes,
  FilmFactsRow,
  FilmMakers,
  FilmStanding,
  ForumStop,
  FriendShareFacts,
  FriendshipFacts,
  GivenProgrammeFacts,
  GroupKind,
  Permission,
  PostReach,
  ShareFacts,
} from "@laganda/shared";

import type { PersonGroupRow, PersonInClubRow } from "./authorization.repository.ts";
import type { Actor, GroupRef } from "./relationship-set.ts";

export interface ClubResource {
  kind: "club";
  clubId: string;
}

export interface GroupResource extends GroupRef {
  kind: "group";
  archived: boolean;
  ownersCanAppointCoOwners: boolean;
  /** The group's kind (P3.20: what a section or collection has); optional for resources built elsewhere. */
  groupKind?: GroupKind;
}

export interface PersonResource {
  kind: "person";
  personId: string;
  /** The club whose view is asked for (query clubId), or null. */
  clubId: string | null;
  /** The person's profile in that club; null if they never were a member (or no club). */
  inClub: PersonInClubRow | null;
  /** Their open group memberships in that club, with ancestors. */
  groups: PersonGroupRow[];
}

/**
 * A forum (:forumId), or that of a thread (:threadId) or a post (:postId), as
 * it is to the caller (P3.42 part B). Whole years old: null without a birth date.
 */
export interface ForumResource {
  kind: "forum";
  forumId: string;
  age: number | null;
  /** The forum about the service, or one on another subject (part C1). */
  subject: boolean;
  /** It is open to everyone, or to a club of theirs; they read what is written in it. */
  reached: boolean;
  /** Its name and description are theirs to see, whether or not they read it. */
  seen: boolean;
  /** Operators who moderate read it. */
  open: boolean;
  /** A thread or a post in it is asked for: nothing is there for those who do not read it. */
  within: boolean;
  /** They are one of its own moderators. */
  moderates: boolean;
  /** What stops them from writing there. */
  stop: ForumStop | null;
  /** They wrote the post, or the thread's first. */
  mine: boolean;
  /** Its chat to them (part C2): not turned on, on, or on and joined; null: no member. */
  chat: "off" | "on" | "joined" | null;
}

/** Who may create clubs in this installation (CLUB_CREATION, ADR 0018). */
export type ClubCreationMode = "open" | "approval" | "operators_only";

/** The installation as a whole (operator endpoints, club creation); no IDs. */
export interface PlatformResource {
  kind: "platform";
  clubCreation: ClubCreationMode;
}

/** A club manager hand-over proposal (:handoverId), readable by its two parties. */
export interface HandoverResource {
  kind: "handover";
  handoverId: string;
  clubId: string;
  fromPersonId: string;
  toPersonId: string;
}

/** An activity or activity series (:activityId, :seriesId) with its groups (P1.4). */
export interface ActivityResource {
  kind: "activity";
  clubId: string;
  /** The groups that lead it, each with its ancestors (nearest first). */
  groups: readonly GroupRef[];
  /**
   * Groups a section's activity is for without their leading it (ADR 0101
   * decision 8): those chosen, and those below the section that the actor or
   * a ward is in or the actor owns.
   */
  reached?: readonly GroupRef[];
  /**
   * The actor and their wards called up to it, or whose call-up was taken
   * back (P2.10: guests from other groups see and answer it). Optional for
   * resources built elsewhere.
   */
  calledUp?: readonly string[];
}

/** An event with sign-up (:eventId, P1.6) with its audience groups. */
export interface EventResource {
  kind: "event";
  clubId: string;
  audience: "groups" | "club";
  status: string;
  /** The audience groups, each with its ancestors (empty for a club event). */
  groups: readonly GroupRef[];
}

/** An administrator suspension request (:clubId, :suspensionId; P1.15 A3). */
export interface SuspensionResource {
  kind: "administrator_suspension";
  clubId: string;
  suspensionId: string;
  targetPersonId: string;
  requestedByPersonId: string;
  /** The club's administrators who count, now. */
  administrators: number;
}

/**
 * A chat (:chatId within :clubId; P2.1, ADR 0047) with its groups and the
 * memberships of the actor and their wards in it.
 */
export interface ChatResource {
  kind: "chat";
  clubId: string;
  chatId: string;
  chatKind: "channel" | "direct";
  visibility: "open" | "closed" | null;
  archived: boolean;
  createdByPersonId: string | null;
  /** The group's default channel (everyone in the group). */
  defaultForGroupId: string | null;
  /** The group whose leaders its creator writes to (P3.33): nobody manages it. */
  leadersOfGroupId: string | null;
  /** The groups it was made for, with their ancestors (none for direct messages and club channels). */
  groups: readonly GroupRef[];
  /** The actor's membership: active, offered (protected identity) or none. */
  membership: "active" | "offered" | null;
  /** Wards of the actor (full guardian) who are active members (ADR 0047 rule 6). */
  wardMembers: readonly string[];
  /** Children are active members (ADR 0047). */
  hasChildren: boolean;
}

/**
 * A folder of the file archive (:folderId within :clubId; P2.2, ADR 0049):
 * the club's or a group's, and whether its audience includes the actor.
 */
export interface FolderResource {
  kind: "folder";
  clubId: string;
  folderId: string;
  /** The group whose folder it is, with its ancestors (none: the club's). */
  group: GroupRef | null;
  /** The audience that applies includes the actor (or one of their wards). */
  inAudience: boolean;
}

/** A file of the archive (:documentId within :clubId; P2.2), as its folder. */
export interface DocumentResource {
  kind: "document";
  clubId: string;
  documentId: string;
  folderId: string;
  group: GroupRef | null;
  /** The document's audience (its own or its folder's) includes the actor. */
  inAudience: boolean;
}

/**
 * An announcement (:announcementId within :clubId; P2.3, ADR 0053): the
 * club's or a group's, whether the actor (or a ward) reads it (sent, not
 * withdrawn, in its audience) and who wrote it.
 */
export interface AnnouncementResource {
  kind: "announcement";
  clubId: string;
  announcementId: string;
  /** The group whose announcement it is, with its ancestors (none: the club's). */
  group: GroupRef | null;
  inAudience: boolean;
  createdByPersonId: string | null;
}

/** A programme (:programmeId within :clubId; P2.9, ADR 0054) with its groups. */
export interface ProgrammeResource {
  kind: "programme";
  clubId: string;
  programmeId: string;
  /** The groups it is for, each with its ancestors. */
  groups: readonly GroupRef[];
}

/** A programme template (:templateId within :clubId; P2.9): a group's or the club's. */
export interface ProgrammeTemplateResource {
  kind: "programme_template";
  clubId: string;
  templateId: string;
  /** The group whose template it is, with its ancestors (none: the club's). */
  group: GroupRef | null;
}

/**
 * A payment request (:requestId within :clubId; P3.6): who it is for and who
 * pays (a guardian, or the person themselves when null).
 */
export interface PaymentRequestResource {
  kind: "payment_request";
  clubId: string;
  requestId: string;
  personId: string;
  payerPersonId: string | null;
}

/** A payment (:paymentId within :clubId; P3.6) with its request's people. */
export interface PaymentResource {
  kind: "payment";
  clubId: string;
  paymentId: string;
  requestId: string;
  personId: string;
  payerPersonId: string | null;
}

/**
 * An invoice or credit note (:invoiceId within :clubId; P3.7): its payer and
 * the people on its lines.
 */
export interface InvoiceResource {
  kind: "invoice";
  clubId: string;
  invoiceId: string;
  payerPersonId: string;
  personIds: readonly string[];
}

/**
 * A team cash desk (:deskId within :clubId, or the desk of :groupId; P3.8)
 * with its group and ancestors, whether it shares its summary with the
 * families, its receipt folder and status.
 */
export interface CashDeskResource {
  kind: "cash_desk";
  clubId: string;
  deskId: string;
  group: GroupRef;
  sharesSummary: boolean;
  receiptFolderId: string | null;
  status: "active" | "closed";
}

/**
 * A booking request (P3.15, ADR 0079) by :bookingRequestId, or the request of
 * :bookingId: whose it is.
 */
export interface BookingRequestResource {
  kind: "booking_request";
  clubId: string;
  requestId: string;
  /** The group that rents, with its ancestors; null for a person or a blocked time. */
  group: GroupRef | null;
  renterPersonId: string | null;
}

/**
 * A post on the club's public page (P3.11 part B) by :postId: whose it is.
 */
export interface PublicPostResource {
  kind: "public_post";
  clubId: string;
  postId: string;
  /** The team it is about, with its ancestors; null: the club's news. */
  group: GroupRef | null;
  authorPersonId: string | null;
  /** Who reads it (P3.29, ADR 0094). */
  reach: PostReach;
  /** The section it is, or could be, for. */
  section: GroupRef | null;
  /** The caller is one of those it is for now (app.post_access); one for everyone: is in the club. */
  readable: boolean;
  /** Somebody has reported it, and nobody has looked yet. */
  reported: boolean;
}

/**
 * A question about personal data (:caseId within :clubId; P3.31, ADR 0091):
 * who asked, whom it is about, and who gets it now by what their roles hold
 * (app.privacy_case_handlers: never the asker or their family).
 */
export interface PrivacyCaseResource {
  kind: "privacy_case";
  clubId: string;
  caseId: string;
  /** Null: somebody without an account. */
  askedByPersonId: string | null;
  subjectPersonId: string | null;
  handlers: readonly string[];
}

/**
 * A person's own workout (:workoutId; P3.25, ADR 0082): whose, how old they
 * are and who their parents and legal guardians are now. It has no club.
 */
export interface WorkoutResource {
  kind: "workout";
  workoutId: string;
  personId: string;
  /** Null: no birth date is known. */
  age: number | null;
  guardianIds: readonly string[];
}

/**
 * A workout (:workoutId) as a team (:groupId) may get it (P3.25 part D): what
 * was chosen, asked anew at every request.
 */
export interface SharedWorkoutResource {
  kind: "shared_workout";
  workoutId: string;
  groupId: string;
  clubId: string;
  personId: string;
  /** The club has the function on, and the group is one that leaders train. */
  teamOpen: boolean;
  /** Whose workout it is takes part in the team now. */
  participates: boolean;
  facts: ShareFacts;
}

/**
 * A friend's workout (:workoutId; P3.25 part E), read for oneself or, by a
 * guardian, for a child (`?personId`): what decides it, asked anew at every
 * request.
 */
export interface FriendWorkoutResource {
  kind: "friend_workout";
  workoutId: string;
  /** Whose friend it is: for whom it is read. */
  readerId: string;
  readerAge: number | null;
  /** The reader's parents and legal guardians. */
  guardianIds: readonly string[];
  /** The kind the friendship was made as. */
  young: boolean;
  friendship: FriendshipFacts;
  share: FriendShareFacts;
}

/** One of the two friends, with their parents and legal guardians. */
export interface TrainingFriendSide {
  personId: string;
  age: number | null;
  guardianIds: readonly string[];
}
/**
 * A programme that a friend gave (:friendProgrammeId; P3.38 part C): the two,
 * and what it is now, asked anew at every request.
 */
export interface FriendProgrammeResource {
  kind: "friend_programme";
  id: string;
  giver: TrainingFriendSide;
  friend: TrainingFriendSide;
  /** The kind the friendship was made as. */
  young: boolean;
  friendship: FriendshipFacts;
  takenBack: boolean;
  /** Not taken back, and it can still be added. */
  offered: boolean;
  /** A report hides it from the friend. The giver is not told. */
  hidden: boolean;
  /** The friend has a copy. The giver is not told. */
  copied: boolean;
}
/**
 * A plan for one person's development (:planId; P3.41, ADR 0103), with what
 * decides who reads it, asked anew at every request.
 */
export interface DevelopmentPlanResource {
  kind: "development_plan";
  planId: string;
  clubId: string;
  personId: string;
  /** Null without a birth date: nothing is agreed, and the guardians read. */
  age: number | null;
  /** Parents and legal guardians now. */
  guardianIds: readonly string[];
  ended: boolean;
  /** Ended, or turned off by the club or by every team it is with: read only. */
  closed: boolean;
  yes: DevelopmentYes;
  /** Its conversation; null until something is written there (part B). */
  chatId: string | null;
  /** The teams it is with, since when, and whether they use plans now and the person takes part. */
  teams: readonly { groupId: string; chosenAt: string; on: boolean; participates: boolean }[];
}

/**
 * A person's own training programme (:trainingProgrammeId), or a picture or
 * film for one (:trainingMediaId; P3.38, ADR 0100): whose, as a workout.
 */
export interface TrainingProgrammeResource {
  kind: "training_programme";
  /** The programme, or the picture or film, that the address names. */
  id: string;
  personId: string;
  age: number | null;
  guardianIds: readonly string[];
  /** A copy of what a leader gave (part B): guardians read it whole. */
  given: boolean;
  /** Reported, and not judged yet: it is not there for anybody. */
  hidden: boolean;
}

/**
 * A programme that a leader gave (:givenProgrammeId; P3.38 part B), and for
 * whom of the caller and their children it is: asked anew at every request.
 */
export interface GivenProgrammeResource {
  kind: "given_programme";
  id: string;
  clubId: string;
  groupId: string;
  authorId: string;
  facts: GivenProgrammeFacts;
  /** Null as an age: no birth date is known. */
  people: readonly { personId: string; age: number | null }[];
}

/**
 * An activity and what may be filmed there (P4.1), by :activityId, or by
 * :filmId with the film: IDs, and who the caller is in it now. `standing` says
 * who "ska inte filmas", for the service: never to a client but through it.
 */
export interface FilmingResource {
  kind: "filming";
  clubId: string;
  activityId: string;
  groups: readonly GroupRef[];
  calledUp: readonly string[];
  facts: FilmFactsRow;
  standing: FilmStanding;
  learningAge: number;
  /** Took part, and is a member of one of the groups now: never a guest. */
  tookPart: boolean;
  /** For each group what decides whether the caller may film there. */
  maker: readonly {
    groupId: string;
    whoMayFilm: FilmMakers;
    chosen: boolean;
    adult: boolean;
    member: boolean;
  }[];
  film: { id: string; mine: boolean; reported: boolean } | null;
}

export interface Resources {
  filming: FilmingResource;
  platform: PlatformResource;
  club: ClubResource;
  group: GroupResource;
  person: PersonResource;
  handover: HandoverResource;
  activity: ActivityResource;
  event: EventResource;
  administrator_suspension: SuspensionResource;
  chat: ChatResource;
  folder: FolderResource;
  document: DocumentResource;
  announcement: AnnouncementResource;
  programme: ProgrammeResource;
  programme_template: ProgrammeTemplateResource;
  payment_request: PaymentRequestResource;
  payment: PaymentResource;
  invoice: InvoiceResource;
  cash_desk: CashDeskResource;
  booking_request: BookingRequestResource;
  public_post: PublicPostResource;
  privacy_case: PrivacyCaseResource;
  workout: WorkoutResource;
  shared_workout: SharedWorkoutResource;
  friend_workout: FriendWorkoutResource;
  friend_programme: FriendProgrammeResource;
  training_programme: TrainingProgrammeResource;
  given_programme: GivenProgrammeResource;
  development_plan: DevelopmentPlanResource;
  forum: ForumResource;
}
export type ResourceKind = keyof Resources;
export type Resource = Resources[ResourceKind];

export interface PolicyContext<K extends ResourceKind> {
  actor: Actor;
  resource: Resources[K];
}

export interface Policy<K extends ResourceKind = ResourceKind> {
  permission: Permission;
  resource: K;
  allows(context: PolicyContext<K>): boolean;
  /** Allowed only with a second factor (403 mfa-required otherwise). */
  requiresMfa(context: PolicyContext<K>): boolean;
  /** It is so for everyone and everything, not only in some cases. */
  alwaysMfa: boolean;
}

export function definePolicy<K extends ResourceKind>(
  permission: Permission,
  resource: K,
  allows: (context: PolicyContext<K>) => boolean,
  options: { mfa?: boolean | ((context: PolicyContext<K>) => boolean) } = {},
): Policy<K> {
  const mfa = options.mfa ?? false;
  return {
    permission,
    resource,
    allows,
    requiresMfa: typeof mfa === "function" ? mfa : () => mfa,
    alwaysMfa: mfa === true,
  };
}
