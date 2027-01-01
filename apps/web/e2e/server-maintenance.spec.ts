// SPDX-License-Identifier: AGPL-3.0-only
// The rest of the server from the web (P3.26 part E2): what the page says
// there is to do, what each button means before it is pressed, why a button is
// not there, and a request followed from "waiting" to its outcome, also while
// nothing answers in the middle of a restart. The test is the host: it says
// how the machine is and how far the work has come through the database
// functions that scripts/lib/server-maintenance.sh calls. Needs psql and
// DATABASE_ADMIN_URL (.env.local), so it is skipped against a stack elsewhere.

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { expect, type Page, test } from "@playwright/test";

import { loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const admin = process.env.DATABASE_ADMIN_URL;
test.skip(!admin, "needs DATABASE_ADMIN_URL: the test plays the host in the database");

/** One statement, with `:'a'` and `:'b'` for its values. The password never on a command line. */
function sql(text: string, a = "", b = ""): string {
  const url = new URL(admin!);
  return execFileSync(
    "psql",
    ["-XqAt", "-v", "ON_ERROR_STOP=1", "-v", `a=${a}`, "-v", `b=${b}`, "-f", "-"],
    {
      input: `${text};\n`,
      encoding: "utf8",
      env: {
        ...process.env,
        PGHOST: url.hostname,
        PGPORT: url.port || "5432",
        PGUSER: decodeURIComponent(url.username),
        PGPASSWORD: decodeURIComponent(url.password),
        PGDATABASE: url.pathname.slice(1),
      },
    },
  ).trim();
}

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const machine = (more: object = {}) => ({
  name: "Ubuntu 24.04.1 LTS",
  part: "on",
  packages: { waiting: 7, security: 3, docker: 1, keptBack: 0, listsAt: ago(360) },
  restart: "needed",
  lastInstalledAt: ago(4 * 24 * 60),
  bootedAt: ago(4 * 24 * 60),
  byItself: { installs: true, restarts: false, restartsAt: null },
  restartBlockers: [],
  ...more,
});
/** What the host says every minute; as the demo data has it unless told otherwise. */
function report(more: object = {}): void {
  // The versions' part of the host (part E) is heard from too.
  sql("UPDATE ops.host_state SET reported_at = now()");
  sql(
    "SELECT ops.host_machine_report(:'a'::jsonb)",
    JSON.stringify({
      turnedOn: true,
      hold: "off",
      weekly: "on",
      weeklyNextAt: new Date(Date.now() + 2 * 24 * 3_600_000).toISOString(),
      busy: null,
      system: machine(),
      updates: [],
      ...more,
    }),
  );
}
/** The request that waits for the host, as its timer finds it. */
const fetched = (): string => sql("SELECT id FROM ops.host_work() LIMIT 1");
const progress = (id: string, state: string, step = "", refusal = ""): void => {
  sql(
    `SELECT ops.host_progress(:'a'::uuid, '${state}', nullif(:'b', ''), ${refusal ? `'${refusal}'` : "NULL"})`,
    id,
    step,
  );
};

async function open(page: Page) {
  await loginAs(page, PERSONAS.operator, { returnTo: "/ops/updates", mfa: true });
  await expect(page.getByTestId("ops-updates")).toBeVisible();
}
/** Opens the button of one thing, writes why, and asks. */
async function ask(page: Page, work: string, button: string, reason?: string) {
  const form = page.getByTestId(`ops-ask-${work}`);
  await form.locator("summary").click();
  if (reason) await form.getByLabel("Varför").fill(reason);
  await form.getByRole("button", { name: button }).click();
  // Not the outcome of what was asked for before: this one, which the host has not fetched yet.
  await expect(page.getByTestId("ops-server-work")).toContainText(
    "Väntar på att servern ska hämta det.",
  );
}

test.beforeAll(() => {
  // Nothing may be open from before: one thing at a time.
  sql("UPDATE ops.requests SET state = 'expired', finished_at = now() WHERE finished_at IS NULL");
});
test.afterAll(() => report());

test("says what there is to do, and what each thing means before it is pressed", async ({
  page,
}) => {
  report();
  await open(page);
  const summary = page.getByTestId("ops-server-summary");
  await expect(summary).toContainText("Servern är inte helt uppdaterad.");
  await expect(summary.getByRole("listitem")).toHaveText([
    /^Uppdatera .+ till v0\.9\.2\.$/,
    "Installera maskinens uppdateringar. 7 paket väntar, 3 av dem för säkerhet.",
    /^Starta om servern\./,
    "Installera Dockers uppdateringar för hand på servern. 1 paket väntar.",
  ]);

  const services = page.getByTestId("ops-services");
  await expect(services).toContainText("De veckovisa säkerhetsuppdateringarna är på. Nästa gång:");
  await services.getByTestId("ops-ask-refresh").locator("summary").click();
  await expect(services).toContainText("Den är borta några sekunder.");
  await expect(services.getByTestId("ops-ask-weekly_off")).toBeVisible();
  await expect(services.getByTestId("ops-ask-weekly_on")).toHaveCount(0);

  const box = page.getByTestId("ops-machine");
  await expect(box).toContainText("Systemet är Ubuntu 24.04.1 LTS.");
  await expect(box).toContainText("7 paket väntar på uppdatering, 3 av dem för säkerhet.");
  await expect(box).toContainText("sudo apt-get update && sudo apt-get upgrade");
  await box.getByTestId("ops-ask-os_install").locator("summary").click();
  await expect(box).toContainText("Tjänsterna kan gå långsamt en stund medan det pågår.");
  await box.getByTestId("ops-ask-restart").locator("summary").click();
  await expect(box.getByTestId("ops-ask-restart")).toContainText(
    /går inte att nå på några minuter, för alla\.\s*Servern behöver startas om\./,
  );

  // A restart is allowed also when it is not needed, and the page says so.
  report({
    system: machine({
      restart: "no",
      packages: { ...machine().packages, waiting: 0, security: 0, docker: 0 },
    }),
  });
  await page.reload();
  await expect(page.getByTestId("ops-restart-needed")).toHaveText("Ingen omstart behövs.");
  await page.getByTestId("ops-ask-restart").locator("summary").click();
  await expect(page.getByTestId("ops-ask-restart")).toContainText(
    "En omstart behövs inte just nu. Du kan starta om ändå.",
  );
  await expect(page.getByTestId("ops-server-summary").getByRole("listitem")).toHaveCount(1);

  // The line from the server's log, as it is.
  const run = page.getByTestId("ops-run").filter({ hasText: "Tjänsternas säkerhetsuppdateringar" });
  await run.locator("summary").click();
  await expect(run).toContainText("up to date (updated: caddy web)");
});

test("says why a button is not there, and what to do instead", async ({ page }) => {
  report({ turnedOn: false });
  await open(page);
  const off = page.getByTestId("ops-server-off");
  await expect(off).toContainText("Det här är inte påslaget på servern");
  await expect(off.locator("pre")).toHaveText("sudo scripts/server-maintenance.sh on");
  for (const work of ["refresh", "weekly_off", "os_install", "restart", "hold"]) {
    await expect(page.getByTestId(`ops-blocked-${work}`), work).toContainText(
      "Inte påslaget på servern.",
    );
    await expect(page.getByTestId(`ops-ask-${work}`), work).toHaveCount(0);
  }

  // A pause that was set on the server is ended there.
  report({ hold: "host", weekly: "off" });
  await page.reload();
  await expect(page.getByTestId("ops-server-summary")).toContainText("Uppdateringarna är pausade.");
  const hold = page.getByTestId("ops-hold");
  await expect(hold).toContainText("Pausen kan bara avslutas där");
  await expect(hold.locator("pre")).toHaveText("scripts/server-updates.sh release");
  await expect(hold.getByRole("button")).toHaveCount(0);
  await expect(page.getByText(/^Uppdatera till v/)).toHaveCount(0);
  await expect(page.getByTestId("ops-blocked-restart")).toContainText("Avsluta pausen först.");
  await expect(page.getByTestId("ops-blocked-refresh")).toContainText("Avsluta pausen först.");
  // The weekly run can be turned on meanwhile; nothing runs until the pause is over.
  await expect(page.getByTestId("ops-ask-weekly_on")).toBeVisible();

  // One from here is ended here.
  report({ hold: "console" });
  await page.reload();
  await expect(page.getByTestId("ops-ask-release")).toBeVisible();

  // The machine: for the services only, just started, or not safe to restart.
  report({ system: machine({ part: "off" }) });
  await page.reload();
  await expect(page.getByTestId("ops-blocked-os_install")).toContainText(
    "påslaget bara för tjänsterna",
  );
  await expect(page.getByTestId("ops-ask-refresh")).toBeVisible();
  report({ system: machine({ bootedAt: ago(10) }) });
  await page.reload();
  await expect(page.getByTestId("ops-blocked-restart")).toContainText(
    "mindre än en halvtimme sedan",
  );
  await expect(page.getByTestId("ops-ask-os_install")).toBeVisible();
  report({ system: machine({ restartBlockers: ["docker_not_enabled"] }) });
  await page.reload();
  await expect(page.getByTestId("ops-blocked-restart")).toContainText(
    "Docker startar inte av sig självt med maskinen",
  );
  report({ weekly: "not_installed", system: null });
  await page.reload();
  await expect(page.getByTestId("ops-blocked-weekly_on")).toContainText(
    "slås på på själva servern första gången",
  );
  await expect(page.getByTestId("ops-machine")).toContainText(
    "Maskinens uppdateringar går inte att se härifrån.",
  );
  await expect(page.getByTestId("ops-blocked-restart")).toContainText("Gör det på servern.");
});

test("follows an installation step by step, and says how it went", async ({ page }) => {
  report();
  await open(page);
  // It wants a reason: the one filled in can be changed.
  await ask(page, "os_install", "Installera nu", "Säkerhetsfel i OpenSSL");
  const work = page.getByTestId("ops-server-work");
  await expect(work).toContainText("Installera maskinens uppdateringar");
  await expect(work).toContainText("Väntar på att servern ska hämta det.");
  await expect(page.getByTestId("ops-server-summary")).toContainText("Servern arbetar just nu.");
  // One thing at a time: nothing else is offered meanwhile, a version neither.
  await expect(page.getByTestId("ops-blocked-restart")).toContainText(
    "Vänta tills det som pågår är klart.",
  );
  await expect(page.getByText(/^Uppdatera till v/)).toHaveCount(0);
  // Without JavaScript this link reads the page again.
  await expect(work.getByRole("link", { name: "Läs in sidan igen" })).toHaveAttribute(
    "href",
    "/ops/updates",
  );

  // A backup runs on the server: the request waits, and the page says for what.
  report({ busy: "backup" });
  await expect(work).toContainText("En säkerhetskopiering pågår på servern.");
  report();

  const id = fetched();
  expect(id).toMatch(/^[0-9a-f-]{36}$/);
  progress(id, "running", "checking");
  await expect(work.locator('[aria-current="step"]')).toHaveText("Kontrollerar (pågår nu)");
  progress(id, "running", "downloading");
  await expect(work.locator('[aria-current="step"]')).toHaveText("Hämtar paketen (pågår nu)");
  progress(id, "running", "installing");
  await expect(work.getByRole("listitem")).toHaveText([
    "Kontrollerar (klart)",
    "Hämtar paketen (klart)",
    "Installerar (pågår nu)",
    "Kontrollerar att allt svarar",
  ]);
  progress(id, "running", "health");
  await expect(work.locator('[aria-current="step"]')).toHaveText(/Kontrollerar att allt svarar/);
  progress(id, "ok");
  report({
    system: machine({
      restart: "advised",
      packages: { ...machine().packages, waiting: 0, security: 0 },
    }),
  });
  await expect(page.getByTestId("ops-server-outcome")).toHaveText(
    "Klart. Paketen är installerade och allt svarar.",
  );
  // And the page is as the server now is, with its buttons back.
  await expect(page.getByTestId("ops-machine")).toContainText("En omstart rekommenderas");
  await expect(page.getByTestId("ops-ask-restart")).toBeVisible();
  await expect(work.getByRole("link", { name: "Läs in sidan igen" })).toHaveCount(0);
});

test("says so when the server says no", async ({ page }) => {
  report();
  await open(page);
  await ask(page, "refresh", "Hämta nu");
  const id = fetched();
  progress(id, "running", "checking");
  progress(id, "refused", "", "too_many");
  await expect(page.getByTestId("ops-server-outcome")).toHaveText(
    "Servern sa nej. Det har redan gjorts tre sådana det senaste dygnet.",
  );
  await expect(page.getByTestId("ops-ask-refresh")).toBeVisible();
});

test("a restart: the page waits while nothing answers, and comes back by itself", async ({
  page,
}) => {
  report();
  await open(page);
  await ask(page, "restart", "Starta om nu", "Ny kärna efter uppdateringarna");
  const work = page.getByTestId("ops-server-work");
  const id = fetched();
  progress(id, "running", "checking");
  progress(id, "running", "restarting");
  await expect(work.locator('[aria-current="step"]')).toHaveText("Startar om servern (pågår nu)");

  // The machine goes down: neither the web nor the API answers the page's question.
  await page.route("**/api/v1/ops/server-maintenance", (route) => route.abort());
  const away = page.getByTestId("server-away");
  await expect(away).toHaveText(
    "Servern startar om. Sidan kommer tillbaka av sig själv när servern svarar igen.",
  );
  // What was on the page stays there meanwhile.
  await expect(work.locator('[aria-current="step"]')).toHaveText("Startar om servern (pågår nu)");

  // It is up again, and the host goes on where it was: a new start of the machine.
  progress(id, "running", "health");
  report({ system: machine({ restart: "no", bootedAt: ago(1) }) });
  await page.unroute("**/api/v1/ops/server-maintenance");
  await expect(work.locator('[aria-current="step"]')).toHaveText(/Kontrollerar att allt svarar/);
  await expect(away).toHaveText("");
  progress(id, "ok");
  await expect(page.getByTestId("ops-server-outcome")).toHaveText(
    "Klart. Servern har startats om och allt svarar.",
  );
  // Not again at once.
  await expect(page.getByTestId("ops-blocked-restart")).toContainText(
    "mindre än en halvtimme sedan",
  );

  // Who asked and why is in the operators' log.
  await page.goto("/ops/operators/log");
  await expect(page.getByTestId("operator-actions")).toContainText(
    "Ny kärna efter uppdateringarna",
  );
});

test("a version that a passkey has approved, as the server's own script reads it (S.7)", async ({
  page,
}) => {
  const scripts = resolve(import.meta.dirname, "../../../scripts");
  const root = mkdtempSync(join(tmpdir(), "laganda-approval-"));
  const before = sql("SELECT releases FROM ops.host_state");
  const commit = "5d".repeat(20);
  /** What the host's service does: bash, with a server of its own in a directory. */
  const bash = (script: string, input = "", ...args: string[]) =>
    execFileSync("bash", ["-c", script, "bash", ...args], {
      input,
      encoding: "utf8",
      env: {
        ...process.env,
        LAGANDA_ROOT: root,
        LAGANDA_ENV_FILE: join(root, ".env"),
        LAGANDA_SYSROOT: root,
      },
    }).trim();
  const sourced = `. "${scripts}/lib/common.sh"; . "${scripts}/lib/approval.sh"; `;
  const hostSays = (releases: string) =>
    sql(
      "SELECT ops.host_report(:'a'::jsonb)",
      JSON.stringify({
        onHold: false,
        version: "v0.9.1",
        updates: [],
        approval: JSON.parse(bash(`${sourced} approval_json`)) as object,
        releases: JSON.parse(releases) as object,
      }),
    );
  try {
    report();
    const browser = await page.context().newCDPSession(page);
    await browser.send("WebAuthn.enable");
    await browser.send("WebAuthn.addVirtualAuthenticator", {
      options: {
        protocol: "ctap2",
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });
    await open(page);
    writeFileSync(join(root, ".env"), `PUBLIC_WEB_URL=${new URL(page.url()).origin}\n`);

    // Off until there is a key; one is made here and added on the server.
    const box = page.getByTestId("ops-approval");
    await expect(box).toContainText("Av. Servern tar nya versioner utan godkännande.");
    await box.locator("summary").click();
    await box.getByTestId("make-approval-key").click();
    const line = await box.getByTestId("approval-key-line").innerText();
    const fingerprint = await box.getByTestId("approval-key-fingerprint").innerText();
    expect(bash(`bash "${scripts}/approval-keys.sh" add 2>&1`, `${line}\nTelefonen\n`)).toContain(
      `${fingerprint}  `,
    );

    hostSays(
      JSON.stringify([
        {
          version: "v0.9.2",
          commit,
          releasedAt: ago(10 * 24 * 60),
          notes: "Nytt",
          migrations: 0,
          large: false,
          signed: true,
          testedSince: ago(9 * 24 * 60),
        },
      ]),
    );
    await page.reload();
    await expect(box).toContainText("Telefonen");
    await expect(box).toContainText(fingerprint);
    const release = page.getByTestId("ops-release");
    await expect(release.getByRole("link")).toHaveAttribute("href", new RegExp(`/${commit}$`));
    await release.locator("summary").click();
    await release.getByRole("button", { name: "Godkänn och uppdatera" }).click();
    await expect(page.getByTestId("ops-update-request")).toContainText("Väntar på servern.");

    // The server takes it for this version and commit, and for nothing else.
    const id = sql("SELECT id FROM ops.host_request()");
    const approval = sql("SELECT ops.host_approval(:'a'::uuid)", id);
    const refusal = (version: string, of: string) =>
      bash(`${sourced} approval_refusal "$1" "$2" "$3"`, "", version, of, approval);
    expect(refusal("v0.9.2", commit)).toBe("");
    expect(refusal("v0.9.3", commit)).toBe("not_approved");
    expect(refusal("v0.9.2", "5e".repeat(20))).toBe("not_approved");

    progress(id, "refused", "", "not_approved");
    await expect(page.getByTestId("ops-update-request")).toContainText(
      "Den har inte godkänts med någon av serverns passkeys.",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
    sql("UPDATE ops.host_state SET approval = NULL, releases = :'a'::jsonb", before);
  }
});
