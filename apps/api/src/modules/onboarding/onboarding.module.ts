// SPDX-License-Identifier: AGPL-3.0-only
import type { InstallationClubCreation } from "@laganda/server-kit/club-creation";
import { Module } from "@nestjs/common";

import { API_CONFIG, type ApiConfig } from "../../config.ts";
import { CLUB_CREATION } from "../../platform/infra/club-creation.ts";
import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { AccountsModule, AccountsService } from "../accounts/index.ts";
import { AntiAbuseModule } from "../anti-abuse/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { ClubSetupModule, ClubSetupService } from "../club-setup/index.ts";
import { ClubTypesModule, ClubTypesService } from "../club-types/index.ts";
import { ClubsModule, ClubsService } from "../clubs/index.ts";
import { InvitationsService, JoiningModule } from "../joining/index.ts";
import { MembershipsModule, MembershipsService } from "../memberships/index.ts";
import { PeopleModule, PeopleService } from "../people/index.ts";
import { RolesModule, RolesService } from "../roles/index.ts";
import { ClubCreationController } from "./club-creation.controller.ts";
import { ClubCreationService } from "./club-creation.service.ts";
import { ManagersController } from "./managers.controller.ts";
import { OnboardingController } from "./onboarding.controller.ts";
import { OnboardingService } from "./onboarding.service.ts";

@Module({
  imports: [
    AccountsModule,
    AntiAbuseModule,
    AuthorizationModule,
    ClubsModule,
    ClubSetupModule,
    ClubTypesModule,
    JoiningModule,
    MembershipsModule,
    PeopleModule,
    RolesModule,
  ],
  controllers: [OnboardingController, ClubCreationController, ManagersController],
  providers: [
    {
      provide: OnboardingService,
      inject: [
        DATABASE,
        API_CONFIG,
        ClubsService,
        ClubTypesService,
        MembershipsService,
        RolesService,
        PeopleService,
        AccountsService,
        InvitationsService,
        ClubSetupService,
      ],
      useFactory: (
        db: OptionalDatabase,
        config: ApiConfig,
        clubs: ClubsService,
        clubTypes: ClubTypesService,
        memberships: MembershipsService,
        roles: RolesService,
        people: PeopleService,
        accounts: AccountsService,
        invitations: InvitationsService,
        setup: ClubSetupService,
      ) =>
        new OnboardingService(requireDatabase(db), {
          clubs,
          clubTypes,
          memberships,
          roles,
          people,
          accounts,
          invitations,
          setup,
          defaultCountry: config.DEFAULT_COUNTRY,
        }),
    },
    {
      provide: ClubCreationService,
      inject: [DATABASE, CLUB_CREATION],
      useFactory: (db: OptionalDatabase, clubCreation: InstallationClubCreation) =>
        new ClubCreationService(requireDatabase(db), clubCreation),
    },
  ],
  exports: [OnboardingService],
})
export class OnboardingModule {}
