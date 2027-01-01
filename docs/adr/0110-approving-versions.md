# 0110 — Whoever runs a server approves each version with a passkey

- Status: accepted (proposal approved by the maintainer 2027-01-01)

**Context.** A server installs only images that the repository's own workflow has
built and signed (ADR 0084). That shows where a version comes from. It does not
show that whoever runs the server wanted it: the button in the console is a row
in a database, and a signature from the workflow says nothing about who changed
the code. The maintainer wants a second yes that neither GitHub nor the web can
give, without a signing key of its own to look after.

**Decision.**

1. **The yes is a passkey's signature.** Pressing "Update" in the console asks
   for the operator's passkey (fingerprint, face or PIN). What is signed names
   the server, the version, its commit and the time.
2. **The server checks it by itself.** The host's service makes the same text from
   its own copy of the code and checks the signature against the keys it has on
   disk, before anything is fetched. What the API, the web or the database say
   counts for nothing. It is checked with `openssl`, which the system has.
3. **Keys are added and removed on the server only**, logged in to it, as root. The
   browser makes the passkey and shows a text to paste. The console can list the
   keys and never change them.
4. **On with the first key.** Without a key updates work as before, and the console
   says that approval is off. Nothing in the web turns it off again.
5. **One yes is for one version.** The time may be an hour old at most, by the
   server's own clock; a used signature is not taken again; and a version must be
   newer than the one that runs, so an old yes never leads back.
6. **The weekly security builds of a version belong to the same yes.** They are
   built from the release's own tag and commit, by the workflow as it was in that
   release, and the server checks both. They use no cache that other builds write to.
7. **Any one of the keys is enough.** At least two are recommended, on different
   devices. Whoever can log in to the server can add a new one, so nobody is
   locked out.
8. **These need no passkey**: security updates of the system's packages and a
   restart (a fixed list that brings no code from us), putting updates on hold, and
   a test server, which follows main by itself and holds no members.
9. **The app shows and does not approve.** It opens the console's page in the
   browser, where the passkey belongs.

**Alternatives considered.** *A code from an authenticator app*: the server would
have to hold the same secret, so a code proves that somebody is there, not what
they said yes to. *A signing key on the maintainer's computer* (signed git tags):
stronger still, and more to look after; the maintainer said no for now. It can be
added beside this. *Two people must approve a change on GitHub*: there is one
maintainer. *Building on the server from approved source*: needs more memory
than a small server has.

**Cost.** None to run: no service, no dependency.

**Consequences.**

- A passkey shows the name of the site, not what is signed. Whoever has taken over
  the running server's web *and* can publish a signed version could show one
  version and have another signed. The console therefore shows the commit, with a
  link to it, and the week on the test server still holds.
- A passkey in a password manager is as safe as that manager. A security key or
  the phone's own is better for this.
- It says who wanted the version, not that the code is good. That is for the tests,
  the review and the week on the test server.
