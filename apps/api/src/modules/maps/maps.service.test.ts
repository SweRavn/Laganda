// SPDX-License-Identifier: AGPL-3.0-only
import { ObjectStorageError } from "@laganda/server-kit/object-storage";
import { describe, expect, it, vi } from "vitest";

import { MapsService } from "./maps.service.ts";

const document = {
  file: "map-20261227-0123456789ab.pmtiles",
  date: "2026-12-27",
  countries: ["SE", "NO"],
  bounds: [4, 55, 31, 71],
  maxZoom: 15,
  bytes: 5_900_000_000,
  previous: "map-20260901-ba9876543210.pmtiles",
};
const stored = (value: unknown) =>
  vi.fn(() =>
    Promise.resolve(Buffer.from(typeof value === "string" ? value : JSON.stringify(value))),
  );

describe("the map that is served", () => {
  it("says where the file is, its date and area, and nothing about the files kept", async () => {
    const service = new MapsService({ getObject: stored(document) });
    expect(await service.current()).toEqual({
      map: {
        path: "/maps/files/map-20261227-0123456789ab.pmtiles",
        date: "2026-12-27",
        countries: ["SE", "NO"],
        bounds: [4, 55, 31, 71],
        maxZoom: 15,
      },
    });
  });

  it("asks storage once a minute, however many ask, and then finds a renewal", async () => {
    let now = 0;
    const getObject = stored(document);
    const service = new MapsService({ getObject }, () => now);
    await Promise.all([service.current(), service.current(), service.current()]);
    now = 59_999;
    await service.current();
    expect(getObject).toHaveBeenCalledTimes(1);
    getObject.mockResolvedValue(
      Buffer.from(JSON.stringify({ ...document, file: "map-20270301-aaaaaaaaaaaa.pmtiles" })),
    );
    now = 60_000;
    expect((await service.current()).map?.path).toContain("map-20270301-");
  });

  it.each([
    ["no storage", null],
    ["no document", { getObject: () => Promise.resolve(null) }],
    ["no bucket", { getObject: () => Promise.reject(new ObjectStorageError("get", 403)) }],
    [
      "storage that does not answer",
      { getObject: () => Promise.reject(new TypeError("fetch failed")) },
    ],
    ["a document that is not JSON", { getObject: stored("<html>") }],
    ["a file name that leads elsewhere", { getObject: stored({ ...document, file: "../secret" }) }],
  ])("is null with %s", async (_, storage) => {
    expect(await new MapsService(storage).current()).toEqual({ map: null });
  });
});
