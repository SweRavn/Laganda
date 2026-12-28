// SPDX-License-Identifier: AGPL-3.0-only
// Where the installation's own map is (P3.30). Public: the file itself can be
// read by anyone who knows its name, and says nothing about anybody.
import {
  type CurrentMap,
  CurrentMapSchema,
  type MapGlyphsParams,
  MapGlyphsParamsSchema,
  z,
} from "@laganda/shared";
import { Controller, Header, Param, Res } from "@nestjs/common";
import type { FastifyReply } from "fastify";

import { Endpoint } from "../../platform/http/endpoint.ts";
import { glyphFile, isCurrentGlyphs, MapsService } from "./maps.service.ts";

const GlyphsSchema = z
  .custom<Buffer>((value) => Buffer.isBuffer(value))
  .openapi({ type: "string", format: "binary" });

@Controller()
export class MapsController {
  private readonly maps: MapsService;

  constructor(maps: MapsService) {
    this.maps = maps;
  }

  @Endpoint({
    method: "GET",
    path: "maps/current",
    summary: "The map file that is served now: its path, date and area; null without a map",
    tags: ["meta"],
    access: { public: true },
    response: CurrentMapSchema,
  })
  @Header("Cache-Control", "public, max-age=60")
  current(): Promise<CurrentMap> {
    return this.maps.current();
  }

  /** The same for everyone, from memory, and kept by the phone. */
  @Endpoint({
    method: "GET",
    path: "maps/glyphs/:version/:font/:file",
    summary: "The letters of the app's map, 256 characters at a time (MapLibre's glyph files)",
    tags: ["meta"],
    access: { public: true },
    request: { params: MapGlyphsParamsSchema },
    response: GlyphsSchema,
    responseType: "application/x-protobuf",
  })
  glyphs(
    @Param() { version, file }: MapGlyphsParams,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Buffer {
    void reply.headers({
      "content-type": "application/x-protobuf",
      "cache-control": isCurrentGlyphs(version)
        ? "public, max-age=31536000, immutable"
        : "public, max-age=300",
    });
    return glyphFile(file.replace(".pbf", ""));
  }
}
