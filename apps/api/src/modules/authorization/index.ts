// SPDX-License-Identifier: AGPL-3.0-only
// Public interface of the authorization module (ADR 0006, ADR 0022).
export { AuthorizationModule } from "./authorization.module.ts";
export {
  attendanceWithin,
  canEditPublicPost,
  canJoinChat,
  canLeadGroupActivities,
  canManageAnnouncement,
  canManageCashDesk,
  canManageChat,
  canManageDocuments,
  canManageEvent,
  canManageGroupActivities,
  canManageProgramme,
  canManagePublicPage,
  canMarkPublic,
  canPlaceGroupUnder,
  canPostInChat,
  canReadAllGroupActivities,
  canReadBookings,
  canReadCashDesk,
  canReadChat,
  canReadDocuments,
  canReadEvent,
  canReadGroupActivities,
  canReadGroupMembers,
  canReadProgramme,
  canReadPublicPost,
  canReadReachedMembers,
  canRespondInGroup,
  canSendAnnouncements,
  canWritePublicPosts,
  changesGivenProgramme,
  clubPermissions,
  friendProgrammeRights,
  friendWorkoutRights,
  givenPeople,
  groupPermissions,
  isBookingRenter,
  leadsActivity,
  leadsFilming,
  leadsTeam,
  ledReachedGroups,
  looksAtReportedFilm,
  matchToolsOf,
  mayFilmThere,
  parentRefOf,
  paysFor,
  permits,
  type ProfileAccess,
  profileAccess,
  publishesAs,
  publishesInGroup,
  publishesPostAs,
  registerAccess,
  sectionRef,
  seesClubContact,
  seesPrivateRenters,
  takesBackGivenProgramme,
  workoutRights,
} from "./authorization.policy.ts";
export { type FriendProgrammeSide } from "./authorization.policy.ts";
export { AuthorizationService } from "./authorization.service.ts";
export { AuthorizationCache, type ClubRoleNames } from "./authorization-cache.ts";
export {
  type DevelopmentRights,
  developmentRights,
  leadsDevelopmentPlans,
} from "./development-rights.ts";
export { EndpointPolicyCheck, endpointPolicyProblems } from "./endpoint-policies.ts";
export { PersonVisibility, type Visibility } from "./person-visibility.service.ts";
export type {
  ActivityResource,
  AnnouncementResource,
  BookingRequestResource,
  CashDeskResource,
  ChatResource,
  ClubResource,
  DevelopmentPlanResource,
  DocumentResource,
  EventResource,
  FilmingResource,
  FolderResource,
  ForumResource,
  FriendProgrammeResource,
  FriendWorkoutResource,
  GivenProgrammeResource,
  GroupResource,
  PersonResource,
  ProgrammeResource,
  ProgrammeTemplateResource,
  PublicPostResource,
  ResourceKind,
  SharedWorkoutResource,
  TrainingProgrammeResource,
  WorkoutResource,
} from "./policy.ts";
export {
  FamilyPresenter,
  type FamilyViewer,
  type GuardianPerson,
} from "./presenters/family.presenter.ts";
export { MemberImportPresenter } from "./presenters/member-import.presenter.ts";
export {
  type ForumAuthorRow,
  PersonPresenter,
  type PresentablePerson,
  type TrainingFriendRow,
} from "./presenters/person.presenter.ts";
export { PersonProfilePresenter } from "./presenters/person-profile.presenter.ts";
export { PublicPersonPresenter } from "./presenters/public-person.presenter.ts";
export {
  type PresentableRegisterRow,
  type RegisterPerson,
  RegisterPresenter,
} from "./presenters/register.presenter.ts";
export {
  Actor,
  type GroupAssignment,
  type GroupRef,
  type PermissionTarget,
  type RelationshipSet,
  type RoleAssignment,
} from "./relationship-set.ts";
export {
  CurrentAuthorization,
  holdsIn,
  operatorActor,
  operatorTenant,
  type RequestAuthorization,
  resourceOf,
  tenantContext,
} from "./request-authorization.ts";
export { RoleNames, roleNamesOf } from "./role-names.service.ts";
export {
  guardiansSeeTraining,
  TRAINING_AGES,
  trainingAge,
  type TrainingRights,
  trainingRights,
} from "./training-rights.ts";
