// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of a plan for one person's development (P3.41, ADR 0103):
// starting and answering, goals, follow-ups with a leader's draft, which teams
// read it, offers and the two switches. The API checks everything again.

import {
  DEVELOPMENT_PLAN_LIMITS,
  DEVELOPMENT_PLAN_TEXT_VERSION,
  isUuid,
  type StartDevelopmentPlanInput,
  type WriteDevelopmentGoalInput,
  type WriteDevelopmentTemplateInput,
} from "@laganda/shared";

import type { ApiCall, FormAction, InvalidForm } from "./form-action.ts";
import { safeReturnTo } from "./return-to.ts";

const HOME = "/me/development";

const text = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};
const id = (form: FormData, name: string): string | null => {
  const value = text(form, name);
  return isUuid(value) ? value : null;
};
const ids = (form: FormData, ...names: string[]): string[] => [
  ...new Set(
    names
      .flatMap((name) => form.getAll(name))
      .filter((v): v is string => typeof v === "string" && isUuid(v)),
  ),
];
/** `?told=<what>` on the way back: the page says what was done. */
const told = (path: string, what: string) => `${path}${path.includes("?") ? "&" : "?"}told=${what}`;
const home = (form: FormData) => safeReturnTo(text(form, "next"), HOME);
const plan = (form: FormData) => `/development-plans/${text(form, "planId")}`;
const api = (planId: string) => `/api/v1/development-plans/${planId}`;

/** The version that the page showed: another one is read and answered anew. */
const yes = (form: FormData) => ({
  textVersion: Number(text(form, "textVersion")) || DEVELOPMENT_PLAN_TEXT_VERSION + 1,
  childAsked: text(form, "childAsked") === "1",
});

function goal(form: FormData): WriteDevelopmentGoalInput | InvalidForm {
  const words = text(form, "text");
  if (!words) return { invalid: "invalid_input", fields: { text: "required" } };
  return {
    text: words,
    practice: text(form, "practice"),
    exercises: ids(form, "exercise", "add-exercise").slice(
      0,
      DEVELOPMENT_PLAN_LIMITS.exercisesPerGoal,
    ),
    // Only where the form shows them: left out, they stay as they are.
    ...(text(form, "workShown") === "1"
      ? { works: ids(form, "work", "add-work").slice(0, DEVELOPMENT_PLAN_LIMITS.worksPerGoal) }
      : {}),
    ...(text(form, "badgeShown") === "1"
      ? { badges: ids(form, "badge", "add-badge").slice(0, DEVELOPMENT_PLAN_LIMITS.badgesPerGoal) }
      : {}),
    ...(text(form, "programmesShown") === "1" ? { programmes: ids(form, "programme") } : {}),
  };
}

/** A template as the club wrote it: a question on each line, empty lines left out. */
function template(form: FormData): WriteDevelopmentTemplateInput | InvalidForm {
  const name = text(form, "name");
  const questions = text(form, "questions")
    .split(/\r?\n/)
    .map((question) => question.trim())
    .filter(Boolean);
  if (name && questions.length > 0) return { name, questions };
  return {
    invalid: "invalid_input",
    fields: {
      ...(name ? {} : { name: "required" }),
      ...(questions.length > 0 ? {} : { questions: "required" }),
    },
  };
}
const templates = (form: FormData): string | null => {
  const clubId = id(form, "clubId");
  return clubId ? `/api/v1/clubs/${clubId}/development-followup-templates` : null;
};
const clubPage = (form: FormData) => `/clubs/${text(form, "clubId")}/development-plans`;

/** A call below a plan, with one more ID of the form in its address. */
const below =
  (field: string, make: (path: string, form: FormData) => ApiCall | InvalidForm, part: string) =>
  (form: FormData) => {
    const [planId, itemId] = [id(form, "planId"), id(form, field)];
    return planId && itemId ? make(`${api(planId)}/${part}/${itemId}`, form) : null;
  };
const remove = (path: string): ApiCall => ({ path, method: "DELETE" });
/** New words for something one has written. */
const rewrite = (path: string, form: FormData): ApiCall | InvalidForm => {
  const words = text(form, "text");
  return words
    ? { path, method: "PUT", body: { text: words } }
    : { invalid: "invalid_input", fields: { text: "required" } };
};
const conversation = (form: FormData) => `${plan(form)}/conversation`;

export const DEVELOPMENT_ACTIONS: Record<string, FormAction> = {
  // --- The person, or a guardian for a child ---
  "development-start": {
    call: (form) => {
      const [clubId, groupId] = [id(form, "clubId"), id(form, "groupId")];
      if (!clubId) return null;
      if (!groupId) return { invalid: "invalid_input", fields: { groupId: "required" } };
      const personId = id(form, "personId");
      const body: StartDevelopmentPlanInput = {
        ...(personId ? { personId } : {}),
        clubId,
        groupId,
        ...yes(form),
      };
      return { path: "/api/v1/me/development-plans", method: "POST", body };
    },
    done: (_form, result) => {
      const planId = (result as { id?: unknown } | null)?.id;
      return told(typeof planId === "string" ? `/development-plans/${planId}` : HOME, "started");
    },
  },
  "development-decline": {
    call: (form) => {
      const offerId = id(form, "offerId");
      return offerId
        ? { path: `/api/v1/me/development-plan-offers/${offerId}/decline`, method: "POST" }
        : null;
    },
    done: (form) => told(home(form), "declined"),
  },
  "development-consent": {
    call: (form) => {
      const planId = id(form, "planId");
      return planId ? { path: `${api(planId)}/consent`, method: "POST", body: yes(form) } : null;
    },
    done: (form) => told(plan(form), "started"),
  },
  "development-end": {
    call: (form) => {
      const planId = id(form, "planId");
      return planId ? { path: `${api(planId)}/end`, method: "POST" } : null;
    },
    done: (form) => told(plan(form), "ended"),
  },
  "development-team-add": {
    call: below("groupId", (path) => ({ path, method: "PUT" }), "teams"),
    done: (form) => told(plan(form), "team"),
  },
  "development-team-remove": {
    call: below("groupId", remove, "teams"),
    done: (form) => told(plan(form), "teamRemoved"),
  },
  // --- Goals ---
  "development-goal-add": {
    call: (form) => {
      const planId = id(form, "planId");
      if (!planId) return null;
      const body = goal(form);
      return "invalid" in body ? body : { path: `${api(planId)}/goals`, method: "POST", body };
    },
    done: (form) => told(plan(form), text(form, "decides") === "1" ? "goal" : "proposed"),
  },
  "development-goal-update": {
    call: below(
      "goalId",
      (path, form) => {
        const body = goal(form);
        return "invalid" in body ? body : { path, method: "PUT", body };
      },
      "goals",
    ),
    done: (form) => told(plan(form), "goal"),
  },
  "development-goal-status": {
    call: (form) => {
      const [planId, goalId, status] = [
        id(form, "planId"),
        id(form, "goalId"),
        text(form, "status"),
      ];
      return planId && goalId && ["active", "reached", "closed"].includes(status)
        ? { path: `${api(planId)}/goals/${goalId}/status`, method: "PUT", body: { status } }
        : null;
    },
    done: (form) => told(plan(form), "goal"),
  },
  "development-goal-remove": {
    call: below("goalId", remove, "goals"),
    done: (form) => told(plan(form), "goalRemoved"),
  },
  // --- Follow-ups; a leader's draft is for the writer alone ---
  "development-followup-add": {
    call: (form) => {
      const planId = id(form, "planId");
      if (!planId) return null;
      const words = text(form, "text");
      if (!words) return { invalid: "invalid_input", fields: { text: "required" } };
      const day = text(form, "day");
      const body = { text: words, goalId: id(form, "goalId") };
      return text(form, "as") === "draft"
        ? { path: `${api(planId)}/draft`, method: "PUT", body }
        : {
            path: `${api(planId)}/followups`,
            method: "POST",
            body: { ...body, ...(day ? { day } : {}) },
          };
    },
    done: (form) => told(plan(form), text(form, "as") === "draft" ? "draft" : "followup"),
  },
  "development-draft-remove": {
    call: (form) => {
      const planId = id(form, "planId");
      return planId ? remove(`${api(planId)}/draft`) : null;
    },
    done: (form) => told(plan(form), "draftRemoved"),
  },
  "development-followup-update": {
    call: below("followupId", rewrite, "followups"),
    done: (form) => told(plan(form), "followup"),
  },
  "development-followup-remove": {
    call: below("followupId", remove, "followups"),
    done: (form) => told(plan(form), "followupRemoved"),
  },
  // --- The day for the next one, and the club's templates (part C) ---
  "development-next-followup": {
    call: (form) => {
      const planId = id(form, "planId");
      if (!planId) return null;
      const day = text(form, "day");
      return day
        ? { path: `${api(planId)}/next-followup`, method: "PUT", body: { day } }
        : { invalid: "invalid_input", fields: { day: "required" } };
    },
    done: (form) => told(plan(form), "next"),
  },
  "development-next-followup-remove": {
    call: (form) => {
      const planId = id(form, "planId");
      return planId
        ? { path: `${api(planId)}/next-followup`, method: "PUT", body: { day: null } }
        : null;
    },
    done: (form) => told(plan(form), "nextRemoved"),
  },
  "development-template-add": {
    call: (form) => {
      const path = templates(form);
      if (!path) return null;
      const body = template(form);
      return "invalid" in body ? body : { path, method: "POST", body };
    },
    done: (form) => told(clubPage(form), "template"),
  },
  "development-template-update": {
    call: (form) => {
      const [path, templateId] = [templates(form), id(form, "templateId")];
      if (!path || !templateId) return null;
      const body = template(form);
      return "invalid" in body ? body : { path: `${path}/${templateId}`, method: "PUT", body };
    },
    done: (form) => told(clubPage(form), "template"),
  },
  "development-template-remove": {
    call: (form) => {
      const [path, templateId] = [templates(form), id(form, "templateId")];
      return path && templateId ? remove(`${path}/${templateId}`) : null;
    },
    done: (form) => told(clubPage(form), "templateRemoved"),
  },
  // --- The conversation (part B) ---
  "development-message-add": {
    call: (form) => {
      const planId = id(form, "planId");
      if (!planId) return null;
      const words = text(form, "text");
      return words
        ? {
            path: `${api(planId)}/conversation/messages`,
            method: "POST",
            body: { text: words, goalId: id(form, "goalId") },
          }
        : { invalid: "invalid_input", fields: { text: "required" } };
    },
    done: conversation,
  },
  "development-message-update": {
    call: below("messageId", rewrite, "conversation/messages"),
    done: (form) => told(conversation(form), "messageChanged"),
  },
  "development-message-remove": {
    call: below("messageId", remove, "conversation/messages"),
    done: (form) => told(conversation(form), "messageRemoved"),
  },
  "development-message-report": {
    call: below(
      "messageId",
      (path, form) => {
        const note = text(form, "note");
        return {
          path: `${path}/report`,
          method: "POST",
          body: { reason: text(form, "reason"), ...(note ? { note } : {}) },
        };
      },
      "conversation/messages",
    ),
    done: (form) => told(conversation(form), "messageReported"),
  },
  // --- A team's leaders, and the club ---
  "development-offer": {
    call: (form) => {
      const [groupId, personId] = [id(form, "groupId"), id(form, "personId")];
      if (!groupId) return null;
      return personId
        ? {
            path: `/api/v1/groups/${groupId}/development-plan-offers`,
            method: "POST",
            body: { personId },
          }
        : { invalid: "invalid_input", fields: { personId: "required" } };
    },
    done: (form) => told(`/groups/${text(form, "groupId")}/development-plans`, "offered"),
  },
  "development-team-plans": {
    call: (form) => {
      const groupId = id(form, "groupId");
      return groupId
        ? {
            path: `/api/v1/groups/${groupId}/development-plan-settings`,
            method: "PUT",
            body: { plansOn: text(form, "on") === "true" },
          }
        : null;
    },
    done: (form) => `/groups/${text(form, "groupId")}/development-plans`,
  },
  "development-club-plans": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const reason = text(form, "withoutAssessment");
      return clubId
        ? {
            path: `/api/v1/clubs/${clubId}/development-plan-settings`,
            method: "PUT",
            body: {
              plansOn: text(form, "on") === "true",
              ...(reason ? { withoutAssessment: { reason } } : {}),
            },
          }
        : null;
    },
    done: clubPage,
  },
};
