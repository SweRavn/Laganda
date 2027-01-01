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
