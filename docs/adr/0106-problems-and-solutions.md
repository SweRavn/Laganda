# 0106 — Problems and solutions where they happen

**Status:** Accepted (2026-12-30, the maintainer's decision of that day). To be
built in P3.45, in the order A, B, C. Builds on the help (P3.14), the Laganda
forum (ADR 0104 decisions 6–10) and its DPIA (`docs/dpia-forum.md`).

**Context.** Somebody could not choose their password manager when they logged
in on a phone. The answer was one switch in Android's settings, and nothing in
Laganda could tell them. The help explains how a function works; it does not
say what to do when something goes wrong, and an error says what is wrong but
seldom what others did about it. Users find such answers before we do.

The maintainer asked for a guide on every screen and a list of solutions at
every error, where users can add their own and where those that several people
have confirmed are kept apart, as on Stack Exchange.

What exists: every page and screen names a help topic
(`packages/help/src/topics.ts`), which its "?" opens; every error has a code
that is translated in one place in the web (`FormError`) and one in the app.

**Decision.**

1. **A solution belongs to places, not to a menu.** It names the help topics
   and the error codes that it is about. The "?" of a page shows up to three
   under "Vanliga problem här" and a way to all of them. An error shows "Så
   löser du det" **only when there is a solution for its code**: a link that
   leads to nothing is worse than none. One page, "Problem och lösningar",
   lists and searches them all.
2. **Two kinds, never mixed.** *Checked* solutions come first. *Tips from
   users* are listed below under a heading of their own, which says that
   nobody has checked them.
3. **Our own solutions are texts in the repository** (part A), beside the help
   pages and with the same rules: Swedish, English and Norwegian, words from
   the apps quoted exactly, tested by the build. They are public like the help,
   so somebody who cannot log in can read them. They hold no personal data and
   the app keeps them for when there is no network.
4. **A user's tip becomes checked through people, never through votes alone**
   (part B). At least five people from at least three clubs have said that it
   helped, **and** a moderator of the forum has read and approved it. A
   moderator may approve earlier when they have tried it themselves. An
   approved text that is edited is a tip again.
5. **It is checked again** when many say that it did not help, or when the
   page or error it is about has changed. It then says so until a moderator
   has looked.
6. **The forum's moderators approve.** No new role. Tips open when the forum
   may be opened, with at least two moderators.
7. **Name and club stand on a tip**, as on a post in the forum (F1). A checked
   solution says only "Kontrollerad": it is then Laganda's answer. Writing is
   from 18 years, and a person with protected identity can read but not write.
   Everybody may read checked ones, children too; tips are read by those who
   may read the forum.
8. **Safe to follow.** The form reminds the writer not to name members or
   clubs. A link is shown only after a moderator has approved it. A tip never
   asks for a password or a code, and the page says that nobody from
   Laganda does. Reports, decisions and objections are the forum's.
9. **"Det hjälpte" and "Hjälpte inte"** are one answer per person that can be
   changed. Who answered what is shown to nobody. After "Hjälpte inte" come
   three ways on: write what helped, ask in the forum, Hjälp och support.
   Before part B there is only the last.
10. **Errors are counted, never people** (part C). Which code was shown on
    which help topic, per day: no person, club, address or typed text. The
    operator sees which common errors lack a solution. Checked solutions that
    have stood for a while move into the repository in three languages.
11. **Clubs' own solutions wait.** A club that wants to explain its own
    routines has its documents, announcements and groups' files.

**Costs.** No new service and nothing to pay for. Part A is static files. B
uses the forum's tables and work; its cost is the moderators' time.

**Privacy.** Part A stores nothing about anybody. Part B adds to the forum's
DPIA (a new purpose for the same data, the answers of decision 9) before it is
built, and the maintainer reads it. Part C needs a line in the privacy notice
only if a count could be tied to a person, which it must not.

**Alternatives.** *Solutions as help pages:* a page per small problem would
bury the help. *A thread in the forum per error:* the answer would be deep in a
conversation, closed to children and to those who cannot log in. *Votes that
decide by themselves:* five friends could make a dangerous tip official.
*A link at every error:* most errors ("fill in a name") say all there is.

**As built (part A, 2026-12-30).**

- A solution also has a `place`, a number: which are most common is a judgement
  that somebody has to write down until part C counts. It decides the order of
  the lists and which three a "?" shows.
- Its first topic is what it is about. The help page of that topic is the one it
  leads to, and that page lists it under "Vanliga problem". The section about
  password managers in "Skydda din inloggning" became the first solution, so
  that the steps exist once.
- The topic of an unlisted page (the forum while it is closed) is refused:
  solutions are public and searched.
- The web's server knows all solutions, so an error or a "?" has its links in
  the page itself. A code is only ever put in an address when a solution names
  it; an unknown one in an address gives the whole list and is not repeated.
- The app reads which errors and topics have a solution from the help's index
  as it is kept on the phone: no request, and right for a server that is older
  or newer than the app. Until the index has been kept once (on Wi-Fi, or when
  the help is opened) the app shows errors as before. All texts are one small
  file, `problems.json`, so one visit is enough for all of them offline.
- "Back to where you were" is remembered in the browser's tab, never in an
  address. "Hjälpte det inte?" leads to Hjälp och support, which each person,
  a child too, sees with what they may do there; for somebody who cannot log
  in it says to ask an administrator. The login page has a link to the list.
- The pages for "not found" and "forbidden" are unchanged on the web: they look
  the same for both on purpose (P3.33) and already say whom to ask.
