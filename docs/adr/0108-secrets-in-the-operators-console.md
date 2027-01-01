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
- **A change is made by the host's service**, because the login service has a copy of its own (below). The API
  writes what is asked for (`ops.mail_switches`, `waiting`) and nothing more. The service asks `ops.host_mail()`
  each time it looks and then starts `auth:mail` in the tools image, which opens the settings, so that they are never in
  a script, on a command line or in a log of the host. It writes `running` with what the login service had, changes the login
  service, and then ours in the transaction that makes it `changed`, as the operator who asked and only if that
  person still may. One that is found `running` was interrupted and is taken back. Until it is made, email goes the old
  way; between the two changes the login service's goes through the new server, which has just been proved to work.
  `pnpm auth:configure` leaves the console's settings in use. Without a login service (development) ours is changed at once.
- **Back to earlier settings needs no trial**: both have worked. The operators are told through the server that was left.

**The login service's rights (decided by the maintainer 2027-01-01).** Changing Zitadel's mail server needs `iam.write`,
which only its owner role has, and that role can change everything about logging in. It stays on the host: the update
service uses the token that `auth:configure` has there already. Not chosen: giving the role to the API's user or to one
of its own, whose token the API would hold; and having Zitadel hand its email to the API (an HTTP provider), which would
have let the codes in it pass through the API and made "forgotten password" depend on the API and the worker.

What this does not prevent: whoever has taken over the API completely can ask for another mail server, and so get
email about logging in. That is so for every way of changing it from the web. Against it stand the
second factor, the recent login, the message to every operator through the present server, and that the mail
server can be changed only where the update service is turned on.
