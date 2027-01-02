# 0112 — What is new in Laganda, beside the bell

- Status: accepted (asked for by the maintainer 2027-01-02)

**Context.** Laganda gets new functions often, and nobody tells those who use it.
The news the operators write (ADR 0084) is about the installation and has to be
written on each server.

**Decision.**

1. **An icon beside the bell**, on the web and in the app, opens a short menu of
   what has come. A mark with a number says how many are new to this person.
2. **The news are texts in the repository** (`packages/help/news/{sv,en,nb}/`),
   written together with the function and released with it: a server never tells
   of something it does not have. A title, at most 280 characters, and a link to
   the help page where there is one.
3. **New is what this person has not seen**, on any device: the account keeps the
   number of the last news seen. It is not the time of the last login, which would
   hide what came while somebody stayed logged in. Opening the menu sets it. What
   came before the account was made is never marked as new.
4. **Only what concerns the reader**: each news says whom it is for (everyone,
   leaders, club administrators, operators) and may name a function of the
   installation; it is left out where that function is off.
5. **Never pushed.** No notice, no email, no window that opens by itself.
6. **Only what changes something for who uses it.** Fixes and work under the
   surface are not news.

**Consequences.** Whoever builds something visible writes the news in the three
languages in the same commit. One more number on the account, which is exported and
erased with it. No running cost.
