// SPDX-License-Identifier: AGPL-3.0-only
// Updates of the server (P3.26 part E, ADR 0084). The API only writes a wish.
// The service on the host (scripts/server-updates.sh) decides: what is checked
// here is checked there again, because a taken-over API could write anything.

import { type ActorContext, audit, type Database, operatorActions } from "@laganda/db";
import {
  HOST_SILENT_MINUTES,
  type RequestServerUpdateInput,
  type ServerRelease,
  type ServerUpdateRequest,
  type ServerUpdates,
  TEST_SERVER_DAYS,
  type TestServerStatus,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import * as repo from "./server-updates.repository.ts";

const DAY_MS = 86_400_000;
/** The public answer is asked for by apps and by production: one look at the tables serves them all. */
const STATUS_MS = 30_000;

/** Whether a release can be asked for, as this server sees it. */
export function toRelease(
  host: repo.HostStateRow["releases"][number],
  now = Date.now(),
): ServerRelease {
  const { signed, testedSince, ...release } = host;
  const ready = testedSince ? Date.parse(testedSince) + TEST_SERVER_DAYS * DAY_MS : null;
  return {
    ...release,
    commit: release.commit ?? null,
    status: !signed ? "unsigned" : ready !== null && ready <= now ? "ready" : "testing",
    readyFrom: ready === null ? null : new Date(ready).toISOString(),
  };
}

const outcome = ({ version, result, finishedAt }: repo.UpdateRow) => ({
  version,
  result,
  finishedAt: finishedAt.toISOString(),
});

/** Of one server: the latest update, and when the version it runs came. */
function of(rows: repo.UpdateRow[], server: "this" | "test") {
  const mine = rows
    .filter((r) => r.server === server)
    .sort((a, b) => b.finishedAt.getTime() - a.finishedAt.getTime());
  return { last: mine[0] ?? null, ok: mine.find((r) => r.result === "ok") ?? null };
}

export class ServerUpdatesService {
  private readonly db: Database;
  private readonly running: { version: string; commit: string; testServer: boolean };
  private status: { until: number; answer: Promise<TestServerStatus> } | null = null;

  constructor(db: Database, running: { version: string; commit: string; testServer: boolean }) {
    this.db = db;
    this.running = running;
  }

  read(operator: ActorContext): Promise<ServerUpdates> {
    return this.db.withActor(operator, async (tx) => {
      const host = await repo.hostState(tx, HOST_SILENT_MINUTES);
      const updates = await repo.lastUpdates(tx);
      const request = await repo.latestRequest(tx);
      const own = of(updates, "this");
      const test = of(updates, "test");
      return {
        host: {
          answers: host !== null && !host.silent,
          onHold: host?.onHold ?? false,
          reportedAt: host?.reportedAt.toISOString() ?? null,
        },
        server: {
          version: this.running.version,
          followsMain: this.running.testServer,
          updatedAt: own.ok?.finishedAt.toISOString() ?? null,
          last: own.last && { ...outcome(own.last), detail: own.last.detail },
        },
        approval: host?.approval ?? { on: false, keys: [] },
        testServer: host?.testCheckedAt
          ? {
              answers: host.testAnswers === true,
              checkedAt: host.testCheckedAt.toISOString(),
              version: host.testVersion,
              updatedAt: host.testUpdatedAt?.toISOString() ?? null,
              last: test.last && outcome(test.last),
            }
          : null,
        releases: (host?.releases ?? []).map((r) => toRelease(r)),
        request,
      };
    });
  }

  async request(
    operator: ActorContext,
    { version, urgent, reason, approval }: RequestServerUpdateInput,
  ): Promise<ServerUpdateRequest> {
    // The test server follows main by itself.
    if (this.running.testServer) throw new DomainError("server_update_not_offered");
    return this.db.withActor(operator, async (tx) => {
      // Two presses are one update: the second gets the first one's answer.
      const open = await repo.latestRequest(tx);
      if (open && open.finishedAt === null) return sameOr(open, version);

      const host = await repo.hostState(tx, HOST_SILENT_MINUTES);
      if (!host || host.silent) throw new DomainError("server_updates_silent");
      if (host.onHold) throw new DomainError("server_updates_on_hold");
      const release = host.releases.find((r) => r.version === version);
      const status = release && toRelease(release).status;
      if (!status || status === "unsigned") throw new DomainError("server_update_not_offered");
      if (status === "testing" && !urgent) throw new DomainError("server_update_not_tested");

      // The host checks what the approval says; here only that there is one (ADR 0110).
      const wanted = host.approval?.on === true;
      if (wanted && !approval) throw new DomainError("server_update_not_approved");

      const written = await repo.insertRequest(
        tx,
        version,
        status === "testing",
        wanted && approval ? approval : null,
      );
      if (!written) {
        const other = await repo.latestRequest(tx);
        // Something else than a version may be under way (part E2).
        if (!other || other.finishedAt !== null) throw new DomainError("server_update_under_way");
        return sameOr(other, version);
      }
      const event = {
        action: "platform.update.requested",
        resourceType: "server_update_request",
        resourceId: written.id,
      } as const;
      await audit.record(tx, event);
      // The host does not see a request without this row and its reason.
      await operatorActions.record(tx, { ...event, reason });
      return written;
    });
  }

  /** For anybody: a version is public (/meta/version), and nothing else is said. */
  testServerStatus(): Promise<TestServerStatus> {
    if (!this.running.testServer) throw new DomainError("not_found");
    if (!this.status || this.status.until < Date.now()) {
      const answer = this.lookAtOwnUpdates();
      this.status = { until: Date.now() + STATUS_MS, answer };
      // A failed look is not kept.
      answer.catch(() => (this.status = null));
    }
    return this.status.answer;
  }

  private async lookAtOwnUpdates(): Promise<TestServerStatus> {
    const rows = await this.db.withSystem("ops:test_server", {}, (tx) => repo.lastUpdates(tx));
    const { last, ok } = of(rows, "this");
    return {
      version: this.running.version,
      commit: this.running.commit,
      updatedAt: ok?.finishedAt.toISOString() ?? null,
      last: last && outcome(last),
    };
  }
}

function sameOr(open: ServerUpdateRequest, version: string): ServerUpdateRequest {
  if (open.version !== version) throw new DomainError("server_update_under_way");
  return open;
}
