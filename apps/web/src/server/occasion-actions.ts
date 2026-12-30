// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of groups for one occasion (P3.39 part C, ADR 0101): making
// one, its last day, asking teams and taking them out, and a team's answer.
// The API checks everything again.
import {
  type AddOccasionGroupsInput,
  type AnswerOccasionInput,
  type CreateOccasionInput,
  isUuid,
  type UpdateOccasionInput,
} from "@laganda/shared";

import type { FormAction } from "./form-action.ts";

const text = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};
const id = (form: FormData, name: string): string | null => {
  const value = text(form, name);
  return isUuid(value) ? value : null;
};
const ids = (form: FormData, name: string): string[] =>
  form.getAll(name).filter((v): v is string => typeof v === "string" && isUuid(v));
const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
/** The temporary group's own page about its teams. */
const page = (form: FormData) => `/groups/${text(form, "groupId")}/occasion`;
/** The team's page with its questions. */
const teamPage = (form: FormData) => `/groups/${text(form, "teamId")}/occasions`;

export const OCCASION_ACTIONS: Record<string, FormAction> = {
  "occasion-create": {
    call: (form) => {
      const clubId = id(form, "clubId");
      if (!clubId) return null;
      const [name, lastDay] = [text(form, "name"), text(form, "lastDay")];
      const fields: Record<string, string> = {
        ...(name ? {} : { name: "required" }),
        ...(isDay(lastDay) ? {} : { lastDay: "required" }),
      };
      if (Object.keys(fields).length > 0) return { invalid: "invalid_input", fields };
      return {
        path: `/api/v1/clubs/${clubId}/occasions`,
        method: "POST",
        body: { name, lastDay, groupIds: ids(form, "memberGroupId") } satisfies CreateOccasionInput,
      };
    },
    apiFields: { groupIds: "memberGroupId" },
    done: (form, result) => {
      const made = (result as { groupId?: unknown } | null)?.groupId;
      return typeof made === "string" && isUuid(made)
        ? `/groups/${made}/occasion?created=1`
        : `/clubs/${text(form, "clubId")}/groups`;
    },
  },
  "occasion-last-day": {
    call: (form) => {
      const groupId = id(form, "groupId");
      const lastDay = text(form, "lastDay");
      if (!groupId) return null;
      if (!isDay(lastDay)) return { invalid: "invalid_input", fields: { lastDay: "required" } };
      return {
        path: `/api/v1/groups/${groupId}/occasion`,
        method: "PATCH",
        body: { lastDay } satisfies UpdateOccasionInput,
      };
    },
    done: (form) => `${page(form)}?saved=1`,
  },
  /** Its name: all that the group's settings change for it. */
  "occasion-rename": {
    call: (form) => {
      const groupId = id(form, "groupId");
      const name = text(form, "name");
      if (!groupId) return null;
      if (!name) return { invalid: "invalid_input", fields: { name: "required" } };
      return { path: `/api/v1/groups/${groupId}`, method: "PATCH", body: { name } };
    },
    done: (form) => `/groups/${text(form, "groupId")}?updated=1`,
  },
  "occasion-add-groups": {
    call: (form) => {
      const groupId = id(form, "groupId");
      const groupIds = ids(form, "memberGroupId");
      if (!groupId || groupIds.length === 0) return null;
      return {
        path: `/api/v1/groups/${groupId}/occasion/groups`,
        method: "POST",
        body: { groupIds } satisfies AddOccasionGroupsInput,
      };
    },
    done: (form) => `${page(form)}?added=1`,
  },
  /** Takes a team out, or the question to it back. */
  "occasion-remove-group": {
    call: (form) => {
      const [groupId, memberGroupId] = [id(form, "groupId"), id(form, "memberGroupId")];
      return groupId && memberGroupId
        ? { path: `/api/v1/groups/${groupId}/occasion/groups/${memberGroupId}`, method: "DELETE" }
        : null;
    },
    done: (form) => `${page(form)}?${text(form, "asked") === "1" ? "withdrawn" : "removed"}=1`,
  },
  "occasion-answer": {
    call: (form) => {
      const [teamId, occasionId] = [id(form, "teamId"), id(form, "occasionId")];
      const answer = text(form, "answer");
      if (!teamId || !occasionId || (answer !== "yes" && answer !== "no")) return null;
      return {
        path: `/api/v1/groups/${teamId}/occasions/${occasionId}`,
        method: "PUT",
        body: { answer } satisfies AnswerOccasionInput,
      };
    },
    done: (form) => `${teamPage(form)}?answered=${text(form, "answer") === "yes" ? "yes" : "no"}`,
  },
  "occasion-leave": {
    call: (form) => {
      const [teamId, occasionId] = [id(form, "teamId"), id(form, "occasionId")];
      return teamId && occasionId
        ? { path: `/api/v1/groups/${teamId}/occasions/${occasionId}`, method: "DELETE" }
        : null;
    },
    done: (form) => `${teamPage(form)}?ended=1`,
  },
};
