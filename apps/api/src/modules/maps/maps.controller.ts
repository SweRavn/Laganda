// SPDX-License-Identifier: AGPL-3.0-only
// Where the installation's own map is (P3.30). Public: the file itself can be
// read by anyone who knows its name, and says nothing about anybody.
import { type CurrentMap, CurrentMapSchema } from "@laganda/shared";
import { Controller, Header } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import { MapsService } from "./maps.service.ts";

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
}
