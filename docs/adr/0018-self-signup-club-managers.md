# 0018 — Self sign-up, club creation and club managers

**Status:** Accepted. Refined by ADR 0032 (P1.1): join requests are the only
record of an application (no `applied` memberships), invitation secrets,
cross-club lookups and transactional email.

**Context.** People should be able to start without an invitation: create an
account, find and join a club, or create a new club and run it. Clubs need one
or more managers, and the manager role must be transferable.

**Decision.**

*Sign-up*
- Anyone can create an account (email verification required; passkey or
  password + optional MFA via Zitadel). The account creates a `person`.
- After sign-up the person can (a) accept a pending invitation, (b) search for a
  club and ask to join, or (c) create a new club.
- Anti-abuse: rate limits per IP and per email domain, CAPTCHA-free proof of
  work or a privacy-friendly challenge on suspicious traffic, email verification
  before any club action.

*Joining a club* — each club chooses a `join_policy`:
- `open`: membership becomes active immediately,
- `approval` (default): a join request that a manager or registrar approves,
- `invite_only`: club is not listed in search; joining only via invitation link
  or code.
A person can apply for themselves and for their children (guardian), giving
team preferences as a hint.

*Creating a club*
- Controlled by `CLUB_CREATION`: `open` (default when `DEPLOYMENT_MODE=hosted`),
  `approval` (operator approves), `operators_only` (default for self-hosted).
- The creator becomes the club's first **club manager** and an active member.
- With billing enabled, a new club starts on the configured default plan or
  trial.

*Club managers*
- `club_manager` is a club-level role assignment like the others
  (`domain-model.md`): full administrative rights in that club, MFA required.
- A club can have **any number of managers**.
- Managers can appoint and remove other managers. Every change is audited and
  notifies all managers.
- **Invariant: a club always has at least one active manager.** The last
  manager cannot leave, remove themselves or be removed without appointing a
  successor first. Enforced in the service and by a deferred database
  constraint trigger.
- **Transfer:** "hand over" = appoint the new manager and then step down, in one
  action; the new manager must accept before the old one is removed.
- **Recovery:** if all managers are gone (deceased, unreachable, accounts
  deleted), the board chair can claim the role, or an operator can reassign it
  on documented request from the club (e.g. board minutes), audited. Since
  P3.26 an operator appoints only in a club nobody administers, and otherwise
  invites, with a week for the managers to say no (ADR 0084).

**Consequences.** Hosted service needs anti-spam and abandoned-club handling
(clubs without activity for 12 months get a warning and then are archived,
never silently deleted). Self-hosted deployments default to operators creating
clubs.

## Amendment (2026-12-22, S.1 part B): the challenge and the domain limit

Built ([#15](https://github.com/SweRavn/ClubAdmin/issues/15)); the numbers
and settings are in `docs/security.md`, "Rate limits".

- **When.** Club creation, join requests, invitation acceptance and the
  public invitation lookup ask for a proof of work only when the request is
  suspicious. The check sits in the AuthGuard behind
  `@Endpoint({ challenge: true })`. An account's age is read from its ID
  (UUIDv7), so the check adds no database query.
- **Our own small puzzle instead of a library.** The usual libraries hash
  very short inputs, so a script on a phone competes with native code, or
  they bring WebAssembly (against our CSP) or a widget of their own. Ours
  hashes a 64 KB block per attempt: nearly all the time is the platform's
  SHA-256 (`crypto.subtle`, `expo-crypto`, `node:crypto`), equally fast for
  everyone, with no new dependency and the same 100 lines on web, app and
  server (`packages/shared`, `domain/challenge.ts`). Four rounds make the
  time even. Checking costs the server four hashes.
- **Stateless until used.** The challenge is a signed token bound to route
  and account; only used ones are remembered, until they expire. Without a
  login it is bound to the route only, so a phone that changes networks can
  still use it.
- **Without JavaScript** a suspicious request is let through within a small
  hourly budget. Letting it fall back to the ordinary limits alone would let
  every program skip the puzzle by claiming to have no JavaScript.
- **The operators' list** only leads to a challenge, never to a block:
  addresses are shared and change hands, so entries also end by themselves.
- **Per email domain** only on the hosted service. Subdomains are reduced to
  the registered domain by a simple rule instead of the public suffix list
  (a large, often updated file); under a rare registry, unrelated domains
  can share a limit, and the operators then help.

## Amendment (2027-01-02): chosen in the operators' console

An operator with `clubs` chooses on `/ops/creation-requests` who may start a
club: everyone with an account, everyone once an operator has approved, or
operators only. It follows the installation's functions (ADR 0107).

- **Precedence.** The choice counts before `CLUB_CREATION`. Without one, or
  with "as in `.env`", `CLUB_CREATION` decides, else the default of
  `DEPLOYMENT_MODE`.
- **At once.** The choice (`ops.club_creation`, migration 0247) is in memory in
  every API process (`InstallationClubCreation`), told by Valkey and read again
  every 20 seconds. The policy of `club.create`, its second factor, the
  profile's `clubCreation` and `POST /clubs` ask it each time; no request reads
  the table.
- **Strict until known.** Until the database has answered once, only operators
  may create clubs, whatever `.env` says. If it stops answering later, the last
  known choice stands.
- **From what age.** The operators choose 13, 15, 16 or 18, and it is 18 until
  they do: whoever starts a club becomes its administrator and answers for the
  members' data. It counts for asking too, by the day in the installation's
  default country, and not for operators with `clubs`. Who is too young gets
  `too_young` in `clubCreation`: no menu entry, and a page that says why;
  `POST /clubs` refuses with `club_creation_too_young`. Who has no birth date
  is asked for it first. Requests made before are for the operators to decide.
- **Who changes it.** Permission `ops.club_creation.manage`, with a second factor
  and a recent login; no typed reason. The audit log and the operators' log
  say from what to what.
- **What waits stays.** A change touches no request. Operators can approve or
  refuse those that wait in every mode, and the page says so.
- **Operators are told.** A new request gives a notice to the operators with
  `clubs`, but for the one who asks: that somebody wants to start a club, never
  which or who. By email it comes in the daily one.
