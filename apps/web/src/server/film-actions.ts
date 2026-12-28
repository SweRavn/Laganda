// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of film for the team's own learning (P4.1 part A): the club's
// and the group's settings, taking a film down and looking at one that is
// hidden, the other club's question, "Ska inte filmas" and requests from
// outside. A film itself is only made in the app. The API checks everything.

import {
  FILM_MAKERS,
  FILM_REQUEST_OUTCOMES,
  isUuid,
  type UpdateClubFilmSettingsInput,
  type UpdateGroupFilmSettingsInput,
} from "@laganda/shared";

import type { ApiCall, FormAction, InvalidForm } from "./form-action.ts";

const text = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};
const id = (form: FormData, name: string): string | null => {
  const value = text(form, name);
  return isUuid(value) ? value : null;
};
const makers = (form: FormData) => FILM_MAKERS.find((m) => m === text(form, "who")) ?? null;
/** Empty: as the club, or the longest time. */
function days(form: FormData): number | null | InvalidForm {
  const typed = text(form, "days");
  if (typed === "") return null;
  return /^\d{1,2}$/.test(typed) && Number(typed) > 0
    ? Number(typed)
    : { invalid: "invalid_input", fields: { days: "invalid_input" } };
}

function clubSettings(form: FormData): UpdateClubFilmSettingsInput | InvalidForm {
  if (form.has("on")) {
    const reason = text(form, "withoutAssessment");
    return {
      learningOn: text(form, "on") === "true",
      ...(reason ? { withoutAssessment: { reason } } : {}),
    };
  }
  if (form.has("who")) return { whoMayFilm: makers(form) };
  const keepDays = days(form);
  return typeof keepDays === "object" && keepDays !== null ? keepDays : { keepDays };
}

/** One part of the page at a time: what its form has. */
function groupSettings(form: FormData): UpdateGroupFilmSettingsInput | InvalidForm {
  const on = text(form, "on");
  if (on) return { learningOn: on === "inherit" ? null : on === "true" };
  if (form.has("who")) return { whoMayFilm: makers(form) };
  if (form.has("chosen")) {
    return {
      chosenPersonIds: form.getAll("person").filter((p) => typeof p === "string" && isUuid(p)),
    } as UpdateGroupFilmSettingsInput;
  }
  if (form.has("reason")) return { underAgeReason: text(form, "reason") || null };
  const keepDays = days(form);
  return typeof keepDays === "object" && keepDays !== null ? keepDays : { keepDays };
}

const put = (path: string, body: object | InvalidForm): ApiCall | InvalidForm =>
  "invalid" in body ? body : { path, method: "PUT", body };

const filmsPage = (form: FormData) => `/activities/${text(form, "activityId")}/films`;
const onFilm = (
  form: FormData,
  path: string,
  method: ApiCall["method"],
  body?: unknown,
): ApiCall | null => {
  const filmId = id(form, "filmId");
  return filmId && id(form, "activityId")
    ? { path: `/api/v1/films/${filmId}/${path}`, method, ...(body ? { body } : {}) }
    : null;
};

export const FILM_ACTIONS: Record<string, FormAction> = {
  "film-club-settings": {
    call: (form) => {
      const clubId = id(form, "clubId");
      return clubId ? put(`/api/v1/clubs/${clubId}/film-settings`, clubSettings(form)) : null;
    },
    done: (form) => `/clubs/${text(form, "clubId")}/film`,
  },
  "film-group-settings": {
    call: (form) => {
      const groupId = id(form, "groupId");
      return groupId ? put(`/api/v1/groups/${groupId}/film-settings`, groupSettings(form)) : null;
    },
    done: (form) => `/groups/${text(form, "groupId")}/film`,
  },
  "film-question-answer": {
    call: (form) => {
      const [groupId, agreementId] = [id(form, "groupId"), id(form, "agreementId")];
      const answer = text(form, "answer");
      return groupId && agreementId && (answer === "yes" || answer === "no")
        ? {
            path: `/api/v1/groups/${groupId}/film-agreements/${agreementId}`,
            method: "PUT",
            body: { answer },
          }
        : null;
    },
    done: (form) => `/groups/${text(form, "groupId")}/film`,
  },
  "film-take-down": {
    call: (form) => onFilm(form, "take-down", "POST"),
    done: filmsPage,
  },
  "film-keep": {
    call: (form) =>
      text(form, "looked") === "1" && text(form, "seen")
        ? onFilm(form, "keep", "POST", { notInPicture: true, seen: text(form, "seen") })
        : null,
    done: filmsPage,
  },
  "film-keep-longer": {
    call: (form) =>
      /^\d{4}-\d{2}-\d{2}$/.test(text(form, "keepUntil"))
        ? onFilm(form, "keep-until", "PUT", { keepUntil: text(form, "keepUntil") })
        : { invalid: "film_keep_date", fields: { keepUntil: "film_keep_date" } },
    done: filmsPage,
  },
  "film-report": {
    call: (form) => {
      const about = text(form, "about");
      return about ? onFilm(form, "report", "POST", { about }) : null;
    },
    done: (form) => `${filmsPage(form)}?reported=1`,
  },
  // A team in the service. A link to send has a route of its own (actions/film-link).
  "film-ask-team": {
    call: (form) => {
      const [activityId, clubId, groupId] = [
        id(form, "activityId"),
        id(form, "teamClubId"),
        id(form, "teamGroupId"),
      ];
      return activityId && clubId && groupId
        ? {
            path: `/api/v1/activities/${activityId}/film-agreement`,
            method: "PUT",
            body: { team: { clubId, groupId } },
          }
        : null;
    },
    done: filmsPage,
  },
  "film-objection": {
    call: (form) => {
      const [personId, clubId] = [id(form, "personId"), id(form, "clubId")];
      return personId && clubId
        ? {
            path: `/api/v1/me/film-objections/${personId}`,
            method: "PUT",
            body: { clubId, objected: text(form, "objected") === "true" },
          }
        : null;
    },
    done: () => "/me/film",
  },
  "film-request-close": {
    call: (form) => {
      const [clubId, requestId] = [id(form, "clubId"), id(form, "requestId")];
      const outcome = FILM_REQUEST_OUTCOMES.find((o) => o === text(form, "outcome"));
      return clubId && requestId && outcome
        ? {
            path: `/api/v1/clubs/${clubId}/film-requests/${requestId}/close`,
            method: "POST",
            body: { outcome },
          }
        : null;
    },
    done: (form) => `/clubs/${text(form, "clubId")}/film/requests`,
  },
};
