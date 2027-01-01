# S.8 — Known vulnerabilities in what the server runs

**Phase:** Security  **Depends on:** S.7

## Context
Read first: ADR 0111 (this work), `osv-scanner.toml`, `docs/security.md`
("Development process"), `.github/workflows/security.yml`, `Dockerfile`,
ADR 0107 (functions in the console), P3.48 (statistics, for the page's form).

## Goal
Whoever runs a server sees which known vulnerabilities its version has, and is told
when one may matter.

## Parts
### A. What runs
1. A file in the images, made at the build from the lock file: each library with its
   version and where it is used (server, app, tools), and the exceptions of
   `osv-scanner.toml` with their reasons and last day.
### B. The nightly look
1. Worker task: fetches OSV's list for npm as a stream through the safe fetch, with
   limits for size and time, and keeps only what concerns our libraries. Versions
   are compared as OSV describes. Withdrawn entries are left out.
2. `ops.vulnerabilities` and one row for the last look. Gone when the version that
   runs no longer has it.
3. A notice to operators with `maintenance`, as in ADR 0111 (4).
### C. The console
1. `/ops/vulnerabilities`: when it last looked; what matters first; the rest folded.
   Each with a link to the advisory, if a fix exists and our judgement.
2. Can be turned off (`FEATURE_VULNERABILITY_WATCH`, on by default); help in
   sv, en and nb; `docs/security.md`.
### D. On GitHub
1. Dependabot for security updates only, with the seven days' wait as it is now. The
   plan for Renovate is taken away (issue 51).

## Out of scope
Changing versions by itself. Images that others build. The system's packages.

## Acceptance criteria
- [ ] The same lock file gives the same findings as OSV-Scanner (test with fixtures).
- [ ] Nothing about the server is in the request.
- [ ] A list that is cut off, too large or wrong changes nothing that was known, and
  the page says when it last worked.
- [ ] One notice for each vulnerability that may matter; none for the rest.
- [ ] The task's memory and time are measured and do not grow with the list kept.
