# 0107 — The installation's functions are turned on and off in the operators' console

- Status: accepted (asked for by the maintainer 2026-12-31)

**Context.** Which functions an installation has is set with `FEATURE_*` in
`.env`. Changing one means logging in to the server and restarting the
services. Whoever runs the installation wants to do it in the operators' console
(ADR 0084), beside the storage limits that are there already.

**Decision.**

1. **The console's choice counts, `.env` is where it starts.** Each function has
   three states in the console: as in `.env`, on, or off. Without a choice
   nothing changes for an installation that is updated. The page says which of
   the two decides now. Every `FEATURE_<name>=true/false` is there; the free list
   `FEATURE_FLAGS` is not, nor are secrets, addresses, providers or
   `BILLING_ENABLED`, which decide how the server is put together.
2. **Within a minute, without a restart.** The API and the worker keep the choices
   in memory, are told of a change, and read them again regularly in case the
   message is lost. No request asks the database for them. When the choices
   cannot be read, the last known stand, and at start `.env` with functions
   that need an assessment off.
3. **Off means as today**: addresses answer 404, rows and menus go, and nothing is
   deleted. The page says so before. Retention and clean-up go on.
4. **Conditions are said, not enforced.** Functions whose impact assessment has
   conditions before use (My training, friends, film, development plans, forum)
   list them on the page, in words, and whoever turns one on confirms having
   read them. Laganda does not decide whether they are met (MANIFESTO). Who
   confirmed and when is in the audit log.
5. **What cannot work cannot be turned on**: friends need My training, film needs a
   place for films, calendar feeds their key. The page says what is missing.
   Turning off My training turns off friends as well, without changing the choice.
6. **Who**: operators with a capability of its own, `features`, given to those who
   have every capability today and to nobody else; second factor and a recent
   login. The other operators with it are told of each change.
7. **The clubs' own switches stay.** This is what the installation offers; what a
   club or a person uses is still theirs.

## As built (P3.46)

- **One service answers** in the API and the worker: `InstallationFeatures`
  (`packages/server-kit/src/features.ts`), with a synchronous `isOn(...)`. Services
  are given a question (`Switch`) and not an answer; the entitlements ask it on every
  read, so that what is cached of a club is only its plan. The lint rule
  `laganda/no-feature-env` stops anybody else from reading `FEATURE_*`.
- **How a change travels**: the process that made it reads the choices again before it
  answers, and says so on the Valkey channel `installation-features:changed`, without
  saying what. The others then read. Every process reads every 20 seconds anyway
  (every other second until the first answer at start). `/meta/client` may be kept for
  15 seconds, and the app asks again when it is older than 30.
- **Requirements** are resolved on every read: friends need My training, member fees
  need payments, film needs `streaming`. The choice for the one that goes with them
  is kept.
- **Conditions** are asked about when something that has them goes from off to on:
  also through "as in `.env`", and also for a function that comes along with another.
  The clubs' public pages are among them (`dpia-public-pages.md`, section 7).
- **The worker**: jobs are always registered and ask when they run. The rules that
  delete old films in the storage are set when film is on, at start or later, and
  are not taken away when it is turned off.
- **Member fees without payments** now answer 404, as every function that the
  installation has off; before, 402.
