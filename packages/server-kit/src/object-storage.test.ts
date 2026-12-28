// SPDX-License-Identifier: AGPL-3.0-only
import { FILM_LIMITS } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import {
  contentDisposition,
  FILM_EXPIRY_RULES,
  ObjectStorage,
  objectStorageConfig,
  objectStorageConfigIssues,
  presignGetUrl,
} from "./object-storage.ts";

describe("object storage", () => {
  it("is off without an endpoint and credentials", () => {
    expect(
      objectStorageConfig({
        S3_REGION: "garage",
        S3_BUCKET_FILES: "files",
        S3_ENDPOINT: "http://s3",
      }),
    ).toBeNull();
  });

  it("has no default region: it is required with an endpoint", () => {
    expect(objectStorageConfigIssues({})).toEqual([]);
    expect(objectStorageConfigIssues({ S3_ENDPOINT: "http://s3" })).toEqual([
      expect.objectContaining({ variable: "S3_REGION" }),
    ]);
    expect(() =>
      objectStorageConfig({
        S3_ENDPOINT: "http://s3",
        S3_BUCKET_FILES: "files",
        S3_ACCESS_KEY_ID: "id",
        S3_SECRET_ACCESS_KEY: "secret",
      }),
    ).toThrow(/S3_REGION/);
  });

  it("pre-signs downloads on the public endpoint, path style", () => {
    const storage = new ObjectStorage({
      endpoint: "http://garage:3900",
      publicEndpoint: "https://s3.example.test",
      region: "garage",
      bucket: "laganda-files",
      accessKeyId: "GKexample",
      secretAccessKey: "secret",
    });
    const url = new URL(
      storage.presignDownload("exports/club/one.csv", { expiresSeconds: 300, filename: 'a"b.csv' }),
    );
    expect(url.origin).toBe("https://s3.example.test");
    expect(url.pathname).toBe("/laganda-files/exports/club/one.csv");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("300");
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("host");
    expect(url.searchParams.get("response-content-disposition")).toBe(
      'attachment; filename="ab.csv"',
    );
  });

  // AWS's documented example of query-string authentication (Signature Version 4).
  it("matches the AWS example signature", () => {
    const url = presignGetUrl({
      url: new URL("https://examplebucket.s3.amazonaws.com/test.txt"),
      region: "us-east-1",
      accessKeyId: "AKIAIOSFODNN7EXAMPLE",
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
      expiresSeconds: 86_400,
      now: new Date("2013-05-24T00:00:00Z"),
    });
    expect(new URL(url).searchParams.get("X-Amz-Signature")).toBe(
      "aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404",
    );
  });
});

describe("a film's parts (P4.1)", () => {
  const storage = new ObjectStorage({
    endpoint: "http://garage:3900",
    publicEndpoint: "https://s3.example.test",
    region: "garage",
    bucket: "laganda-films",
    accessKeyId: "GKexample",
    secretAccessKey: "secret",
  });

  it("signs an address for one part of exactly its size, on the public endpoint", () => {
    const url = new URL(
      storage.presignPart("uploads/c/f", {
        uploadId: "u/1+2",
        partNumber: 3,
        size: 8_388_608,
        expiresSeconds: 3600,
      }),
    );
    expect(url.origin + url.pathname).toBe("https://s3.example.test/laganda-films/uploads/c/f");
    expect(url.searchParams.get("partNumber")).toBe("3");
    expect(url.searchParams.get("uploadId")).toBe("u/1+2");
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("content-length;host");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("3600");
  });

  it("keeps no film longer than a year and a bit, whatever the jobs do", () => {
    expect(FILM_EXPIRY_RULES.map((r) => r.prefix)).toEqual(["uploads/", "films/", "stills/"]);
    for (const rule of FILM_EXPIRY_RULES) {
      expect(rule.days).toBeLessThanOrEqual(FILM_LIMITS.keepLongerDays + 14);
    }
    // The phone gives up after this many days; the storage a day later.
    expect(FILM_EXPIRY_RULES[0].abortDays).toBe(FILM_LIMITS.sendDays + 1);
  });
});

describe("contentDisposition", () => {
  it("names the file as an attachment, with the UTF-8 name when it is not ASCII", () => {
    expect(contentDisposition('plan "v2".pdf')).toBe('attachment; filename="plan v2.pdf"');
    expect(contentDisposition("Matchschema vår.pdf")).toBe(
      "attachment; filename=\"Matchschema v_r.pdf\"; filename*=UTF-8''Matchschema%20v%C3%A5r.pdf",
    );
    expect(contentDisposition("a\nb.txt")).toBe('attachment; filename="ab.txt"');
  });
});
