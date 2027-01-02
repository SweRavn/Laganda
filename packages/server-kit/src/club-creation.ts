// SPDX-License-Identifier: AGPL-3.0-only
// Who may start a club now (ADR 0018): the operators' choice in the console
// before CLUB_CREATION in `.env`. Kept in memory as the installation's
// functions are (features.ts): no request reads it from the database. Ask
// when it is needed; a copy is wrong after the first change.
import {
  CLUB_CREATION_CHANGED_CHANNEL,
  type ClubCreationChoice,
  type ClubCreationMode,
} from "@laganda/shared";

import { InstallationSettings, type InstallationSettingsOptions } from "./installation-settings.ts";

/** CLUB_CREATION, or its default: open on the hosted service, operators only when self-hosted. */
export const clubCreationFromEnv = (config: {
  CLUB_CREATION?: ClubCreationMode | undefined;
  DEPLOYMENT_MODE: "hosted" | "self_hosted";
}): ClubCreationMode =>
  config.CLUB_CREATION ?? (config.DEPLOYMENT_MODE === "hosted" ? "open" : "operators_only");

export const resolveClubCreation = (
  env: ClubCreationMode,
  choice: ClubCreationChoice,
): ClubCreationMode => (choice === "env" ? env : choice);

export interface InstallationClubCreationOptions extends InstallationSettingsOptions<ClubCreationChoice> {
  env: ClubCreationMode;
}

export class InstallationClubCreation extends InstallationSettings<
  ClubCreationChoice,
  InstallationClubCreationOptions
> {
  readonly env: ClubCreationMode;
  private current: ClubCreationMode;

  constructor(options: InstallationClubCreationOptions) {
    super(CLUB_CREATION_CHANGED_CHANNEL, options);
    this.env = options.env;
    // Not known what the console says: nobody but an operator, until it is.
    this.current = this.known ? options.env : "operators_only";
  }

  /** What counts now. */
  get mode(): ClubCreationMode {
    return this.current;
  }

  protected adopt(choice: ClubCreationChoice): void {
    const mode = resolveClubCreation(this.env, choice);
    if (mode === this.current) return;
    this.current = mode;
    this.options.logger?.info({ mode }, "who may create clubs");
  }

  protected unread(error: unknown): void {
    this.options.logger?.warn(
      { err: error, known: this.known },
      "could not read who may create clubs",
    );
  }
}
