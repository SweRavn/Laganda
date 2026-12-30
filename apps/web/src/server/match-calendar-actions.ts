// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of a team's calendar links (P3.43 part A): look at a calendar
// (nothing is stored; the page shows it from the API's sealed token), take
// its matches in, read it again, what a leader says about one match, and
// taking the link away. The address goes to the API and nowhere else: never
// into an address of ours, nor into what a form remembers.

import { calendarAddressProblem, isUuid, MATCH_CALENDAR_LIMITS } from "@laganda/shared";

import type { ApiCall, FormAction } from "./form-action.ts";
import { safeReturnTo } from "./return-to.ts";

const text = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};
const id = (form: FormData, name: string): string | null => {
  const value = text(form, name);
  return isUuid(value) ? value : null;
};
const page = (form: FormData) => `/groups/${id(form, "groupId") ?? ""}/match-calendars`;
const withParam = (path: string, key: string) => `${path}${path.includes("?") ? "&" : "?"}${key}=1`;

/** One of the team's links: `/groups/<group>/match-calendars/<link>`, below the API. */
function link(form: FormData): string | null {
  const groupId = id(form, "groupId");
  const calendarId = id(form, "calendarId");
  return groupId && calendarId ? `/api/v1/groups/${groupId}/match-calendars/${calendarId}` : null;
}

/** The match's own page: from there one goes back to it. */
const back = (form: FormData) => safeReturnTo(text(form, "back"), page(form));

/** What the button says: `<action>`, or `link:<activity>`. */
export function decisionOf(value: string): Record<string, string> | null {
  const [action = "", activityId] = value.split(":");
  if (action === "link") {
    return activityId && isUuid(activityId) ? { action, activityId } : null;
  }
  return ["add", "leave_out", "keep", "cancel"].includes(action) ? { action } : null;
}

export const MATCH_CALENDAR_ACTIONS: Record<string, FormAction> = {
  "match-calendar-preview": {
    call: (form) => {
      const groupId = id(form, "groupId");
      if (!groupId) return null;
      const path = `/api/v1/groups/${groupId}/match-calendars/preview`;
      const token = text(form, "calendar");
      const teamName = text(form, "teamName");
      if (token)
        return { path, method: "POST", body: { token, ...(teamName ? { teamName } : {}) } };
      const address = text(form, "address");
      const problem =
        address.length > MATCH_CALENDAR_LIMITS.address
          ? "invalid"
          : calendarAddressProblem(address);
      if (problem) {
        const code = `match_calendar_${problem}`;
        return { invalid: code, fields: { address: code } };
      }
      return { path, method: "POST", body: { address } };
    },
    done: (form, result) => {
      const seen = result as { token?: unknown; teamName?: unknown } | null;
      if (typeof seen?.token !== "string") return page(form);
      const query = new URLSearchParams({ calendar: seen.token });
      if (text(form, "teamName") && typeof seen.teamName === "string") {
        query.set("team", seen.teamName);
      }
      return `${page(form)}?${query.toString()}`;
    },
  },
  "match-calendar-connect": {
    call: (form) => {
      const groupId = id(form, "groupId");
      const taken = new Set(form.getAll("take"));
      return groupId
        ? {
            path: `/api/v1/groups/${groupId}/match-calendars`,
            method: "POST",
            body: {
              token: text(form, "calendar"),
              teamName: text(form, "teamName"),
              leaveOut: form
                .getAll("match")
                .filter((k): k is string => typeof k === "string" && !taken.has(k)),
            },
          }
        : null;
    },
    done: (form) => withParam(page(form), "added"),
  },
  "match-calendar-check": {
    call: (form): ApiCall | null => {
      const path = link(form);
      return path ? { path: `${path}/check`, method: "POST" } : null;
    },
    done: (form) => withParam(page(form), "updated"),
  },
  "match-calendar-decide": {
    call: (form): ApiCall | null => {
      const path = link(form);
      const entryId = id(form, "entryId");
      const body = decisionOf(text(form, "decision"));
      return path && entryId && body
        ? { path: `${path}/entries/${entryId}/decision`, method: "POST", body }
        : null;
    },
    done: back,
  },
  // From the match itself: its time and place are the team's to decide again.
  "match-calendar-unlink": {
    call: (form): ApiCall | null => {
      const path = link(form);
      const entryId = id(form, "entryId");
      return path && entryId
        ? {
            path: `${path}/entries/${entryId}/decision`,
            method: "POST",
            body: { action: "leave_out" },
          }
        : null;
    },
    done: (form) => {
      const activityId = id(form, "activityId");
      return activityId ? `/activities/${activityId}?edit=1&unlinked=1` : page(form);
    },
  },
  "match-calendar-remove": {
    call: (form): ApiCall | null => {
      const path = link(form);
      // Not "matches": a field of that name hides the form element's own function.
      const matches = text(form, "coming");
      return path && (matches === "keep" || matches === "remove")
        ? { path: `${path}?matches=${matches}`, method: "DELETE" }
        : null;
    },
    done: (form) => withParam(page(form), "removed"),
  },
};
