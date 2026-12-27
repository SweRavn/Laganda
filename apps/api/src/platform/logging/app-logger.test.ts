// SPDX-License-Identifier: AGPL-3.0-only
// What is logged of an error is a code or its kind, never its message.
import { describe, expect, it } from "vitest";

import { DomainError } from "../domain/domain-error.ts";
import { errorCode } from "./app-logger.ts";

describe("errorCode", () => {
  it("is a code, the first cause's when the error has none, or the error's kind", () => {
    const database = Object.assign(new Error("Key (email)=(anna@example.test)"), { code: "23505" });
    expect(errorCode(new DomainError("not_found"))).toBe("not_found");
    expect(errorCode(database)).toBe("23505");
    expect(errorCode(new Error("Failed query, params: Anna", { cause: database }))).toBe("23505");
    expect(errorCode(new TypeError("Anna is not a function"))).toBe("TypeError");
    expect(errorCode(Object.assign(new Error("x"), { code: "Anna Andersson" }))).toBe("Error");
    expect(errorCode("Anna")).toBe("unexpected");
  });
});
