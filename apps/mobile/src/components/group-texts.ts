// SPDX-License-Identifier: AGPL-3.0-only
// What things are called in a group (ADR 0093), on the screens that do not
// have the group at hand: it is cached from the group's own screen.
import { groupTexts } from "@laganda/i18n";

import { useGroup } from "../api/queries.ts";

export const useGroupTexts = (groupId: string) => groupTexts(useGroup(groupId).data?.profile);
