# 0091 — The club's data protection contact

**Status:** Accepted (the maintainer's decisions of 2026-12-26; P3.31, parts A
to D built). Builds on ADR 0022 (protected identity), 0046 (club-defined roles) and
0084 (the operator console). ADR 0090 (live video) depends on it.

**Context.** The club is the controller of its members' data. Laganda has the
tools (download, erasure, consents, retention, logs) but only an email address
for questions: nobody is given the task, nothing has a deadline, and nobody is
heard before a sensitive function is turned on. Most sports clubs need no data
protection officer by law, but a club that appoints one anyway must follow the
rules for officers.

**Decision.**

1. **A data protection contact is the default, an officer a choice.** The role
   template is "Dataskyddskontakt". "Utsett dataskyddsombud" is a choice on it
   that explains what follows: independent, no instructions, notified to the
   authority.
2. **The contact advises, the club decides.** If the club goes against the
   advice, or turns a sensitive function on without an assessment, that is
   written down with the reason. Nothing is locked.
3. **They see cases, settings and logs,** not members' details in general. A
   case gives access to what it concerns, and that is logged. Never health
   notes, the chat or protected people's data.
4. **A warning, not a ban,** when the chair, the treasurer or a manager is
   chosen as officer, since officers may not review their own decisions.
5. **Nobody appointed:** the club managers get the cases, and the guide for new
   clubs suggests choosing somebody. A case about the contact goes to the
   managers too.
6. **One person may have the role in several clubs,** separately in each.

**Added when part A was built.**

7. **Who gets a case is one rule in the database,** asked by the list, the
   access and the reminders. Never the asker, whom the case is about, or their
   guardians. A case goes to the managers when the asker says it is about the
   contact, and by itself when the contact or their child asks or is asked
   about. The contact finds no trace of it: not in the list, in a count or in
   the audit log. Without another manager the chair gets it; a question that
   would reach nobody is refused.
8. **Every case is opened before it is read,** not only a protected person's,
   so that the log says who has read it. Only a protected person is told.
9. **A child with a login of their own asks alone.** The guardians see neither
   the question nor that there is one. A guardian who loses the right loses the
   case too, and the contact is told not to answer about the child.
10. **An outsider gets no automatic email.** Anybody can write any address in
    the form, so only an answer from the club is sent. The API seals the
    address and the text for the worker, which does not have the field keys.
11. **Answered cases close after 90 quiet days,** so that the 24 months begin.
    Extending the time (article 12.3) came with part B, see below.

**Added when parts B to D were built.**

12. **What asks for an assessment is a registry** (`ASSESSED_FUNCTIONS`): the
    club's public page, adults' names on it, children's names on it. Video and
    positions are a line each. Only showing *more* asks; turning off, showing
    less or changing something else never does. Children's names cover
    adults'. A club that had one on keeps it and is asked once to write.
13. **The API refuses, with a way through.** Without a decision for a written
    assessment, turning on is refused with `privacy_assessment_needed` unless
    a reason is sent. The reason is recorded and told to the contact. It does
    not decide an assessment that waits: that would let whoever runs the
    website decide for the board. The same value cannot be changed around it
    through the club's settings.
14. **Three tasks, three permissions.** `.write` follows from the permission
    to turn the function on, and from advising or deciding. `.advise` is the
    contact's, `.decide` the managers' and the board's. A changed text loses
    its advice, and advice or a decision is refused when the text has changed
    since it was read. No second factor: the texts are about a function, not
    people. A "no" turns nothing off by itself.
15. **Breaches are handled by whoever answers the questions**
    (`club.privacy.cases.manage`, second factor), with no permission of their
    own. The club managers and the chair have it too, so the 72 hours do not
    depend on one person's holiday, or on the club having a contact. It also
    works while the club's access is limited.
16. **The clock runs from when the club got to know,** which the club writes
    itself. It reminds a day before and, when nothing is decided, every third
    day after. Notices say that there is an incident, never what happened.
    A breach closes when the risk is decided, and the authority, and at high
    risk also the people. Not telling, or telling late, needs the reason.
17. **Laganda sends nothing to the authority.** It writes the text, in the
    language of the club's country, from what is recorded and the country
    pack; the club checks and sends it. The packs link to the authority's
    site, not to its form, whose address we could not check.
18. **More time, once.** The contact may move the last day of an opened
    question by one or two months before it has passed. The reason goes into
    the conversation, and by email to somebody without an account, at once.
19. **The hosted service tells through the operators' messages** (ADR 0084).
    A security message may be about a breach: it then goes to the data
    protection contacts too, and each club gets a breach to assess with the
    operator's text. The operator sees which clubs have confirmed, as with
    every security message, and nothing of what they decide. The club's 72
    hours start when it is told: it is the controller, and that is when it
    got to know. The operator's own contact is `OPERATOR_PRIVACY_EMAIL`.

**Consequences.** A new kind of personal data, the cases, with a retention of
its own. The operator of the hosted service needs the same for itself; whether
it must have an officer by law is a question for a lawyer.

**Alternatives considered.** *Only officers:* burdens small clubs with duties
the law does not give them. *A contact who must approve:* makes a volunteer
responsible for the board's decisions, and Laganda does not decide how a club
is run.
