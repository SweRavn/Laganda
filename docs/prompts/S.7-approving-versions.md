# S.7 — Approving a version with a passkey

**Phase:** Security  **Depends on:** P3.26 part E

## Context
Read first: ADR 0110 (this work), 0084 (the console and the host's service),
`docs/operations/production.md` ("Updating from the app", "Automatic security
updates"), `scripts/server-updates.sh`, `scripts/refresh.sh`,
`scripts/lib/common.sh`, `.github/workflows/images.yml`,
`scripts/test-server-updates.sh`.

## Goal
A server with approval turned on installs a version only after one of its own
keys has said yes to exactly that version.

## What is signed
This text, UTF-8, each line ended with a line feed:

```
laganda approval 1
server <host name of the web>
version <vX.Y.Z>
commit <40 hex>
time <YYYY-MM-DDTHH:MM:SSZ>
```

Its SHA-256 is the WebAuthn challenge. The browser makes it, the host makes it
again from its own git. Only ES256, user verification required.

## Parts
### A. The host
1. `scripts/approval-keys.sh`: `add` (root; asks for a name and the pasted text,
   checks that it is a P-256 key for this server's name, shows its fingerprint,
   writes `/etc/laganda/approval-keys`, root's and readable), `list`, `remove`.
2. `scripts/lib/approval.sh`: `approved VERSION COMMIT`, which checks type,
   challenge, origin, the hash of the server's name, that the person was there and
   verified, and the signature. Anything missing or odd is a no.
3. `server-updates.sh`: after all other checks and before anything is fetched.
   Refusals `not_approved` and `approval_expired`. Used signatures are remembered.
   The report says whether approval is on and the keys' names and fingerprints.
4. `deploy.sh` with a tag, and `refresh.sh`: only images signed from that tag and
   commit, also when somebody does it by hand.

### B. The workflow
1. The weekly build of a release runs on the release's tag: main's scheduled run
   starts it there. Builds on a tag read no build cache.

### C. The console
1. The releases carry their commit. The request carries the approval, which the API
   checks for form only and hands over. Without one, when approval is on: 409.
2. `/ops/updates`: whether approval is on, the keys' names and when they were added;
   "Make a passkey for approval", which shows the text to paste and the command;
   the update button asks for the passkey, and says version and commit first.
   Without JavaScript or passkeys: says what is needed.
3. The app opens the page in the browser.
4. Help, `production.md`, `steg-for-steg.md`, `incident.md` (a lost device),
   `repo-settings.md` (the rules for main and for tags).

## Out of scope
Signed git tags. Approval by two people. Approving on a test server.

## Acceptance criteria
- [ ] A right signature is accepted; one each is refused for: another version, commit,
  server name, origin or key; too old; from the future; used before; without
  the person verified; a changed byte; no approval at all (`test-approval.sh`,
  with real keys and signatures).
- [ ] With a key on the server, nothing that the API or the database can write
  makes the host fetch or start a version.
- [ ] A version built again from main, or from another commit, is refused by the
  weekly update.
- [ ] Without a key everything works as before, and the console says so.
- [ ] A passkey is made and used in a browser (Playwright's virtual authenticator),
  and the host's script accepts what came out.
- [ ] By hand on the test machine: a real phone and a real release.
