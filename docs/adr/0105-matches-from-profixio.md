# 0105 — Matches from the federation's system, Profixio first

**Status:** Accepted (2026-12-29, the maintainer's decision of that day). To be
built in P3.43, in the order A (built), B, C. Uses the fetcher of ADR 0067, the
integration plugins of ADR 0051 and the match record of ADR 0072.

**Context.** Many Swedish and Norwegian federations (volleyball, handball,
basketball, floorball and others) plan their series in Profixio. A leader types
every match into Laganda, and again when one is moved, or the team is called to
a match at the old time. What Profixio offers, read on 2026-12-29 in its
[help](https://www.profixio.com/app/help/administration/integrations-api-and-webservices?culture=en)
and [API reference](https://www.profixio.com/app/docs):

- **A calendar feed for each team,** with an address that anybody can copy from
  the team's page: the two teams, start and end, court and venue, sometimes a
  point on the map, and a link to the match. Matches with a time, from four
  months back, at most 500. No key and no agreement.
- **A REST API** with series, matches, results, tables, teams and squads. Read
  only what has changed since a moment; at most 120 requests a minute. Profixio
  issues each key, for **one organisation**: a federation or a district. Lists
  of players, personal identity numbers and invoices need permissions of their
  own.
- **An application to move a match** is made by the club's match administrator
  on the match's page. The competition's administrator decides. The opponent is
  not asked: whoever applies ticks that the other teams have been told. We found
  no way to send one through the API.
- **Members** come to Profixio from IdrottOnline, never from a club's system.

**Decision.**

*A. A team's matches from a calendar link*

1. **The leader pastes the team's calendar link,** sees the matches it holds and
   says yes. Each becomes an activity of the kind match with the team's ordinary
   call-up. Matches that have been played are not taken in.
2. **Any calendar in the same format works;** Profixio is the first that is
   recognised, with a guide of its own. No plugin is needed, and nothing of
   Profixio's name is in the code outside that guide and its recognition.
3. **The federation's system decides time, place and opponent.** They cannot be
   changed in Laganda while the match is linked, and the form says where they are
   changed. Everything else is the team's own: gathering, note, call-up, car
   pool, tasks, match record. A leader can unlink one match and then change all.
4. **A move changes the activity** as when a leader moves it: the same notices,
   and answers are asked for again by the rules that exist. The leaders are told
   what changed. A match that disappears is **never cancelled by itself:** it may
   be waiting for a new time. The leaders are asked what to do.
5. **A match that the leader has already typed in** is recognised (the same day
   and team) and offered to be linked instead of being made twice.
6. **Checked every three hours,** every hour on the day before a match and on
   its day, and at once when a leader asks, at most every five minutes. Only
   through the safe fetcher. Failing for two days: the leaders are told, and
   nothing is changed or taken away.
7. **The link is treated as a secret:** kept encrypted, shown again only as the
   name of its host, never in a log, an export or an answer.

*B. Results and tables*

8. **An integration plugin with a key,** when there is one. Laganda asks Profixio
   for access, a federation at a time, volleyball first. The key belongs to the
   installation and not to a club; a self-hosted installation asks for its own.
9. **Results fill in the match record** where nobody has written one, and never
   change what a leader wrote; a difference is shown. Tables are shown on the
   team's page and, if the club chooses, its public page, with the source named.
10. **No people are fetched:** no squads, players, referees or identity numbers.
    A squad would need a use of its own, weighed first.
11. **One fetch for all:** a season is read once for the installation, by what
    has changed, however many clubs follow it.

*C. Moving a match*

12. **Laganda is where the teams agree** (ADR 0104 part D). For a linked match
    the request ends in "Apply in Profixio" with the match's page, the agreed
    time to copy and who in the club may apply. The activity keeps its old time
    until Profixio has the new one, and says that a move is under way.

**Consequences.** A works at once, for every club and at no running cost but a
few small fetches. B waits for others: an agreement with Profixio and probably
each federation, and terms that a lawyer reads. Whether it costs anything is not
known; if it does, it goes through ADR 0099 before it is accepted. A club whose
federation has another system can use A if that has a calendar.

**Not chosen.** Reading Profixio's web pages: it breaks when they change, and is
not what they are made for. Sending members or squads to Profixio: they come from
the register of the sports confederation. Copying the matches once, without
following them: a moved match is what goes wrong today.

**As built: part A** (2026-12-29).
- **The job is the API's** (`match_calendars:check`, every quarter for what is
  due), as it changes activities by the activities module's rules. One address
  is one row for all clubs, and only the system can read it.
- **An entry is known by its UID, else by the match's page.** Both are looked
  for, as nobody has yet seen whether Profixio keeps the UID of a moved match.
- **Only what the calendar changed is written.** The gathering keeps its
  distance to the start; the title follows only while it is the calendar's own;
  which part of the hall is the leaders' choice.
- **A match that is new to the job** on a day when the team already has one
  waits for a leader ("Is it the same match?"). When the link is added it is
  linked at once, as the preview has said so.
- **A match that began here and then gets a new time** also waits, as attendance
  and result belong to the day that was. A match marked as cancelled in the
  calendar is treated as gone: the leaders are asked.
- **An empty calendar counts as a failure.** After two days of failures the
  leaders are told, once.
- **No time, no match:** an entry without a time of day, or without an end, is
  counted and shown, and comes in when it has one.
- **Offered to teams that have matches;** a section or a collection has no link of
  its own.
- **Only team sports, for now** (2026-12-30, the maintainer's decision). The group's
  activity profile decides (`playsMatches`): it shows matches and uses at least one tool
  that documents them (playing time, score or notes). Of the shipped profiles that is every
  sport, "another sport" included, and never a choir, a scout troop or a board. A club that
  turns off matches, or all three tools, turns this off too, and one's own profile follows
  what it is given. For other groups the entries on the web and in the app are not there,
  the page says why, and the API refuses a new link (`not_for_group_kind`).
- **A group that has a link keeps it,** whatever its profile becomes: its entries stay, and
  its leaders decide about matches and remove it. They may also add a link while they have
  one, as that is how a link is changed; without any it is as for other groups.
- Club managers see the teams with a link and may take one away. Operators see
  the job among the others; the log has counts and codes, never an address.
- **Left to try with a real link:** whether the UID survives a move, where the
  link to the match's page is, how a match without a time looks, whether an
  entry has an end, how the two teams are written, and the Swedish words on the
  page (the guide quotes the English ones).
