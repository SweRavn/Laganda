# 0108 — Secrets and the mail server are changed in the operators' console

- Status: accepted (proposal approved by the maintainer 2027-01-01)

**Context.** Passwords, keys and the mail server are lines in `.env`. Changing
one means logging in to the server. Whoever runs the installation wants to do it
in the console, without anybody being able to read them there. ADR 0084 (5) still
holds: the web never controls the server.

**Decision.**

1. **Nothing is ever shown.** The console says whether a secret is set, where it
   comes from (the console or `.env`), when it was changed and by whom. No
   endpoint, log, audit event, error, export or backup report contains a value,
   a part of one, its length or a fingerprint.
2. **A capability of its own, `secrets`**, for the operators who have every
   capability today and nobody else. Second factor and a login from the last
   minutes. Every operator is told of each change, in the app and by e-mail; for the
   mail server through the old one as well, before it is replaced.
3. **Keys to other services and the mail server are typed in.** They are stored
   encrypted with the installation's field encryption and go before `.env`. API,
   worker and login service use the new value without a restart.
4. **A new mail server is tried first.** A message goes through it to the
   operator who asks, who enters the code in it; only then does it count. The old
   settings can be brought back for seven days. Zitadel, which sends login mail, is changed in the
   same step, and if either fails neither is changed.
5. **The server's own passwords are replaced, not typed in.** The console asks;
   the host's service (ADR 0084, 5) makes a new one, changes it where it is used,
   checks that everything starts, and goes back otherwise. The value never leaves
   the host. A fixed list of names.
6. **Some stay on the server**: the encryption master keys, the blind index key,
   Zitadel's master key, the backup's passphrase and the vault's recipients. A
   mistake there makes data or backups unreadable for good. The console names them and links to the runbook.
   Addresses are limited to public hosts, as for other outgoing calls (ADR 0067).

## As built: part A (P3.47)

- **The groups** are `SECRET_VARIABLES` (`packages/shared/src/ops/secrets.ts`), each with why it is not
  typed in; a test reads `.env.example` and fails for a secret that is in none. Typed in are only those
  that the API and the worker read themselves: the two card payment keys, the token for notifications to
  phones, the Riksbank's key and the mail server. What another program reads at its own start cannot be
  changed this way and is not pretended to be.
- **More stay on the server than point 6 says**: `NOTIFICATION_TOKEN_KEY` seals the phones' addresses for
  notifications, so a new one silences them; storage keys at a provider are made there and read by other
  programs; and the two keys for the copies of the logs, so that a stolen operator's login cannot end them.
- **One service answers**, `InstallationSecrets`, built on what the installation's functions use
  (`installation-settings.ts`): in memory, told over Valkey, read again every 20 seconds. Ask each time and
  keep no copy. A value that cannot be opened is the last known or `.env`'s.
- **No record history for the values.** `ops.secret_values` has no history trigger; the row beside it, which has
  one, says which, when and by whom.
- **The mail server** is a name on the internet, port 465, 587 or 2525, always encrypted and with a login. One
  without, or on the server's own network, is set in `.env`. Port 25 is for mail between servers and is left out.
- **A trial**: the API keeps the settings and queues `ops:mail_trial`; the worker sends the code through them, then
  tells every operator through the present server, and only then does the code count.
- **A change** is two, and a process can die between them. `ops.mail_switches` is written first, together with a
  job that runs two minutes later; then the login service is changed; then ours, in the transaction that makes the
  change `done`. If the login service fails, nothing of ours has changed and it is put back. If the process dies
  after the login service was changed, its email goes through the new server, which has just been proved to work, and
  ours through the old one until the job has put it back. Whoever changes the row first decides, so
  that a slow process and the job never both do. `pnpm auth:configure` leaves the console's settings in use.
- **Back to earlier settings needs no trial**: both have worked. The operators are told through the server that was left.

**Open: the login service's rights.** Changing Zitadel's mail server needs `iam.write`, which only its owner role has;
the API's user has `IAM_LOGIN_CLIENT` and `IAM_USER_MANAGER`. It was not widened. Until this is decided the mail server
cannot be changed on `/ops/secrets` where there is a login service: the page says so and nothing is kept. Ways on:

1. Give the API's user the owner role. A mistake in the API then reaches every login setting.
2. A user of its own for this, with the owner role, whose token only this code reads. Less often used, as strong.
3. The host's service (part B) does it, with the token that `auth:configure` has there already. The API only asks.
4. Zitadel hands its email to the API once and for all (an HTTP provider, set by `auth:configure`), and the API sends it
   through the one mail server. No right is needed and there are no longer two copies. To be tried in the
   version in use; login mail then needs the API and the worker to be up.
