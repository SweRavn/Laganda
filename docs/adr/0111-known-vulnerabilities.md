# 0111 — The server watches the libraries it runs for known vulnerabilities

- Status: accepted (proposal approved by the maintainer 2027-01-01)

**Context.** The Security workflow compares the lock file with the open database
of vulnerabilities (OSV) at every push and once a week. Whoever runs a server sees
none of it, and what runs there may be older than main.

**Decision.**

1. **Each server looks by itself, every night**, at what it runs: the libraries of
   its images, listed in them when they are built.
2. **Nothing is sent.** It fetches OSV's public list and compares at home. Asking
   OSV about each library would tell it which version of Laganda runs where.
3. **The console shows what was found**: the library, how serious it is, whether it
   is on the server, in the app or only in tools, whether a fix exists, and what
   we have judged about it, with the reason (`osv-scanner.toml`).
4. **A notice only for what may matter**: serious or critical, on the server and
   not judged harmless. Once for each. Nobody is told every night.
5. **It informs and does not act.** No version is changed by it. A fix comes as a
   new version of Laganda, tested, and approved by whoever runs the server
   (ADR 0110). Seven days' wait for new versions of libraries stays, with the
   exception for critical ones (`docs/security.md`): a hijacked library is a
   larger risk than a day's delay.
6. **Proposals for fixes come from GitHub's own Dependabot**, as security updates
   only, and not from another company's program with the right to write here. They
   go through the same checks as any change.
7. **If it cannot look, the console says so**, with when it last did. Silence is
   never shown as "nothing found".

**Alternatives considered.** *Installing critical fixes by itself*: an update that
nobody has tested, at the moment when attackers are most interested. *Asking OSV's
service*: smaller, but tells an outside party what each server runs. *Only the
workflow on GitHub*: says nothing about servers that are behind.

**Cost.** None in money. The list is about 230 MB, read as a stream at night and not
kept.

**Consequences.** Only what is known is found. The services that others build
(the database, the login service) are watched by the daily scan of images on GitHub,
and the system's own packages by the system (ADR 0084, part E2).

**As built** (S.8, migration 0243).

- **The list in the images.** `packages/config/scripts/libraries.ts` reads
  `pnpm-lock.yaml` and `osv-scanner.toml` with Node's own modules only, and the
  images' build writes `libraries.json` beside the workspace (`pnpm
  libraries:list`). The libraries are the keys of the lock file's `packages:`,
  which is what OSV-Scanner reads. Where each is used follows what is
  installed where: `server` is what `pnpm install --prod --filter "<app>..."`
  gives the API, the worker, the web, the update server and the tools image;
  `app` the same for the mobile app; `tools` everything else. Optional
  libraries for other platforms are counted where they could be installed. A
  form of exception that the script does not know (`[[PackageOverrides]]`)
  stops the build rather than being left out.
- **The look** (`ops:vulnerabilities`, 01:43 UTC,
  `apps/worker/src/tasks/vulnerabilities.ts`). One fixed address, through the
  safe fetch as a stream (`safeFetchStream`), at most 1 GiB and twenty minutes.
  The archive is read from its files' own headers as it arrives
  (`packages/server-kit/src/zip-stream.ts`): a file at a time, at most 16 MiB
  each, every checksum checked, and the end checked against the table of
  contents. A file is read as JSON only if it names one of our libraries.
  The comparison is OSV's (`packages/server-kit/src/vulnerabilities.ts`). No
  new dependency.
- **Measured** on 2027-01-01 against the real list (226 MB, 235,096
  advisories, of which 782 withdrawn; the largest file 1.1 MB): 6 seconds, and
  some 125 MB of memory above what the process held before, the same at 50 MB
  read as at 200 MB. The version then had 41 findings of 36 advisories, the
  same 41 as OSV-Scanner 2.7.0 gave for the same lock file from the same list.
  What is written is a few statements whatever the list holds, and nothing
  when nothing has changed (the job's budget: 12 statements and 60 pages,
  nothing per club).
- **How serious** is the advisory's own word (`database_specific.severity`),
  not a score worked out here. A report of malicious code has none and is
  critical. No word at all is `unknown` and counts as serious.
- **What may matter** is decided in one place, the database function
  `ops.vulnerability_matters`: serious, critical or unknown; on the server; and
  not judged, or judged with a day that has come (an exception holds until its
  day, as in OSV-Scanner). A row is an advisory, a library and a version; the
  notice is once per advisory, also when a new version of the product has
  another version of the library.
- **The page** `/ops/vulnerabilities` and `GET /api/v1/ops/vulnerabilities`
  (`ops.maintenance.read`): the last look first, with when it last worked and
  why it did not; what may matter; the rest folded. Each with the advisory's
  link (osv.dev), the first fixed version and our judgement with its reason.
  Where the process does not run from an image the page says that the version
  has no list.
- **Off** with `FEATURE_VULNERABILITY_WATCH` (ADR 0107; on from the start):
  nothing is fetched, the address answers 404 and the link is gone. What was
  found before stays in the table until the next look.
- **Dependabot** (point 6): `.github/dependabot.yml` with version updates off,
  for `pnpm-lock.yaml` and the web server image's Go modules. `renovate.json`
  is gone. The two switches in GitHub's settings, and how versions that
  nothing proposes are kept up to date, are in
  `docs/operations/repo-settings.md`.

