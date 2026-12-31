// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { scrubSpanAttributes } from "./telemetry-scrub.ts";

describe("scrubSpanAttributes", () => {
  it("removes query strings and personal-data attributes", () => {
    const attributes: Record<string, unknown> = {
      "url.full": "https://laganda.localhost/api/v1/people?search=Anna",
      "http.target": "/api/v1/people?search=Anna",
      "url.query": "search=Anna",
      "http.request.method": "GET",
      "enduser.email": "anna@example.test",
      "db.system": "postgresql",
    };
    scrubSpanAttributes(attributes);
    expect(attributes).toEqual({
      "url.full": "https://laganda.localhost/api/v1/people",
      "http.target": "/api/v1/people",
      "http.request.method": "GET",
      "db.system": "postgresql",
    });
  });

  it("removes the secrets of calendar feeds and answer links from paths", () => {
    const attributes: Record<string, unknown> = {
      "url.full": "https://laganda.localhost/cal/AbCdEf0123456789_-xyz.ics",
      "url.path": "/api/v1/calendar-answers/0123456789abcdef?x=1",
      "http.target": "/answer/0123abc",
    };
    scrubSpanAttributes(attributes);
    expect(attributes).toEqual({
      "url.full": "https://laganda.localhost/cal/[redacted]",
      "url.path": "/api/v1/calendar-answers/[redacted]",
      "http.target": "/answer/[redacted]",
    });
  });

  it("removes the key of another club's question about a film (P4.1)", () => {
    const attributes: Record<string, unknown> = {
      "url.path": "/api/v1/public/film-agreements/0123abc",
      "http.target": "/film-answer/0123abc/send",
      // An address to a film: what makes it work is in the query.
      "url.full": "https://films.example/laganda-films/1/2.mp4?X-Amz-Signature=abc",
    };
    scrubSpanAttributes(attributes);
    expect(attributes).toEqual({
      "url.path": "/api/v1/public/film-agreements/[redacted]",
      "http.target": "/film-answer/[redacted]/send",
      "url.full": "https://films.example/laganda-films/1/2.mp4",
    });
  });

  it("removes the key of a question about another time for a match (P3.42), and no ID", () => {
    const attributes: Record<string, unknown> = {
      "url.path": "/api/v1/public/match-moves/0123abc",
      "http.target": "/match-move/0123abc/send",
      "http.route": "/api/v1/groups/1/match-moves/2",
    };
    scrubSpanAttributes(attributes);
    expect(attributes).toEqual({
      "url.path": "/api/v1/public/match-moves/[redacted]",
      "http.target": "/match-move/[redacted]/send",
      "http.route": "/api/v1/groups/1/match-moves/2",
    });
  });

  it("removes the hash prefix of a breached-password check", () => {
    const attributes: Record<string, unknown> = {
      "url.full": "https://api.pwnedpasswords.com/range/5BAA6",
    };
    scrubSpanAttributes(attributes);
    expect(attributes["url.full"]).toBe("https://api.pwnedpasswords.com/range/[redacted]");
  });
});
