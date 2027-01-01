// SPDX-License-Identifier: AGPL-3.0-only
// What the nightly look found (S.8, ADR 0111): `ops.vulnerabilities` and the
// one row of `ops.vulnerability_look`, which the worker writes. Read only.
import type { ActorContext, Database } from "@laganda/db";
import { isSwitchedOn, type Switch } from "@laganda/server-kit/features";
import { advisoryLink, type OpsVulnerabilities, type PageQuery } from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import * as repo from "./vulnerabilities.repository.ts";

export interface VulnerabilitiesDependencies {
  /** FEATURE_VULNERABILITY_WATCH: off, the address is not there (ADR 0107). */
  switchedOn: Switch;
  /** Whether this version says which libraries it has: an image does, the source does not. */
  hasList: () => boolean;
}

const iso = (value: string) => new Date(value).toISOString();

export class VulnerabilitiesService {
  private readonly db: Database;
  private readonly deps: VulnerabilitiesDependencies;
  /** The file is part of the image: what it says once holds while the process lives. */
  private listed: boolean | undefined;

  constructor(db: Database, deps: VulnerabilitiesDependencies) {
    this.db = db;
    this.deps = deps;
  }

  async read(operator: ActorContext, page: PageQuery): Promise<OpsVulnerabilities> {
    if (!isSwitchedOn(this.deps.switchedOn)) throw new DomainError("not_found");
    this.listed ??= this.deps.hasList();
    const { look, rows } = await this.db.withActor(operator, async (tx) => ({
      look: await repo.look(tx),
      rows: await repo.page(tx, page.cursor ?? null, page.limit + 1),
    }));
    const items = rows.slice(0, page.limit);
    return {
      hasList: this.listed,
      look: look.lookedAt
        ? {
            lookedAt: iso(look.lookedAt),
            succeededAt: look.succeededAt ? iso(look.succeededAt) : null,
            failure: look.failure,
            advisories: look.advisories,
            libraries: look.libraries,
          }
        : null,
      found: look.found,
      matter: look.matter,
      items: items.map((row) => ({
        id: row.id,
        advisory: row.advisory,
        aliases: row.aliases,
        library: row.library,
        version: row.version,
        severity: row.severity,
        places: row.places,
        summary: row.summary,
        fixedIn: row.fixedIn,
        link: advisoryLink(row.advisory),
        judgement:
          row.judgement === null
            ? null
            : { reason: row.judgement, until: row.judgedUntil, lapsed: row.lapsed },
        mayMatter: row.matters,
        firstSeenAt: iso(row.firstSeenAt),
      })),
      nextCursor: rows.length > page.limit ? items.at(-1)!.id : null,
    };
  }
}
