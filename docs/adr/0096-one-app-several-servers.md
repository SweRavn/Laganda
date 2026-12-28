# 0096 — One app for several servers: a register, and nothing typed in

**Status:** Accepted (2026-12-28, P3.37), not built. The maintainer accepted the
three proposals (who gets in, how a server is found, one at a time); points
marked _chosen here_ were filled in while writing. Replaces the part of ADR
0028 and 0086 that says that the store app connects to laganda.eu only
([#12](https://github.com/SweRavn/Laganda/issues/12)). Builds on ADR 0086 (the
switch to the test server), 0029 (compatibility), 0039 (notices) and 0075.

**Context.** A club, a federation or a municipality may run Laganda on a server
of its own. Today it must also build an app of its own, with accounts at two
stores, signing keys and push. Few can, so in practice the app is only for the
hosted service. That fits badly with what Laganda is for: software that clubs
share and can take with them.

The app already keeps two servers apart (ADR 0086): login, cache, outbox and
files have the server in their name, and the app starts again when the server
changes. What is missing is everything that comes with servers that somebody
else runs.

**Decision.**

1. **Registered servers only.** A server is chosen from a list; no field takes
   an address, and no link can bring one. An address that anyone can type or
   send is a tool for whoever wants our members' passwords. Whoever does not
   want to register can still build their own app, as before.
2. **Who gets in.** The one who runs the server applies at laganda.eu with the
   server's address, a name, who is responsible, a contact for security and one
   for personal data. The server proves that it holds its domain (a DNS record)
   and passes a technical check: https, a supported version, two-step
   verification for administrators, an address for its privacy notice and one
   for its source code (the licence requires it). Then an operator at
   laganda.eu approves, and once a year asks whether it is all still true. A
   refusal has a reason. The check is about safety, never about how the clubs
   there are run.
3. **The list is part of the app** (_chosen here_). It is shipped as the test
   server's address is: in the app's own data, so an update over the air
   carries it, signed with the key that is only on the maintainer's computer.
   No new key and no new kind of signature. Whoever takes over laganda.eu can
   therefore not add a server. A list that is fetched is worth building when
   there are more than some fifty servers or changes every week.
4. **Stopping a server is quicker than adding one.** The app fetches a short
   public list of stopped servers from laganda.eu, the same for everybody, at
   start and once a day. It says only "no", so at worst it can shut somebody
   out. A stopped server shows why, and what is unsent can still be saved.
5. **How a member finds the server.** Mostly not at all: the club's invitation
   leads there. An invitation from another server is
   `https://laganda.eu/s/<server>#<code>` or `laganda://s/<server>/join/<code>`.
   What stands after `#` never reaches laganda.eu; the app reads it and looks
   it up at the server that the list has under that name. An unknown name
   gives "Den här servern finns inte i appen". Without an invitation: "Min
   förening finns på en annan server" on the first page, with a search among
   names; laganda.eu/servrar has the same list for the web.
6. **One server at a time.** The app remembers the last one. Changing starts it
   again, as with the test server; login and unsent work at the other stay.
   Those with clubs at two servers have two accounts and change in settings.
   One view over several servers is not built: it would mix two owners' data
   on one screen, and needs a real demand first.
7. **It is seen whose server it is.** The login page, the settings and "About"
   say "Servern drivs av …" with its privacy notice. laganda.eu's own members
   see nothing new. The orange band stays the test server's alone.
8. **Notices go through laganda.eu, without their content.** A push address
   belongs to the app, and the right to send to it cannot be given to others.
   - The app gives its push address to a relay at laganda.eu and gets an
     address back that works for that server only. The other server never sees
     the phone's own.
   - The server sends that address and one of a closed list of kinds, nothing
     else. The phone shows "Du har något nytt i Laganda" and the server's name;
     what it is about is fetched from the server when it is opened.
   - The relay stores the address, the server and the day it was last used, and
     no person; an address not used for 90 days is deleted. It counts and
     limits per server. It does learn that a phone got something from a server,
     and when: the privacy notice says so.
   - The app may be registered at several servers at once, so notices come from
     all of a person's servers. A tap opens the right one; it asks first if something
     is unsent.
9. **Versions.** The app follows laganda.eu and gets updates often; the others
   lag behind. `/api/v1` only grows (ADR 0029), and the app shows a function
   only if the server says it has it. The app supports servers whose version is
   at most twelve months old (_chosen here_). For an older one it says that the
   server must be updated and by whom; what is cached can still be read. CI
   runs the app's flows against the oldest supported release.
10. **Responsibility.** Whoever runs a server is the controller for the data on
    it, or processes it for the clubs there; laganda.eu is neither, except for
    the relay. The terms for registered servers say so, that a changed version
    must be stated, that incidents that touch the app are reported to
    laganda.eu without delay, and when a server is stopped. A lawyer reads the
    terms before the first server is let in.
11. **Free of charge** (_chosen here_). It works like the rest of the software.

**What can still go wrong.** An approved server can be taken over or run badly.
It can then show false content to its own members and take the passwords typed
at its login. The login is in the phone's browser, which shows the address;
nothing of any other server is within reach; and 4 stops it within a day. We do
not see what a server does with its members' data, and the app must not give
the impression that we do.

**The manifesto's four questions.** *Clubs:* a club can leave the hosted service
and keep the app. *Individuals:* they must see who has their data (7), and are
as protected on laganda.eu as before. *Openness:* the list, the rules and the
reasons for a stop are public. *Simple:* a member with an invitation notices
nothing.

**Running cost.** The relay and the lists run on the servers that exist, with
little traffic. What costs is the maintainer's time: each application, the
yearly question and reports about a server.

**Consequences.** The app in the stores is also used with servers that others
run; the stores' information on data collection and the notes to reviewers must
say so. An address that changes needs an update of the app. Breaking an old
answer in the API now hurts servers we cannot update ourselves, so ADR 0029 is
binding in earnest.

**Alternatives.**
- *A field for any address,* as some open-source apps have: the simplest, and
  the best tool for phishing. Our members are parents and children, not
  administrators.
- *Each server builds its own app:* still possible, not enough on its own.
- *Accounts that work across servers:* one login for all would make laganda.eu
  the gatekeeper for everybody's data. No.
- *Sending the notice's text through the relay, encrypted for the phone:* gives
  better notices, but needs native code in the app on iPhone and keys per
  phone. Can be added later without changing the rest.
