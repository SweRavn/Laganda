// SPDX-License-Identifier: AGPL-3.0-only
// Public interface of the integrations module (P3.15 part D, ADR 0051): a
// club's connections to systems outside, and the job that keeps them in
// step. The module behind a capability registers an IntegrationHandler.
export { IntegrationsModule } from "./integrations.module.ts";
export {
  type IntegrationCall,
  type IntegrationHandler,
  type IntegrationRun,
  IntegrationsService,
} from "./integrations.service.ts";
